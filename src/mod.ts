import { encodeDds } from "./codecs/dds.ts";
import { zip } from "./codecs/zip.ts";
import type { ListedDie } from "./dice.ts";
import type { Bitmap } from "./image.ts";
import { geometry, type Preset } from "./render/strip.ts";

export const MOD_ID = "LuckLaidBare";
// Must equal the modid in mod.manifest: mod_order.txt lists mods by id, and some mod managers write folder names into it.
const FOLDER = "luck_laid_bare";
const TEXTURES = `Libs/UI/Textures/${MOD_ID}`;
const DESCRIPTION_SIZE = 38;
// The width of the description field, in the units the game's interface is laid out in.
const IMG_WIDTH = 661;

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
