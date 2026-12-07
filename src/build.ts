import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { ASSETS, inputsFor, type ListedDie, ROOT, readDice, readLabelGlyphs } from "./assets.ts";
import { encodeDds } from "./codecs/dds.ts";
import { encodePng } from "./codecs/png.ts";
import { zip } from "./codecs/zip.ts";
import { LOOKS } from "./die/looks.ts";
import { type Die, drawStrip, type Glyphs, geometry, PRESETS, type Preset, slotsOf } from "./die/strip.ts";
import { type Bitmap, bitmap, paste } from "./image.ts";

export const DIST = join(ROOT, "dist");
const PREVIEWS = join(ROOT, "previews");
const MOD_ID = "LuckLaidBare";
// Must equal the modid in mod.manifest: mod_order.txt lists mods by id, and some mod managers write folder names into it.
const FOLDER = "luck_laid_bare";
const TEXTURES = `Libs/UI/Textures/${MOD_ID}`;
const DESCRIPTION_SIZE = 38;
// The width of the description field, in the units the game's interface is laid out in.
const IMG_WIDTH = 661;

/** A die's six faces with their labels. */
export async function renderDie(die: Die, preset: Preset, glyphs: Glyphs, scale = 1): Promise<Bitmap> {
  const look = LOOKS[die.icon];
  if (!look) throw new Error(`${die.name} has icon ${die.icon}, which has no look in looks.ts`);
  return drawStrip(slotsOf(die, look, await inputsFor(die)), preset, glyphs, scale);
}

function description(die: ListedDie, preset: Preset, text: string): string {
  const at = geometry(preset);
  const img = `<img src='img://${TEXTURES}/${die.ui_info}.dds' width='${IMG_WIDTH}' height='${Math.round((IMG_WIDTH * at.height) / at.width)}'/>`;
  return `<p align='left'>${img}</p><font size='${DESCRIPTION_SIZE}'><br/></font>${text}`;
}

function localizationXml(rows: string[][]): string {
  const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const cell = (text: string) => (text ? `<Cell>${escape(text)}</Cell>` : "<Cell />");
  return rows.length ? `<Table>${rows.map((cells) => `<Row>${cells.map(cell).join("")}</Row>`).join("")}</Table>` : "<Table />";
}

/** One preset's mod as a zip: the manifest, a pak of every die's strip, and a pak of descriptions per language. */
export function modZip(
  dice: ListedDie[],
  preset: Preset,
  images: Bitmap[],
  languages: Record<string, Record<string, string>>,
  manifest: Uint8Array,
): Uint8Array {
  const textures: Record<string, Uint8Array> = {};
  dice.forEach((die, i) => {
    textures[`${TEXTURES}/${die.ui_info}.dds`] = encodeDds(images[i]);
  });
  const files: Record<string, Uint8Array> = {
    "mod.manifest": manifest,
    "Data/lucklaidbare_textures.pak": zip(textures),
  };
  for (const [pak, texts] of Object.entries(languages)) {
    const rows = dice
      .filter((die) => texts[die.ui_info])
      .map((die) => [die.ui_info, texts[die.ui_info], description(die, preset, texts[die.ui_info])]);
    files[`Localization/${pak}`] = zip({ "luck_laid_bare.xml": localizationXml(rows) });
  }
  return zip(Object.fromEntries(Object.entries(files).map(([path, data]) => [`${FOLDER}/${path}`, data])));
}

async function savePreview(name: string, images: Bitmap[]): Promise<void> {
  const { width, height } = images[0];
  const sheet = bitmap(width * 2, height * Math.ceil(images.length / 2), 4);
  images.forEach((image, i) => paste(sheet, image, (i % 2) * width, (i >> 1) * height));
  await Bun.write(join(PREVIEWS, `${name}.png`), encodePng(sheet));
}

async function main(): Promise<void> {
  const [dice, glyphs] = await Promise.all([readDice(), readLabelGlyphs()]);
  const languages = await Bun.file(join(ASSETS, "descriptions.json")).json();
  const manifest = await Bun.file(join(ROOT, "mod.manifest")).bytes();
  await mkdir(DIST, { recursive: true });
  await mkdir(PREVIEWS, { recursive: true });
  for (const [name, preset] of Object.entries(PRESETS)) {
    const images: Bitmap[] = [];
    for (const die of dice) images.push(await renderDie(die, preset, glyphs));
    const out = `${MOD_ID}_${name}.zip`;
    await Bun.write(join(DIST, out), modZip(dice, preset, images, languages, manifest));
    console.log(`${out}: ${dice.length} dice, ${Object.keys(languages).length} languages, ${images[0].width}x${images[0].height} textures`);
    await savePreview(name, images);
  }
}

if (import.meta.main) await main();
