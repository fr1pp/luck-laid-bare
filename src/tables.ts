import { basename, join } from "node:path";
import { ZipReader } from "./codecs/zip.ts";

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

/** A die as the game's tables list it. */
export interface GameDie {
  name: string;
  icon: string;
  ui_info: string;
  ui_name: string;
  values: number[];
  weights: number[];
  model: string;
  material: string;
}

/** Every die in the game's item tables. Dice that share a description must roll alike. */
export async function readDice(game: string): Promise<GameDie[]> {
  const dice = new Map<string, GameDie>();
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

/** The texts of a language pak under the given keys. */
export async function readDescriptions(path: string, keys: Set<string>): Promise<Record<string, string>> {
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
