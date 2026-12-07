import { join } from "node:path";
import { decodePng } from "./codecs/png.ts";
import { type FaceInputs, grain, type Plane } from "./die/face.ts";
import { LOOKS } from "./die/looks.ts";
import type { Die, Glyphs } from "./die/strip.ts";
import type { Bitmap } from "./image.ts";

export const ROOT = join(import.meta.dir, "..");
export const ASSETS = join(ROOT, "assets");

export async function readPng(path: string): Promise<Bitmap> {
  return decodePng(await Bun.file(path).bytes());
}

/** A die as extraction lists it. */
export interface ListedDie extends Die {
  title: string;
  ui_info: string;
}

export async function readDice(): Promise<ListedDie[]> {
  return Bun.file(join(ASSETS, "dice.json")).json();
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
  return Bun.file(join(ASSETS, "fonts", `${name}.json`)).json();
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

// Material patches are stored per icon, a 128-pixel square for each of the game's face values in a row.
// The three bone dice with a devil's head differ only in colour and share theirs.
const PATCHES: Record<string, string> = { dieTeeth_a: "dieTeeth", dieTeeth_b: "dieTeeth", dieTeeth_c: "dieTeeth" };
const PATCH = 128;
// How many pixels of the game's the ends of a carving's stored range of distances stand for.
const CARVING_REACH = 8;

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
    const patches = await once(`patches ${icon}`, () => readPng(join(ASSETS, "patches", `${PATCHES[icon] ?? icon}.png`)));
    if ((value + 1) * PATCH > patches.width) throw new Error(`${icon} has no material patch for face ${value}`);
    const rgb = new Uint8Array(PATCH * PATCH * 3);
    for (let y = 0; y < PATCH; y++) {
      const from = (y * patches.width + value * PATCH) * patches.channels;
      rgb.set(patches.data.subarray(from, from + PATCH * 3), y * PATCH * 3);
    }
    const art = look.art?.[value];
    if (!art) return { grain: grain(rgb, PATCH) };
    const image = await once(`art ${art.image}`, () => readPng(join(ASSETS, "art", `${art.image}.png`)));
    const decode = art.as === "carving" ? (byte: number) => ((byte - 128) * CARVING_REACH) / 127 : (byte: number) => byte / 255;
    return { grain: grain(rgb, PATCH), art: plane(image, decode) };
  });
}

/** What each of a die's six faces is drawn from. */
export function inputsFor(die: Die): Promise<FaceInputs[]> {
  return Promise.all(die.values.map((value) => faceInputs(die.icon, value)));
}
