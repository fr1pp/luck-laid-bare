import { join } from "node:path";
import { ART, carving, inked, marks, symbol } from "../src/art.ts";
import {
  clearExtracted,
  type Descriptions,
  fontName,
  hasArt,
  readPhoto,
  saveArt,
  saveDescriptions,
  saveDice,
  saveFont,
  saveIcon,
  saveSwatches,
  saveVersion,
} from "../src/assets.ts";
import { faceBoxes } from "../src/codecs/cgf.ts";
import { decodeDds, decodeTexture } from "../src/codecs/dds.ts";
import { Paks } from "../src/codecs/pak.ts";
import { swfFonts } from "../src/codecs/swf.ts";
import { type Bitmap, bitmap, crop, dropAlpha, shrunk } from "../src/image.ts";
import { swatches } from "../src/swatches.ts";
import { LOOKS } from "../src/render/looks.ts";
import { type GameDie, readDescriptions, readDice } from "../src/tables.ts";

const FONTS = "Libs/UI/gfxfontlib_glyphs.gfx";
// The fonts the mod draws in: the item panel's, for the labels, and those the mod page's images are lettered in.
const FONTS_USED = ["Kingdom Light Regular", "Kingdom Come Display Md Display", "Kingdom Come Regular", "Kingdom Come Regular Italic"];
const MODELS = "Objects/manmade/task_specific_props/entertainment/games/dice/";
const ICON = (icon: string) => `Libs/UI/Textures/Icons/Items/${icon}_icon.dds`;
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

// One side of a die's texture, as wide as artwork is stored and clear where it reaches past the
// texture. `inset` trims the flat of the face by a share of its size, or with a negative share
// reaches past it.
async function textureSide(paks: Paks, die: GameDie, value: number, inset: number): Promise<Bitmap> {
  let material = die.material;
  if (!material) {
    const named = /objects\/manmade\/[\w/]+/.exec(new TextDecoder("latin1").decode(await paks.read(`${MODELS}${die.model}.cgf`)));
    if (!named) throw new Error(`${die.model}.cgf names no material`);
    material = named[0].split("/").at(-1) as string;
  }
  const diffuse = /File="\.\/(\w+)\.tif" Map="Diffuse"/.exec(new TextDecoder().decode(await paks.read(`${MODELS}${material}.mtl`)));
  if (!diffuse) throw new Error(`${material}.mtl names no diffuse texture`);
  const path = `${MODELS}${diffuse[1]}.dds`;
  // Larger textures keep their images in numbered parts, the largest in the highest.
  let part = 0;
  while (paks.has(`${path}.${part + 1}`)) part++;
  const texture = decodeTexture(await paks.read(path), part ? await paks.read(`${path}.${part}`) : undefined);
  const [left, top, right, bottom] = faceBoxes(await paks.read(`${MODELS}${die.model}.cgfm`), die.model, VALUE_AXES)[value];
  const dx = (right - left) * inset;
  const dy = (bottom - top) * inset;
  const x0 = Math.round((left + dx) * texture.width);
  const y0 = Math.round((top + dy) * texture.height);
  const side = crop(texture, x0, y0, Math.round((right - dx) * texture.width) - x0, Math.round((bottom - dy) * texture.height) - y0);
  return shrunk(side, ART, ART);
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

const game = process.env.KCD2;
if (!game) throw new Error("set KCD2 to the game's folder");
const ui = await Paks.open(game, "IPL_GameData.pak", "Libs/UI/");
await clearExtracted();
const build = await Bun.file(join(game, "whdlversions.json")).json();
const version = { branch: build.Preset.Branch.Name, assembly: build.Assembly.Id };
await saveVersion(version);

const dice = await readDice(game);
for (const die of dice) {
  if (!(die.icon in LOOKS)) throw new Error(`${die.name} has icon ${die.icon}, which has no look in looks.ts`);
  await saveIcon(die.icon, decodeDds(await ui.read(ICON(die.icon))));
}
const localization = join(game, "Localization");
const english = await readDescriptions(join(localization, "English_xml.pak"), new Set(dice.map((die) => die.ui_name)));
const listed = dice.map(({ name, icon, ui_info, ui_name, values, weights }) => {
  if (!(ui_name in english)) throw new Error(`${name} has no English title`);
  return { name, icon, ui_info, values, weights, title: english[ui_name] };
});
await saveDice(listed);

const keys = new Set(dice.map((die) => die.ui_info));
const paks = [...new Bun.Glob("*_xml.pak").scanSync({ cwd: localization })].sort();
const descriptions: Descriptions = {};
for (const pak of paks) descriptions[pak] = await readDescriptions(join(localization, pak), keys);
await saveDescriptions(descriptions);

// Each die's squares of surface texture, cut from the photograph of its material. Wood's streaks are its grain, and stay.
for (const icon of new Set(dice.map((die) => die.icon))) {
  const { photo, material } = LOOKS[icon].surface;
  const faces = 1 + Math.max(...dice.filter((die) => die.icon === icon).flatMap((die) => die.values));
  await saveSwatches(icon, swatches(await readPhoto(photo), material === "wood", icon, faces));
}

// The faces that show artwork, each from where the game keeps it.
const objects = await Paks.open(game, "*Objects*.pak", MODELS);
for (const die of dice) {
  for (const [value, art] of Object.entries(LOOKS[die.icon].art ?? {})) {
    if (await hasArt(art.image)) continue;
    if (art.image === "devil") {
      await saveArt(art.image, carving(symbol(crop(decodeDds(await ui.read(SIDES)), DEVIL_LEFT, 0, SYMBOL, SYMBOL))));
    } else if (art.image === "skull") {
      // The skull has no symbol: it is carved where its side of the texture is marked, and the marks reach past the flat.
      await saveArt(art.image, carving(marks(inked(await textureSide(objects, die, Number(value), -0.12)))));
    } else {
      // The joker stands on the texture's side for a one, on its side.
      await saveArt(art.image, dropAlpha(turned(await textureSide(objects, die, 0, 0.03))));
    }
  }
}

// Of each font, only what the mod can be asked to write: plain Latin text and the dice's titles.
const written = new Set(listed.flatMap((die) => [...die.title]));
const missing = new Set(FONTS_USED);
for (const font of swfFonts(await ui.read(FONTS))) {
  if (!missing.delete(fontName(font))) continue;
  const glyphs = Object.fromEntries(Object.entries(font.glyphs).filter(([c]) => (c >= " " && c <= "~") || written.has(c)));
  await saveFont({ ...font, glyphs });
}
if (missing.size) throw new Error(`the game's font library has no ${[...missing].join(" or ")}`);
console.log(`${dice.length} dice, ${paks.length} languages, from ${version.branch} assembly ${version.assembly}`);
