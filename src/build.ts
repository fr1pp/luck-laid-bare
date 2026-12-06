import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Art, ASSETS, ROOT, readDice, readLabelGlyphs, readPresets } from "./assets.ts";
import { encodeDds } from "./codecs/dds.ts";
import { encodePng } from "./codecs/png.ts";
import { zip } from "./codecs/zip.ts";
import { type Bitmap, bitmap, paste } from "./core/raster.ts";
import { type Die, type Glyphs, IMG_WIDTH, imgHeight, type Layout, layout, type Preset, renderStrip } from "./core/strip.ts";

export const DIST = join(ROOT, "dist");
const PREVIEWS = join(ROOT, "previews");
const MOD_ID = "LuckLaidBare";
// Must equal the modid in mod.manifest: mod_order.txt lists mods by id, and some mod managers write folder names into it.
const FOLDER = "luck_laid_bare";
const TEXTURES = `Libs/UI/Textures/${MOD_ID}`;
const DESCRIPTION_SIZE = 38;

/** A die's six faces with their labels. */
export async function renderDie(art: Art, die: Die, preset: Preset, at: Layout, glyphs: Glyphs, zoom = 1): Promise<Bitmap> {
  const slots = await Promise.all(die.values.map(async (value, side) => ({ die, side, face: await art.face(die.icon, value) })));
  return renderStrip(slots, preset, at, glyphs, zoom);
}

function description(die: Die, at: Layout, text: string): string {
  const img = `<img src='img://${TEXTURES}/${die.ui_info}.dds' width='${IMG_WIDTH}' height='${imgHeight(at)}'/>`;
  return `<p align='left'>${img}</p><font size='${DESCRIPTION_SIZE}'><br/></font>${text}`;
}

function localizationXml(rows: string[][]): string {
  const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const cell = (text: string) => (text ? `<Cell>${escape(text)}</Cell>` : "<Cell />");
  return rows.length ? `<Table>${rows.map((cells) => `<Row>${cells.map(cell).join("")}</Row>`).join("")}</Table>` : "<Table />";
}

/** One preset's mod as a zip: the manifest, a pak of every die's strip, and a pak of descriptions per language. */
export function modZip(
  dice: Die[],
  at: Layout,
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
      .map((die) => [die.ui_info, texts[die.ui_info], description(die, at, texts[die.ui_info])]);
    files[`Localization/${pak}`] = zip({ "luck_laid_bare.xml": localizationXml(rows) });
  }
  return zip(Object.fromEntries(Object.entries(files).map(([path, data]) => [`${FOLDER}/${path}`, data])));
}

async function savePreview(name: string, images: Bitmap[], at: Layout): Promise<void> {
  const sheet = bitmap(at.width * 2, at.height * Math.ceil(images.length / 2), 4);
  images.forEach((image, i) => paste(sheet, image, (i % 2) * at.width, (i >> 1) * at.height));
  await Bun.write(join(PREVIEWS, `${name}.png`), encodePng(sheet));
}

async function main(): Promise<void> {
  const [dice, presets, glyphs] = await Promise.all([readDice(), readPresets(), readLabelGlyphs()]);
  const languages = await Bun.file(join(ASSETS, "descriptions.json")).json();
  const manifest = await Bun.file(join(ROOT, "mod.manifest")).bytes();
  const art = new Art();
  await mkdir(DIST, { recursive: true });
  await mkdir(PREVIEWS, { recursive: true });
  for (const [name, preset] of Object.entries(presets)) {
    const at = layout(dice, preset, glyphs);
    const images: Bitmap[] = [];
    for (const die of dice) images.push(await renderDie(art, die, preset, at, glyphs));
    const out = `${MOD_ID}_${name}.zip`;
    await Bun.write(join(DIST, out), modZip(dice, at, images, languages, manifest));
    console.log(`${out}: ${dice.length} dice, ${Object.keys(languages).length} languages, ${at.width}x${at.height} textures`);
    await savePreview(name, images, at);
  }
}

if (import.meta.main) await main();
