import { mkdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { ASSETS } from "./assets.ts";
import { blockBytes, DXGI_FORMATS, decodeBlocks, decodeDds } from "./codecs/dds.ts";
import { encodePng } from "./codecs/png.ts";
import { swfFonts } from "./codecs/swf.ts";
import { ZipReader } from "./codecs/zip.ts";
import { SIZE } from "./core/face.ts";
import { LOOKS, modelOf } from "./core/looks.ts";
import { type Bitmap, bitmap, crop, dropAlpha, paste, resizeRgba, rint } from "./core/raster.ts";

const FONTS = "Libs/UI/gfxfontlib_glyphs.gfx";
const MODELS = "Objects/manmade/task_specific_props/entertainment/games/dice/";
const ICON = (icon: string) => `Libs/UI/Textures/Icons/Items/${icon}_icon.dds`;
const SIDES = "Libs/UI/Textures/dice_sides.dds";
const SIDE_CELLS = [4, 78, 151, 224, 297, 370, 443];
// Where each value's face points on every die model: [axis, direction].
const VALUE_AXES = [
  [2, 1],
  [1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [2, -1],
] as const;
// The dice textures are BC1 and BC3 in sRGB.
const TEXTURE_FORMATS = [72, 78];
const DX10_HEADER = 148;

interface Element {
  name: string;
  attributes: Record<string, string>;
  children: (Element | string | object)[];
}

function* elements(node: Element, name: string): Generator<Element> {
  if (node.name === name) yield node;
  for (const child of node.children) if (typeof child === "object" && "name" in child) yield* elements(child, name);
}

// An element's text up to its first child element.
function text(node: Element): string {
  let out = "";
  for (const child of node.children) {
    if (typeof child === "string") out += child;
    else if ("name" in child) break;
  }
  return out;
}

function parseXml(bytes: Uint8Array): Element {
  return Bun.XML.parse(bytes, { compact: false }) as Element;
}

/** The files under a folder of the game's paks matching a pattern, by path whatever its case. */
class Paks {
  private readonly files = new Map<string, [ZipReader, string]>();

  static async open(game: string, pattern: string, folder: string): Promise<Paks> {
    const paks = new Paks();
    const paths = [...new Bun.Glob(pattern).scanSync({ cwd: join(game, "Data") })].sort();
    for (const path of paths) {
      const pak = await ZipReader.open(join(game, "Data", path));
      for (const name of pak.names()) {
        const key = name.toLowerCase();
        if (!key.startsWith(folder.toLowerCase())) continue;
        const other = paks.files.get(key);
        if (other) throw new Error(`${name} is in both ${other[0].path} and ${pak.path}`);
        paks.files.set(key, [pak, name]);
      }
    }
    return paks;
  }

  has(name: string): boolean {
    return this.files.has(name.toLowerCase());
  }

  read(name: string): Promise<Uint8Array> {
    const found = this.files.get(name.toLowerCase());
    if (!found) throw new Error(`${name} isn't in the game's paks`);
    return found[0].read(found[1]);
  }
}

interface ExtractedDie {
  name: string;
  icon: string;
  ui_info: string;
  ui_name: string;
  values: number[];
  weights: number[];
  model: string;
  material: string;
}

async function readDice(game: string): Promise<ExtractedDie[]> {
  const dice = new Map<string, ExtractedDie>();
  const pak = await ZipReader.open(join(game, "Data", "Tables.pak"));
  for (const entry of pak.names().sort()) {
    // item__system.xml only holds a developer test die.
    if (!/^Libs\/Tables\/item\/item.*\.xml$/i.test(entry) || entry.toLowerCase().endsWith("__system.xml")) continue;
    for (const el of elements(parseXml(await pak.read(entry)), "Die")) {
      const attribute = (key: string) => {
        if (!(key in el.attributes)) throw new Error(`a die in ${entry} has no ${key}`);
        return el.attributes[key];
      };
      const numbers = (key: string) => attribute(key).trim().split(/\s+/).map(Number);
      const die = {
        name: attribute("Name"),
        icon: attribute("IconId"),
        ui_info: attribute("UIInfo"),
        ui_name: attribute("UIName"),
        values: numbers("SideValues"),
        weights: numbers("SideWeights"),
        model: basename(attribute("Model")).replace(/\.cgf$/, ""),
        material: basename(el.attributes.Material ?? ""),
      };
      if (![...die.values, ...die.weights].every(Number.isInteger)) throw new Error(`${die.name} has sides that aren't whole numbers`);
      const other = dice.get(die.ui_info) ?? die;
      dice.set(die.ui_info, other);
      if (String(other.values) !== String(die.values) || String(other.weights) !== String(die.weights)) {
        throw new Error(`${other.name} and ${die.name} share ${die.ui_info} but roll differently`);
      }
    }
  }
  return [...dice.values()];
}

async function readDescriptions(path: string, keys: Set<string>): Promise<Record<string, string>> {
  const strings: Record<string, string> = {};
  const pak = await ZipReader.open(path);
  for (const entry of pak.names()) {
    if (!entry.startsWith("text_ui_")) continue;
    for (const row of elements(parseXml(await pak.read(entry)), "Row")) {
      const cells = [...elements(row, "Cell")].map(text);
      if (cells.length && keys.has(cells[0])) strings[cells[0]] = (cells.at(-1) as string).trim();
    }
  }
  return strings;
}

async function streamedTexture(paks: Paks, path: string): Promise<Bitmap> {
  const header = await paks.read(path);
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const height = view.getUint32(12, true);
  const width = view.getUint32(16, true);
  const code = view.getUint32(128, true);
  if (!TEXTURE_FORMATS.includes(code)) throw new Error(`${path} is in DXGI format ${code}, which extraction doesn't read`);
  // Larger textures keep their mips in numbered parts, the largest in the highest.
  let part = 0;
  while (paks.has(`${path}.${part + 1}`)) part++;
  const pixels = part ? await paks.read(`${path}.${part}`) : header.subarray(DX10_HEADER);
  const format = DXGI_FORMATS[code];
  return decodeBlocks(format, pixels.subarray(0, blockBytes(format, width, height)), width, height);
}

type Box = [left: number, top: number, right: number, bottom: number];

// Where each side of a die sits on its texture, from the model's mesh: the box of the texture
// coordinates of the flat of each face.
function faceBoxes(cgfm: Uint8Array, model: string): Box[] {
  const view = new DataView(cgfm.buffer, cgfm.byteOffset, cgfm.byteLength);
  const count = view.getUint32(8, true);
  const table = view.getUint32(12, true);
  const streams = new Map<number, { at: number; items: number; size: number }>();
  for (let i = 0; i < count; i++) {
    const kind = view.getUint16(table + 16 * i, true);
    const offset = view.getUint32(table + 16 * i + 12, true);
    if (kind !== 0x1016) continue;
    const stream = view.getUint32(offset + 4, true);
    // The first mesh is the die itself; any later ones are its lower details.
    if (!streams.has(stream))
      streams.set(stream, { at: offset + 24, items: view.getUint32(offset + 8, true), size: view.getUint32(offset + 12, true) });
  }
  const vertices = streams.get(15);
  const indices = streams.get(5);
  if (!vertices || !indices) throw new Error(`${model} has no mesh`);
  const half = (vertex: number, at: number) => view.getFloat16(vertices.at + vertex * vertices.size + at, true);
  const position = (vertex: number) => [half(vertex, 0), half(vertex, 2), half(vertex, 4)];
  const uv = (vertex: number) => [half(vertex, 12), half(vertex, 14)];
  const index = (i: number) => (indices.size === 2 ? view.getUint16(indices.at + i * 2, true) : view.getUint32(indices.at + i * 4, true));
  if (indices.size !== 2 && indices.size !== 4) throw new Error(`${model} has indices of ${indices.size} bytes`);

  const triangles: { corners: number[]; normal: number[] }[] = [];
  for (let i = 0; i + 2 < indices.items; i += 3) {
    const corners = [index(i), index(i + 1), index(i + 2)];
    const [a, b, c] = corners.map(position);
    const u = b.map((v, k) => v - a[k]);
    const v = c.map((w, k) => w - a[k]);
    const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.max(Math.hypot(...cross), 1e-12);
    triangles.push({ corners, normal: cross.map((w) => w / length) });
  }
  return VALUE_AXES.map(([axis, sign]) => {
    let facing = triangles.filter((t) => t.normal[axis] * sign >= 0.97);
    if (!facing.length) throw new Error(`no side of ${model} faces axis ${axis} ${sign > 0 ? "+" : "-"}`);
    const depth = (t: (typeof facing)[number]) => (t.corners.reduce((sum, c) => sum + position(c)[axis], 0) / 3) * sign;
    const deepest = Math.max(...facing.map(depth));
    facing = facing.filter((t) => depth(t) > 0.7 * deepest);
    const centres = facing.map((t) => [0, 1].map((k) => t.corners.reduce((sum, c) => sum + uv(c)[k], 0) / 3));
    const middle = [0, 1].map((k) => centres.map((c) => c[k]).sort((a, b) => a - b)[centres.length >> 1]);
    const points = facing
      .filter((_, i) => [0, 1].every((k) => Math.abs(centres[i][k] - middle[k]) < 0.2))
      .flatMap((t) => t.corners.map(uv));
    return [0, 1]
      .flatMap((k) => Math.min(...points.map((p) => p[k])))
      .concat([0, 1].map((k) => Math.max(...points.map((p) => p[k])))) as Box;
  });
}

// A crop that may reach past the image, where it is clear.
function cropAround(image: Bitmap, left: number, top: number, right: number, bottom: number): Bitmap {
  const out = bitmap(right - left, bottom - top, image.channels);
  const x0 = Math.max(0, left);
  const y0 = Math.max(0, top);
  const inner = crop(image, x0, y0, Math.min(image.width, right) - x0, Math.min(image.height, bottom) - y0);
  paste(out, inner, x0 - left, y0 - top);
  return out;
}

async function faceStrip(paks: Paks, model: string, material: string): Promise<Bitmap> {
  const latin = new TextDecoder("latin1");
  if (!material) {
    const named = /objects\/manmade\/[\w/]+/.exec(latin.decode(await paks.read(`${MODELS}${model}.cgf`)));
    if (!named) throw new Error(`${model}.cgf names no material`);
    material = named[0].split("/").at(-1) as string;
  }
  const diffuse = /File="\.\/(\w+)\.tif" Map="Diffuse"/.exec(new TextDecoder().decode(await paks.read(`${MODELS}${material}.mtl`)));
  if (!diffuse) throw new Error(`${material}.mtl names no diffuse texture`);
  const texture = await streamedTexture(paks, `${MODELS}${diffuse[1]}.dds`);
  const boxes = faceBoxes(await paks.read(`${MODELS}${model}.cgfm`), model);
  const strip = bitmap(6 * SIZE, SIZE, 3);
  boxes.forEach(([left, top, right, bottom], value) => {
    // Art drawn on a face reaches past the flat of it.
    const inked = LOOKS[model].art?.kind === "ink" && LOOKS[model].art?.value === value;
    const inset = inked ? -0.12 : 0.03;
    const dx = (right - left) * inset;
    const dy = (bottom - top) * inset;
    const box = [
      (left + dx) * texture.width,
      (top + dy) * texture.height,
      (right - dx) * texture.width,
      (bottom - dy) * texture.height,
    ].map(rint);
    const face = resizeRgba(cropAround(texture, box[0], box[1], box[2], box[3]), SIZE, SIZE, "lanczos");
    paste(strip, dropAlpha(face), value * SIZE, 0);
  });
  return strip;
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 1)}\n`;
}

async function main(): Promise<void> {
  const game = process.env.KCD2;
  if (!game) throw new Error("set KCD2 to the game's folder");
  const ui = await Paks.open(game, "IPL_GameData.pak", "Libs/UI/");
  const objects = await Paks.open(game, "*Objects*.pak", MODELS);
  for (const folder of ["icons", "textures", "fonts"]) {
    await rm(join(ASSETS, folder), { recursive: true, force: true });
    await mkdir(join(ASSETS, folder), { recursive: true });
  }
  const build = await Bun.file(join(game, "whdlversions.json")).json();
  const version = { branch: build.Preset.Branch.Name, assembly: build.Assembly.Id };
  await Bun.write(join(ASSETS, "game_version.json"), json(version));

  const dice = await readDice(game);
  const textures = new Map<string, { model: string; material: string }>();
  for (const die of dice) {
    const look = modelOf(die.icon);
    if (!(look in LOOKS)) throw new Error(`${die.name} has icon ${die.icon}, which has no look in looks.ts`);
    const source = { model: die.model, material: look === die.model ? die.material : "" };
    const known = textures.get(look) ?? source;
    textures.set(look, known);
    if (known.model !== source.model || known.material !== source.material) {
      throw new Error(`dice that look like ${look} have different textures: ${JSON.stringify(known)} and ${JSON.stringify(source)}`);
    }
    await Bun.write(join(ASSETS, "icons", `${die.icon}.png`), encodePng(decodeDds(await ui.read(ICON(die.icon)))));
  }
  for (const [look, { material }] of textures) {
    await Bun.write(join(ASSETS, "textures", `${look}.png`), encodePng(await faceStrip(objects, look, material)));
  }
  const localization = join(game, "Localization");
  const english = await readDescriptions(join(localization, "English_xml.pak"), new Set(dice.map((die) => die.ui_name)));
  const listed = dice.map(({ name, icon, ui_info, ui_name, values, weights }) => {
    if (!(ui_name in english)) throw new Error(`${name} has no English title`);
    return { name, icon, ui_info, values, weights, title: english[ui_name] };
  });
  await Bun.write(join(ASSETS, "dice.json"), json(listed));

  const keys = new Set(dice.map((die) => die.ui_info));
  const paks = [...new Bun.Glob("*_xml.pak").scanSync({ cwd: localization })].sort();
  const descriptions: Record<string, Record<string, string>> = {};
  for (const pak of paks) descriptions[pak] = await readDescriptions(join(localization, pak), keys);
  await Bun.write(join(ASSETS, "descriptions.json"), json(descriptions));

  const sides = decodeDds(await ui.read(SIDES));
  const strip = bitmap(SIDE_CELLS.length * 64, 64, 4);
  SIDE_CELLS.forEach((left, i) => paste(strip, crop(sides, left, 0, 64, 64), i * 64, 0));
  await Bun.write(join(ASSETS, "dice_sides.png"), encodePng(strip));
  for (const font of swfFonts(await ui.read(FONTS))) {
    const style = font.style === "normal" ? "" : font.style.replace(/\b\w/g, (c) => c.toUpperCase());
    await Bun.write(join(ASSETS, "fonts", `${[font.name, style].filter(Boolean).join(" ")}.json`), json(font));
  }
  console.log(`${dice.length} dice, ${paks.length} languages, from ${version.branch} assembly ${version.assembly}`);
}

await main();
