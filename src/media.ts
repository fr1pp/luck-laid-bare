import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Art, ASSETS, ROOT, readDice, readFont, readLabelGlyphs, readPng, readPresets } from "./assets.ts";
import { DIST, renderDie } from "./build.ts";
import { encodePng } from "./codecs/png.ts";
import { encodeAnimatedWebp } from "./codecs/webp.ts";
import { type Rgb, toLab } from "./core/colour.ts";
import { advance, type Font, outlines } from "./core/font.ts";
import { Random } from "./core/random.ts";
import { type Bitmap, bitmap, blur, channel, crop, dilate, dropAlpha, resizeRgba, rint, toByte } from "./core/raster.ts";
import { type Contour, coverage, type Die, type Glyphs, type Layout, layout, type Preset, preset, renderStrip } from "./core/strip.ts";

const MEDIA = join(ROOT, "media");
const GALLERY = join(DIST, "gallery");
const W = 1920;
const H = 1080;
const GOLD: Rgb = [253, 234, 136];
const WHITE: Rgb = [255, 255, 255];
const BRONZE: Rgb = [92, 62, 14];
const SHADE: Rgb = [12, 16, 24];
const TITLE_FONT = "Kingdom Come Display Md Display";
const ITALIC_FONT = "Kingdom Come Regular Italic";
const REGULAR_FONT = "Kingdom Come Regular";
// Text the mod page description shows as images, in the game's fonts. Outlined so it reads on light pages too.
const LETTERING: Record<string, [text: string, font: string, size: number, fill: Rgb]> = {
  title: ["Luck Laid Bare", TITLE_FONT, 88, GOLD],
  presets: ["Presets", TITLE_FONT, 36, GOLD],
  installation: ["Installation", TITLE_FONT, 36, GOLD],
  uninstallation: ["Uninstallation", TITLE_FONT, 36, GOLD],
  compatibility: ["Compatibility", TITLE_FONT, 36, GOLD],
  source: ["Source", TITLE_FONT, 36, GOLD],
  percentages_name: ["Percentages", REGULAR_FONT, 26, WHITE],
  bars_name: ["Bars", REGULAR_FONT, 26, WHITE],
  tallies_name: ["Tallies", REGULAR_FONT, 26, WHITE],
  sizes_name: ["Sizes", REGULAR_FONT, 26, WHITE],
  sizes_glow_name: ["Sizes Glow", REGULAR_FONT, 26, WHITE],
};
// Page images are drawn larger than they're shown, so they stay sharp on scaled and high-density screens.
const PREVIEW_ZOOM = 2;
const FLIPBOOK_ZOOM = 1.5;
// Lettering is drawn larger still: its thin outline needs the extra pixels to stay crisp once the browser shrinks it.
const LETTERING_ZOOM = 3;
const PREVIEW_DIE = "dieFavourable";
const FLIPBOOK_SCALE = 1.8;
const FLIPBOOK_HOLD = 148;
const FLIPBOOK_FADE = 20;
const FLIPBOOK_FADE_FRAMES = 2;
const FLIPBOOK_QUALITY = 80;
// Pip, art, pip, art, pip, art, running red to grey.
const SHOWCASE: [die: string, side: number][] = [
  ["dieCursed", 1],
  ["dieDevil", 0],
  ["malir_die_g", 3],
  ["dieBalatro", 0],
  ["zachranaPtacka_die_sad_sergeant", 4],
  ["dieSkull", 1],
];

function background(width = W, height = H, dither = false): Bitmap {
  const out = bitmap(width, height, 4);
  const rng = new Random(0);
  const centre = [6, 15, 27];
  const rim = [0, 1, 4];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = Math.min(Math.max(Math.hypot((x - width / 2) / (width / 2), (y - height * 0.55) / (height / 2)) / 1.2, 0), 1);
      const at = (y * width + x) * 4;
      // Noise under a level's step, so the dark gradient doesn't band.
      for (let k = 0; k < 3; k++) out.data[at + k] = Math.trunc(centre[k] * (1 - t) + rim[k] * t + (dither ? rng.random() : 0));
      out.data[at + 3] = 255;
    }
  }
  return out;
}

// Lays an image or a flat colour over another image, by the top layer's alpha times `opacity`.
function composite(onto: Bitmap, top: Bitmap | Rgb, left = 0, top0 = 0, alpha?: Float64Array): void {
  const flat = Array.isArray(top);
  const width = flat ? onto.width : (top as Bitmap).width;
  const height = flat ? onto.height : (top as Bitmap).height;
  const data = flat ? null : (top as Bitmap).data;
  for (let y = Math.max(0, -top0); y < Math.min(height, onto.height - top0); y++) {
    for (let x = Math.max(0, -left); x < Math.min(width, onto.width - left); x++) {
      const from = (y * width + x) * 4;
      const to = ((y + top0) * onto.width + x + left) * 4;
      const a = alpha ? alpha[y * width + x] : (data as Uint8Array)[from + 3] / 255;
      if (a === 0) continue;
      const under = (onto.data[to + 3] / 255) * (1 - a);
      const out = a + under;
      for (let k = 0; k < 3; k++) {
        const colour = flat ? (top as Rgb)[k] : (data as Uint8Array)[from + k];
        onto.data[to + k] = toByte((colour * a + onto.data[to + k] * under) / out);
      }
      onto.data[to + 3] = toByte(out * 255);
    }
  }
}

// The box of the pixels that aren't clear: [left, top, right, bottom), or null if none.
function inkBox(alpha: ArrayLike<number>, width: number, height: number, stride = 1, at = 0): [number, number, number, number] | null {
  let [left, top, right, bottom] = [width, height, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!alpha[(y * width + x) * stride + at]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
  }
  return right ? [left, top, right, bottom] : null;
}

interface Text {
  /** In pixels from the start of the baseline, y down. */
  contours: Contour[];
  width: number;
}

// A line of text set at a pixel size.
function setText(font: Font, text: string, size: number): Text {
  const contours: Contour[] = [];
  let x = 0;
  for (const char of text) {
    for (const contour of outlines(font, char)) contours.push(contour.map((v, i) => (i % 2 ? v * size : x + v * size)));
    x += advance(font, char) * size;
  }
  return { contours, width: x };
}

// How far above the baseline the text's ink reaches, in whole pixels.
function inkAscent(text: Text): number {
  let top = 0;
  for (const contour of text.contours) for (let i = 1; i < contour.length; i += 2) top = Math.min(top, contour[i]);
  return Math.ceil(-top);
}

function drawText(onto: Bitmap, text: Text, x: number, baseline: number, fill: Rgb): void {
  composite(onto, fill, 0, 0, coverage(text.contours, x, baseline, onto.width, onto.height));
}

function lettering(font: Font, text: string, size: number, fill: Rgb): Bitmap {
  const zoom = LETTERING_ZOOM;
  const pad = 4 * zoom;
  const stroke = (size > 60 ? 2 : 1) * zoom;
  const set = setText(font, text, size * zoom);
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const contour of set.contours) {
    for (let i = 0; i < contour.length; i += 2) {
      left = Math.min(left, contour[i]);
      right = Math.max(right, contour[i]);
      top = Math.min(top, contour[i + 1]);
      bottom = Math.max(bottom, contour[i + 1]);
    }
  }
  // Trimmed to the ink sideways so headings line up with the text's left edge.
  const x = stroke - Math.floor(left);
  const baseline = pad + stroke - Math.floor(top);
  const out = bitmap(x + Math.ceil(right) + stroke, baseline + Math.ceil(bottom) + stroke + pad, 4);
  composite(out, BRONZE, 0, 0, coverage(set.contours, x, baseline, out.width, out.height, stroke));
  drawText(out, set, x, baseline, fill);
  return out;
}

function padded(image: Bitmap, pad: number): Bitmap {
  const out = bitmap(image.width + 2 * pad, image.height + 2 * pad, 4);
  composite(out, image, pad, pad);
  return out;
}

async function pagePreview(art: Art, die: Die, p: Preset, at: Layout, glyphs: Glyphs): Promise<Bitmap> {
  // The page's previews get a faint dark edge and halo, unseen on dark pages but enough to carry them on light ones.
  const image = padded(await renderDie(art, die, { ...p, outline: 1.0, outlineOpacity: 0.45 }, at, glyphs, PREVIEW_ZOOM), 8 * PREVIEW_ZOOM);
  const halo = blur(dilate(channel(image, 3), 2 * PREVIEW_ZOOM + 1), 2.5 * PREVIEW_ZOOM);
  const shade = bitmap(image.width, image.height, 4);
  for (let i = 0; i < halo.data.length; i++) shade.data.set([...SHADE, rint(halo.data[i] * 0.55)], i * 4);
  composite(shade, image);
  return shade;
}

function cropToInk(image: Bitmap): Bitmap {
  const ink = inkBox(image.data, image.width, image.height, 4, 3);
  if (!ink) throw new Error("nothing was drawn");
  return crop(image, ink[0], ink[1], ink[2] - ink[0], ink[3] - ink[1]);
}

function mainImage(faces: Bitmap, title: Font): Bitmap {
  const image = background();
  const text = setText(title, "Luck Laid Bare", 175);
  const ascent = inkAscent(text);
  const baseline = Math.floor((H - (ascent + 130 + faces.height)) / 2) + ascent;
  drawText(image, text, W / 2 - text.width / 2, baseline, GOLD);
  composite(image, faces, Math.floor((W - faces.width) / 2), baseline + 130);
  return image;
}

function card(die: Die, faces: Bitmap, margin: number, icon: Bitmap, title: Font, italic: Font): Bitmap {
  const image = background();
  const left = Math.floor((W - faces.width) / 2) + margin;
  const top = Math.floor((H - (230 + 120 + faces.height - margin)) / 2);
  composite(image, resizeRgba(icon, 200, 200, "lanczos"), left, top + 15);
  drawText(image, setText(title, die.title, 100), left + 230, top + 105, GOLD);
  drawText(image, setText(italic, "Dice", 70), left + 233, top + 200, WHITE);
  composite(image, faces, left - margin, top + 350 - margin);
  return image;
}

// An order to show images in so each is close in colour to the next: a short round trip through
// their median colours, opened at its biggest jump.
function colourTour(images: Bitmap[]): number[] {
  const labs = images.map((image) => {
    const solid: number[][] = [[], [], []];
    for (let i = 0; i < image.data.length; i += 4) {
      if (image.data[i + 3] > 242) for (let k = 0; k < 3; k++) solid[k].push(image.data[i + k]);
    }
    const median = solid.map((values) => {
      values.sort((a, b) => a - b);
      return (values[(values.length - 1) >> 1] + values[values.length >> 1]) / 2;
    });
    return toLab(median);
  });
  const gap = (a: number, b: number) => Math.hypot(labs[a][0] - labs[b][0], labs[a][1] - labs[b][1], labs[a][2] - labs[b][2]);
  const tour = [0];
  while (tour.length < images.length) {
    let next = -1;
    for (let j = 0; j < images.length; j++) {
      if (!tour.includes(j) && (next < 0 || gap(tour.at(-1) as number, j) < gap(tour.at(-1) as number, next))) next = j;
    }
    tour.push(next);
  }
  // Uncrosses pairs of legs for as long as that shortens the trip.
  for (let shortened = true; shortened;) {
    shortened = false;
    for (let i = 1; i < tour.length; i++) {
      for (let j = i + 1; j < tour.length; j++) {
        const [a, b, c, d] = [tour[i - 1], tour[i], tour[j], tour[(j + 1) % tour.length]];
        if (gap(a, c) + gap(b, d) < gap(a, b) + gap(c, d) - 1e-9) {
          tour.splice(i, j - i + 1, ...tour.slice(i, j + 1).reverse());
          shortened = true;
        }
      }
    }
  }
  // The loop restarts across its biggest colour jump.
  let seam = 0;
  for (let k = 1; k < tour.length; k++) {
    if (gap(tour[k - 1], tour[k]) > gap(tour.at(seam - 1) as number, tour[seam])) seam = k;
  }
  return [...tour.slice(seam), ...tour.slice(0, seam)];
}

function crossfade(a: Bitmap, b: Bitmap, t: number): Bitmap {
  const out = bitmap(a.width, a.height, 4);
  for (let i = 0; i < out.data.length; i += 4) {
    const alphaA = (a.data[i + 3] / 255) * (1 - t);
    const alphaB = (b.data[i + 3] / 255) * t;
    const alpha = alphaA + alphaB;
    for (let k = 0; k < 3; k++) out.data[i + k] = alpha > 0 ? Math.round((a.data[i + k] * alphaA + b.data[i + k] * alphaB) / alpha) : 0;
    out.data[i + 3] = Math.round(alpha * 255);
  }
  return out;
}

// Every distinct die, one after another, as an animation. Returns its width.
async function flipbook(art: Art, dice: Die[], glyphs: Glyphs): Promise<number> {
  const p = preset({ label: "none", glow: false, greyZero: false });
  const at = layout(dice, p, glyphs);
  const looks = new Map<string, Bitmap>();
  for (const die of dice) {
    const image = await renderDie(art, die, p, at, glyphs, FLIPBOOK_SCALE * FLIPBOOK_ZOOM);
    const key = Bun.hash(image.data).toString();
    if (!looks.has(key)) looks.set(key, image);
  }
  const images = [...looks.values()];
  const pages = colourTour(images).map((i) => images[i]);
  const frames: Bitmap[] = [];
  const durations: number[] = [];
  pages.forEach((page, i) => {
    frames.push(page);
    durations.push(FLIPBOOK_HOLD);
    for (let step = 1; step <= FLIPBOOK_FADE_FRAMES; step++) {
      frames.push(crossfade(page, pages[(i + 1) % pages.length], step / (FLIPBOOK_FADE_FRAMES + 1)));
      durations.push(FLIPBOOK_FADE);
    }
  });
  await Bun.write(join(MEDIA, "flipbook.webp"), await encodeAnimatedWebp(frames, durations, FLIPBOOK_QUALITY));
  return frames[0].width;
}

// Sets the width each image is shown at in the documents: its drawn width divided by the zoom it was drawn at.
async function showAtSize(documents: string[], widths: Map<string, number>): Promise<void> {
  const shown = (file: string) => {
    const width = widths.get(file);
    if (width === undefined) throw new Error(`media/${file} isn't one of the images drawn`);
    return width;
  };
  for (const document of documents) {
    let text = await Bun.file(document).text();
    text = text.replace(/<img src="media\/([^"]+)" width="\d+"/g, (_, file) => `<img src="media/${file}" width="${shown(file)}"`);
    text = text.replace(/\[img width=\d+\]([^[]*\/media\/([^[]+))\[\/img\]/g, (_, url, file) => `[img width=${shown(file)}]${url}[/img]`);
    await Bun.write(document, text);
  }
}

async function main(): Promise<void> {
  const [dice, presets, glyphs] = await Promise.all([readDice(), readPresets(), readLabelGlyphs()]);
  const [title, italic, regular] = await Promise.all([TITLE_FONT, ITALIC_FONT, REGULAR_FONT].map(readFont));
  const fonts: Record<string, Font> = { [TITLE_FONT]: title, [ITALIC_FONT]: italic, [REGULAR_FONT]: regular };
  const art = new Art();
  const named = (name: string) => {
    const die = dice.find((d) => d.name === name);
    if (!die) throw new Error(`no die is named ${name}`);
    return die;
  };
  await mkdir(MEDIA, { recursive: true });
  await mkdir(GALLERY, { recursive: true });
  const widths = new Map<string, number>();
  const save = async (name: string, image: Bitmap, zoom: number) => {
    await Bun.write(join(MEDIA, `${name}.png`), encodePng(image));
    widths.set(`${name}.png`, rint(image.width / zoom));
  };
  for (const [name, p] of Object.entries(presets)) {
    await save(name, await pagePreview(art, named(PREVIEW_DIE), p, layout(dice, p, glyphs), glyphs), PREVIEW_ZOOM);
  }
  widths.set("flipbook.webp", rint((await flipbook(art, dice, glyphs)) / FLIPBOOK_ZOOM));
  for (const [name, [text, font, size, fill]] of Object.entries(LETTERING))
    await save(name, lettering(fonts[font], text, size, fill), LETTERING_ZOOM);
  await showAtSize([join(ROOT, "README.md"), join(ROOT, "description.bbcode")], widths);
  await Bun.write(join(DIST, "banner.png"), encodePng(dropAlpha(background(1300, 372, true))));

  const p = presets.percentages;
  const at = layout(dice, p, glyphs);
  const slots = await Promise.all(
    SHOWCASE.map(async ([name, side]) => ({ die: named(name), side, face: await art.face(named(name).icon, named(name).values[side]) })),
  );
  const faces = cropToInk(renderStrip(slots, { ...p, glow: false }, at, glyphs, 3.0));
  await Bun.write(join(GALLERY, "00_main.png"), encodePng(dropAlpha(mainImage(faces, title))));
  const layouts = Object.values(presets).map((each) => ({ preset: each, at: layout(dice, each, glyphs) }));
  const showcased = SHOWCASE.map(([name]) => named(name));
  let turn = 0;
  let n = 0;
  for (const die of [...showcased, ...dice.filter((d) => !showcased.includes(d))]) {
    // A fair die drawn without labels shows six identical faces, so it takes the next preset that has them.
    while (new Set(die.weights).size === 1 && layouts[turn % layouts.length].preset.label === "none") turn++;
    const chosen = layouts[turn % layouts.length];
    // The whole strip, glow margins included, so every card lays out the same.
    const scale = 3.6;
    const strip = await renderDie(art, die, chosen.preset, chosen.at, glyphs, scale);
    const icon = await readPng(join(ASSETS, "icons", `${die.icon}.png`));
    const image = card(die, strip, rint(chosen.at.top * scale), icon, title, italic);
    await Bun.write(join(GALLERY, `${String(++n).padStart(2, "0")}_${die.name}.png`), encodePng(dropAlpha(image)));
    turn++;
  }
}

await main();
