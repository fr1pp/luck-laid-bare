import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { ASSETS } from "./assets.ts";
import { decodeDds } from "./codecs/dds.ts";
import { encodePng } from "./codecs/png.ts";
import { swfFonts } from "./codecs/swf.ts";
import { ZipReader } from "./codecs/zip.ts";
import { LOOKS } from "./die/looks.ts";

const FONTS = "Libs/UI/gfxfontlib_glyphs.gfx";
// The fonts the mod draws in: the item panel's, for the labels, and those the mod page's images are lettered in.
const FONTS_USED = ["Kingdom Light Regular", "Kingdom Come Display Md Display", "Kingdom Come Regular", "Kingdom Come Regular Italic"];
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

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 1)}\n`;
}

async function main(): Promise<void> {
  const game = process.env.KCD2;
  if (!game) throw new Error("set KCD2 to the game's folder");
  const ui = await Paks.open(game, "IPL_GameData.pak", "Libs/UI/");
  for (const folder of ["icons", "fonts"]) {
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
