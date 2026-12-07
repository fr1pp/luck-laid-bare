import { mkdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { ART, carving, inked, picture } from "./art.ts";
import { ASSETS } from "./assets.ts";
import { blockBytes, DXGI_FORMATS, decodeBlocks, decodeDds } from "./codecs/dds.ts";
import { decodePng, encodePng } from "./codecs/png.ts";
import { swfFonts } from "./codecs/swf.ts";
import { ZipReader } from "./codecs/zip.ts";
import { LOOKS } from "./die/looks.ts";
import { stream } from "./die/noise.ts";
import { type Bitmap, bitmap, crop, dropAlpha, paste, shrunk } from "./image.ts";

const FONTS = "Libs/UI/gfxfontlib_glyphs.gfx";
// The fonts the mod draws in: the item panel's, for the labels, and those the mod page's images are lettered in.
const SIDES = "Libs/UI/Textures/dice_sides.dds";
// Where the devil's head sits on the game's sheet of die sides, and the side of a symbol there.
const DEVIL_LEFT = 443;
const SYMBOL = 64;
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
const FONTS_USED = ["Kingdom Light Regular", "Kingdom Come Display Md Display", "Kingdom Come Regular", "Kingdom Come Regular Italic"];
const MODELS = "Objects/manmade/task_specific_props/entertainment/games/dice/";
const ICON = (icon: string) => `Libs/UI/Textures/Icons/Items/${icon}_icon.dds`;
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

// One side of a die's texture, as wide as artwork is stored. `inset` trims the flat of the face by a
// share of its size, or with a negative share reaches past it.
async function textureSide(paks: Paks, die: ExtractedDie, value: number, inset: number): Promise<Bitmap> {
  let material = die.material;
  if (!material) {
    const named = /objects\/manmade\/[\w/]+/.exec(new TextDecoder("latin1").decode(await paks.read(`${MODELS}${die.model}.cgf`)));
    if (!named) throw new Error(`${die.model}.cgf names no material`);
    material = named[0].split("/").at(-1) as string;
  }
  const diffuse = /File="\.\/(\w+)\.tif" Map="Diffuse"/.exec(new TextDecoder().decode(await paks.read(`${MODELS}${material}.mtl`)));
  if (!diffuse) throw new Error(`${material}.mtl names no diffuse texture`);
  const texture = await streamedTexture(paks, `${MODELS}${diffuse[1]}.dds`);
  const [left, top, right, bottom] = faceBoxes(await paks.read(`${MODELS}${die.model}.cgfm`), die.model)[value];
  const dx = (right - left) * inset;
  const dy = (bottom - top) * inset;
  const x0 = Math.round((left + dx) * texture.width);
  const y0 = Math.round((top + dy) * texture.height);
  const side = crop(texture, x0, y0, Math.round((right - dx) * texture.width) - x0, Math.round((bottom - dy) * texture.height) - y0);
  return dropAlpha(shrunk(side, ART, ART));
}

// A square image turned a quarter turn clockwise.
function turned(image: Bitmap): Bitmap {
  const n = image.width;
  const out = bitmap(n, n, image.channels);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const from = ((n - 1 - x) * n + y) * image.channels;
      out.data.set(image.data.subarray(from, from + image.channels), (y * n + x) * image.channels);
    }
  }
  return out;
}

// The photograph of a surface each die's material is cut from, by the die's icon. They are ambientCG's, in assets/materials/.
const PHOTOS: Record<string, string> = {
  die_a: "Rock030",
  die_b: "Rock030",
  die_d: "Rock030",
  dieCursed: "Rock030",
  die_o: "Plaster001",
  die_p: "Plaster001",
  die_l: "Concrete034",
  die_m: "Concrete034",
  die_e: "Concrete034",
  die_f: "Concrete034",
  die_i: "Metal042A",
  die_q: "Metal042A",
  die_q_devil: "Metal042A",
  die_j: "Metal009",
  die_k: "Metal047A",
  die_g: "Wood066",
  die_h: "Wood066",
  die_c: "PaintedWood009A",
  die_r: "PaintedWood007A",
  die_r_devil: "PaintedWood007A",
  die_balatro: "PaintedWood008A",
  die_kcd: "Marble021",
  problemovejParchant_pearlDice: "Marble021",
  dieSkull: "Ivory001B",
  dieTeeth_a: "Ivory001B",
  dieTeeth_b: "Ivory001B",
  dieTeeth_c: "Ivory001B",
};

// The side of a patch, and of the square of photograph it is cut from.
const PATCH = 128;
const CUT = 320;
// A speck is anything this far, of 255, from what surrounds it.
const SPECK = 12;
// Wood's streaks are its grain, and stay.
const GRAINED = "Wood066";

// The middle value of each channel around every pixel of a small image, `reach` pixels each way.
function surroundings(image: Bitmap, reach: number): Bitmap {
  const { width, height } = image;
  const out = bitmap(width, height, 3);
  const counts = new Uint16Array(256);
  for (let k = 0; k < 3; k++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        counts.fill(0);
        let n = 0;
        for (let v = Math.max(0, y - reach); v <= Math.min(height - 1, y + reach); v++) {
          for (let u = Math.max(0, x - reach); u <= Math.min(width - 1, x + reach); u++, n++) counts[image.data[(v * width + u) * 3 + k]]++;
        }
        let seen = 0;
        let middle = 0;
        while ((seen += counts[middle]) * 2 < n) middle++;
        out.data[(y * width + x) * 3 + k] = middle;
      }
    }
  }
  return out;
}

// A square of a photograph for one face, cut at a place the seed chooses, with the specks that would read as pips taken out.
function patch(photo: Bitmap, name: string, seed: number): Bitmap {
  const next = stream(seed);
  const cut = crop(photo, Math.floor(next() * (photo.width - CUT)), Math.floor(next() * (photo.height - CUT)), CUT, CUT);
  const small = shrunk(cut, PATCH, PATCH);
  if (name === GRAINED) return small;
  // What surrounds a pixel is judged at half the size, where it is much quicker to find.
  const around = surroundings(shrunk(small, PATCH / 2, PATCH / 2), 4);
  const out = bitmap(PATCH, PATCH, 3);
  for (let y = 0; y < PATCH; y++) {
    for (let x = 0; x < PATCH; x++) {
      const at = (y * PATCH + x) * 3;
      const from = ((y >> 1) * (PATCH / 2) + (x >> 1)) * 3;
      const apart = Math.max(...[0, 1, 2].map((k) => Math.abs(small.data[at + k] - around.data[from + k])));
      // Replaced by its surroundings by as much as it stands out past a speck's threshold.
      const speck = Math.min(1, Math.max(0, (apart - SPECK) / SPECK));
      for (let k = 0; k < 3; k++) out.data[at + k] = Math.round(small.data[at + k] + (around.data[from + k] - small.data[at + k]) * speck);
    }
  }
  return out;
}

// The patches for a die's faces in a row: one for each of the game's values up to the highest the die's icon shows.
function patches(photo: Bitmap, name: string, icon: string, faces: number): Bitmap {
  let seed = 0x811c9dc5;
  for (let i = 0; i < icon.length; i++) seed = Math.imul(seed ^ icon.charCodeAt(i), 0x01000193);
  const out = bitmap(faces * PATCH, PATCH, 3);
  for (let value = 0; value < faces; value++) paste(out, patch(photo, name, (seed >>> 0) + value), value * PATCH, 0);
  return out;
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 1)}\n`;
}

async function main(): Promise<void> {
  const game = process.env.KCD2;
  if (!game) throw new Error("set KCD2 to the game's folder");
  const ui = await Paks.open(game, "IPL_GameData.pak", "Libs/UI/");
  for (const folder of ["icons", "fonts", "art", "patches"]) {
    await rm(join(ASSETS, folder), { recursive: true, force: true });
    await mkdir(join(ASSETS, folder), { recursive: true });
  }
  const build = await Bun.file(join(game, "whdlversions.json")).json();
  const version = { branch: build.Preset.Branch.Name, assembly: build.Assembly.Id };
  await Bun.write(join(ASSETS, "game_version.json"), json(version));

  const dice = await readDice(game);
  for (const die of dice) {
    if (!(die.icon in LOOKS)) throw new Error(`${die.name} has icon ${die.icon}, which has no look in looks.ts`);
    await Bun.write(join(ASSETS, "icons", `${die.icon}.png`), encodePng(decodeDds(await ui.read(ICON(die.icon)))));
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

  // Each die's squares of surface texture, cut from the photograph of its material.
  const photos = new Map<string, Bitmap>();
  for (const icon of new Set(dice.map((die) => die.icon))) {
    const name = PHOTOS[icon];
    if (!name) throw new Error(`${icon} has no photograph of its material in extract.ts`);
    if (!photos.has(name)) {
      photos.set(
        name,
        dropAlpha(decodePng(await new Bun.Image(join(ASSETS, "materials", `${name}.jpg`)).png({ compressionLevel: 0 }).bytes())),
      );
    }
    const faces = 1 + Math.max(...dice.filter((die) => die.icon === icon).flatMap((die) => die.values));
    await Bun.write(join(ASSETS, "patches", `${icon}.png`), encodePng(patches(photos.get(name) as Bitmap, name, icon, faces)));
  }

  // The faces that show artwork, each from where the game keeps it.
  const objects = await Paks.open(game, "*Objects*.pak", MODELS);
  for (const die of dice) {
    for (const [value, art] of Object.entries(LOOKS[die.icon].art ?? {})) {
      const file = Bun.file(join(ASSETS, "art", `${art.image}.png`));
      if (await file.exists()) continue;
      if (art.image === "devil") {
        await Bun.write(file, encodePng(carving(crop(decodeDds(await ui.read(SIDES)), DEVIL_LEFT, 0, SYMBOL, SYMBOL))));
      } else if (art.image === "skull") {
        // Marks inked on a face reach past the flat of it.
        await Bun.write(file, encodePng(inked(await textureSide(objects, die, Number(value), -0.12))));
      } else {
        // The joker stands on the texture's side for a one, on its side.
        await Bun.write(file, encodePng(picture(turned(await textureSide(objects, die, 0, 0.03)), LOOKS[die.icon].surface.colour)));
      }
    }
  }

  // Of each font, only what the mod can be asked to write: plain Latin text and the dice's titles.
  const written = new Set(listed.flatMap((die) => [...die.title]));
  const missing = new Set(FONTS_USED);
  for (const font of swfFonts(await ui.read(FONTS))) {
    const style = font.style === "normal" ? "" : font.style.replace(/\b\w/g, (c) => c.toUpperCase());
    const name = [font.name, style].filter(Boolean).join(" ");
    if (!missing.delete(name)) continue;
    const glyphs = Object.fromEntries(Object.entries(font.glyphs).filter(([c]) => (c >= " " && c <= "~") || written.has(c)));
    await Bun.write(join(ASSETS, "fonts", `${name}.json`), json({ ...font, glyphs }));
  }
  if (missing.size) throw new Error(`the game's font library has no ${[...missing].join(" or ")}`);
  console.log(`${dice.length} dice, ${paks.length} languages, from ${version.branch} assembly ${version.assembly}`);
}

await main();
