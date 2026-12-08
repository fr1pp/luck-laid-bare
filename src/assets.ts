import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { decodePng, encodePng } from "./codecs/png.ts";
import type { ListedDie } from "./dice.ts";
import { type Bitmap, bitmap, crop, dropAlpha, paste } from "./image.ts";
import type { FaceInputs } from "./render/face.ts";
import { faceInputs } from "./render/inputs.ts";
import { LOOKS } from "./render/looks.ts";
import type { Font } from "./render/text.ts";

export const ROOT = join(import.meta.dir, "..");
const ASSETS = join(ROOT, "assets");
const EXTRACTED = ["icons", "fonts", "art", "swatches"];

/** The font the game's item panel is set in, which the labels are drawn in too. */
export const LABEL_FONT = "Kingdom Light Regular";

const json = (value: unknown) => `${JSON.stringify(value, null, 1)}\n`;

// A file extraction writes.
async function extracted(...path: string[]): Promise<Bun.BunFile> {
  const file = Bun.file(join(ASSETS, ...path));
  if (!(await file.exists())) throw new Error(`${join("assets", ...path)} is missing: run \`bun run extract\` first`);
  return file;
}

async function readImage(...path: string[]): Promise<Bitmap> {
  return decodePng(await (await extracted(...path)).bytes());
}

/** Empties the folders extraction fills. */
export async function clearExtracted(): Promise<void> {
  for (const folder of EXTRACTED) {
    await rm(join(ASSETS, folder), { recursive: true, force: true });
    await mkdir(join(ASSETS, folder), { recursive: true });
  }
}

export interface GameVersion {
  branch: string;
  assembly: number;
}

export async function saveVersion(version: GameVersion): Promise<void> {
  await Bun.write(join(ASSETS, "game_version.json"), json(version));
}

export async function saveDice(dice: ListedDie[]): Promise<void> {
  await Bun.write(join(ASSETS, "dice.json"), json(dice));
}

export async function readDice(): Promise<ListedDie[]> {
  return (await extracted("dice.json")).json();
}

/** Each language pak's descriptions of the dice, by the dice's keys. */
export type Descriptions = Record<string, Record<string, string>>;

export async function saveDescriptions(descriptions: Descriptions): Promise<void> {
  await Bun.write(join(ASSETS, "descriptions.json"), json(descriptions));
}

export async function readDescriptions(): Promise<Descriptions> {
  return (await extracted("descriptions.json")).json();
}

export async function saveIcon(icon: string, image: Bitmap): Promise<void> {
  await Bun.write(join(ASSETS, "icons", `${icon}.png`), encodePng(image));
}

function readIcon(icon: string): Promise<Bitmap> {
  return readImage("icons", `${icon}.png`);
}

/** An icon enlarged by hand and put in `assets/upscaled/`, or the game's own where there is none. */
export async function readLargeIcon(icon: string): Promise<Bitmap> {
  const enlarged = Bun.file(join(ASSETS, "upscaled", `${icon}.png`));
  return (await enlarged.exists()) ? decodePng(await enlarged.bytes()) : readIcon(icon);
}

/** A font's name with its style, as it is saved and asked for. */
export function fontName(font: { name: string; style: string }): string {
  const style = font.style === "normal" ? "" : font.style.replace(/\b\w/g, (c) => c.toUpperCase());
  return [font.name, style].filter(Boolean).join(" ");
}

export async function saveFont(font: Font): Promise<void> {
  await Bun.write(join(ASSETS, "fonts", `${fontName(font)}.json`), json(font));
}

export async function readFont(name: string): Promise<Font> {
  return (await extracted("fonts", `${name}.json`)).json();
}

/** A photograph of a material, one of those kept in the repository. */
export async function readPhoto(name: string): Promise<Bitmap> {
  const path = join(ASSETS, "materials", `${name}.jpg`);
  if (!(await Bun.file(path).exists())) throw new Error(`assets/materials has no photograph named ${name}`);
  return dropAlpha(decodePng(await new Bun.Image(path).png({ compressionLevel: 0 }).bytes()));
}

/** Saves the swatches of an icon's faces, one for each of the game's values from 0, in a row. */
export async function saveSwatches(icon: string, squares: Bitmap[]): Promise<void> {
  const side = squares[0].width;
  const row = bitmap(squares.length * side, side);
  squares.forEach((square, value) => paste(row, square, value * side, 0));
  await Bun.write(join(ASSETS, "swatches", `${icon}.png`), encodePng(row));
}

async function readSwatch(icon: string, value: number): Promise<Bitmap> {
  const row = await once(`swatches ${icon}`, () => readImage("swatches", `${icon}.png`));
  if ((value + 1) * row.height > row.width) throw new Error(`${icon} has no material swatch for face ${value}`);
  return crop(row, value * row.height, 0, row.height, row.height);
}

export async function hasArt(name: string): Promise<boolean> {
  return Bun.file(join(ASSETS, "art", `${name}.png`)).exists();
}

export async function saveArt(name: string, image: Bitmap): Promise<void> {
  await Bun.write(join(ASSETS, "art", `${name}.png`), encodePng(image));
}

const loaded = new Map<string, Promise<unknown>>();
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  if (!loaded.has(key)) loaded.set(key, load());
  return loaded.get(key) as Promise<T>;
}

/** What one face of the die an icon shows is drawn from. */
export function loadInputs(icon: string, value: number): Promise<FaceInputs> {
  return once(`${icon} ${value}`, async () => {
    const look = LOOKS[icon];
    if (!look) throw new Error(`${icon} has no look in looks.ts`);
    const art = look.art?.[value];
    const artwork = art ? await once(`art ${art.image}`, () => readImage("art", `${art.image}.png`)) : undefined;
    return faceInputs(look, value, await readSwatch(icon, value), artwork);
  });
}
