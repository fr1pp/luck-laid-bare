import { join } from "node:path";
import { CARVING_REACH } from "./art.ts";
import { decodePng } from "./codecs/png.ts";
import { type FaceInputs, grain, type Plane } from "./die/face.ts";
import { LOOKS } from "./die/looks.ts";
import type { Die, Glyphs } from "./die/strip.ts";
import type { Bitmap } from "./image.ts";

export const ROOT = join(import.meta.dir, "..");
export const ASSETS = join(ROOT, "assets");

// A file under assets/, nearly all of which extraction writes.
async function asset(path: string): Promise<Bun.BunFile> {
  const file = Bun.file(path);
  if (!(await file.exists())) throw new Error(`${path} is missing: run \`bun run extract\` first`);
  return file;
}

export async function readPng(path: string): Promise<Bitmap> {
  return decodePng(await (await asset(path)).bytes());
}

/** A die as extraction lists it. */
export interface ListedDie extends Die {
  title: string;
  ui_info: string;
}

export async function readDice(): Promise<ListedDie[]> {
  return (await asset(join(ASSETS, "dice.json"))).json();
}

/** A font as extraction writes it: outlines as SVG path data in `em` units, y down from the baseline. */
export interface Font {
  name: string;
  style: string;
  em: number;
  ascent: number;
  descent: number;
  glyphs: Record<string, { advance: number; path: string }>;
}

export async function readFont(name: string): Promise<Font> {
  return (await asset(join(ASSETS, "fonts", `${name}.json`))).json();
}

/** The font the game's item panel is set in, which the labels are drawn in too. */
export const LABEL_FONT = "Kingdom Light Regular";

/** Characters of a font with their measures in ems. */
export function glyphsOf(font: Font, characters: string): Glyphs {
  const glyphs: Glyphs = {};
  for (const c of characters) {
    const glyph = font.glyphs[c];
    if (!glyph) throw new Error(`${font.name} has no glyph for ${JSON.stringify(c)}`);
    glyphs[c] = { advance: glyph.advance / font.em, path: glyph.path.replace(/-?\d+(\.\d+)?/g, (n) => String(Number(n) / font.em)) };
  }
  return glyphs;
}

export async function readLabelGlyphs(): Promise<Glyphs> {
  return glyphsOf(await readFont(LABEL_FONT), "0123456789%");
}

const loaded = new Map<string, Promise<unknown>>();
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  if (!loaded.has(key)) loaded.set(key, load());
  return loaded.get(key) as Promise<T>;
}

function plane(image: Bitmap, value: (byte: number) => number): Plane {
  return { size: image.width, channels: image.channels, data: Float32Array.from(image.data, value) };
}

/** What one face of the die an icon shows is drawn from. */
export function faceInputs(icon: string, value: number): Promise<FaceInputs> {
  return once(`${icon} ${value}`, async () => {
    const look = LOOKS[icon];
    if (!look) throw new Error(`${icon} has no look in looks.ts`);
    const patches = await once(`patches ${icon}`, () => readPng(join(ASSETS, "patches", `${icon}.png`)));
    // A square for each of the game's face values, in a row.
    const side = patches.height;
    if ((value + 1) * side > patches.width) throw new Error(`${icon} has no material patch for face ${value}`);
    const rgb = new Uint8Array(side * side * 3);
    for (let y = 0; y < side; y++) {
      const from = (y * patches.width + value * side) * patches.channels;
      rgb.set(patches.data.subarray(from, from + side * 3), y * side * 3);
    }
    const art = look.art?.[value];
    if (!art) return { grain: grain(rgb, side) };
    const image = await once(`art ${art.image}`, () => readPng(join(ASSETS, "art", `${art.image}.png`)));
    const decode = art.as === "carving" ? (byte: number) => ((byte - 128) * CARVING_REACH) / 127 : (byte: number) => byte / 255;
    return { grain: grain(rgb, side), art: plane(image, decode) };
  });
}

/** What each of a die's six faces is drawn from. */
export function inputsFor(die: Die): Promise<FaceInputs[]> {
  return Promise.all(die.values.map((value) => faceInputs(die.icon, value)));
}
