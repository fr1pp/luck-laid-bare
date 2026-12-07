import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { LABEL_FONT, ROOT, readDescriptions, readDice, readFont } from "../src/assets.ts";
import { encodePng } from "../src/codecs/png.ts";
import { renderDie } from "../src/dice.ts";
import { type Bitmap, bitmap, paste } from "../src/image.ts";
import { MOD_ID, modZip } from "../src/mod.ts";
import { PRESETS } from "../src/render/strip.ts";

const DIST = join(ROOT, "dist");
const PREVIEWS = join(ROOT, "previews");

async function savePreview(name: string, images: Bitmap[]): Promise<void> {
  const { width, height } = images[0];
  const sheet = bitmap(width * 2, height * Math.ceil(images.length / 2), 4);
  images.forEach((image, i) => paste(sheet, image, (i % 2) * width, (i >> 1) * height));
  await Bun.write(join(PREVIEWS, `${name}.png`), encodePng(sheet));
}

const [dice, font, languages] = await Promise.all([readDice(), readFont(LABEL_FONT), readDescriptions()]);
const manifest = await Bun.file(join(ROOT, "mod.manifest")).bytes();
await mkdir(DIST, { recursive: true });
await mkdir(PREVIEWS, { recursive: true });
for (const [name, preset] of Object.entries(PRESETS)) {
  const images: Bitmap[] = [];
  for (const die of dice) images.push(await renderDie(die, preset, font));
  const out = `${MOD_ID}_${name}.zip`;
  await Bun.write(join(DIST, out), modZip(dice, preset, images, languages, manifest));
  console.log(`${out}: ${dice.length} dice, ${Object.keys(languages).length} languages, ${images[0].width}x${images[0].height} textures`);
  await savePreview(name, images);
}
