import { type Lab, type Rgb, toLab, toRgb } from "./colour.ts";
import { DEVIL, isPainted, type Look, type Rings } from "./looks.ts";
import { Random } from "./random.ts";
import {
  type Bitmap,
  bitmap,
  blur,
  channel,
  crop,
  dilate,
  dropAlpha,
  erode,
  fillPolygon,
  floodFill,
  fromFloats,
  grey,
  lighter,
  map,
  median,
  offset,
  paste,
  resize,
  subtract,
  turn,
  unit,
  zip,
} from "./raster.ts";

export const SIZE = 128;
const PIXELS = SIZE * SIZE;
const SUPERSAMPLE = 4;
export const LIGHT: readonly [number, number, number] = (() => {
  const length = Math.hypot(0.45, 0.55, 0.7);
  return [-0.45 / length, -0.55 / length, 0.7 / length];
})();
export const BRIGHTNESS = 1.08;

/** Where the face's edge runs, in the 64-pixel face: the same as on the game's own faces. */
export const EDGE = [2.5, 4.5, 61.5, 59.5] as const;

const PIP_PITCH = 29.5;
const PIP_RADIUS = 8.1;
const PIP_GRID: readonly (readonly [number, number])[][] = [
  [[0, 0]],
  [
    [-1, -1],
    [1, 1],
  ],
  [
    [-1, -1],
    [0, 0],
    [1, 1],
  ],
  [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ],
  [
    [-1, -1],
    [1, -1],
    [0, 0],
    [-1, 1],
    [1, 1],
  ],
  [
    [-1, -1],
    [1, -1],
    [-1, 0],
    [1, 0],
    [-1, 1],
    [1, 1],
  ],
];
const PIP_JITTER = 0.03;
const PIP_SIDES = 64;

// Most the material's texture may lighten or darken the surface, in OKLab, so its specks never read as pips.
const TEXTURE_CLIP = 0.06;
const MATERIAL_CROP = 320;
const PATINA: Lab = [0.52, -0.045, -0.01];
const NACRE: readonly [readonly [number, number], readonly [number, number]] = [
  [0.071, 0.001],
  [0.007, -0.067],
];
const BARE_WOOD: Lab = [0.7, 0.026, 0.062];

/** A die's body and pip colours, as its icon shows them. */
export interface Palette {
  light: Lab;
  pip: Lab;
}

/** A square of a material, cleaned of specks, and the size of the image it was cut from. */
export interface MaterialPatch {
  pixels: Bitmap;
  source: { width: number; height: number };
}

/** Everything a face is drawn from besides its look, as decoded pixels. */
export interface FaceSources {
  patch: MaterialPatch;
  palette: Palette;
  /** The six sides of the die's own texture, one pip to six, SIZE square. */
  sides: readonly Bitmap[];
  /** From `devilMask`. */
  devil: Bitmap;
}

export interface Face {
  /** SIZE x SIZE sRGB triples, 0 to 255. */
  surface: Float64Array;
  /** SIZE x SIZE: how far the edge wears in (negative) or out, per unit of wear. */
  edgeNoise: Float64Array;
  look: Look;
}

type Colours = Float64Array;
type Plane = Float64Array;

const clip = (v: number, low: number, high: number) => (v < low ? low : v > high ? high : v);

function blend(under: Colours, over: Colours | Rgb, alpha: Plane, gain = 1): Colours {
  const out = new Float64Array(under.length);
  const flat = over.length === 3;
  for (let i = 0, j = 0; j < alpha.length; i += 3, j++) {
    const a = alpha[j] * gain;
    for (let k = 0; k < 3; k++) out[i + k] = under[i + k] * (1 - a) + over[flat ? k : i + k] * a;
  }
  return out;
}

function rgbOf(lab: Lab): Rgb {
  const [r, g, b] = toRgb(lab);
  return [r, g, b];
}

function noise(rng: Random, grid: number): Plane {
  const small = bitmap(grid, grid);
  for (let i = 0; i < small.data.length; i++) small.data[i] = rng.below(256);
  const bytes = resize(small, SIZE, SIZE, "bicubic").data;
  const out = new Float64Array(PIXELS);
  let mean = 0;
  for (let p = 0; p < PIXELS; p++) mean += bytes[p] / PIXELS;
  let variance = 0;
  for (let p = 0; p < PIXELS; p++) variance += (bytes[p] - mean) ** 2 / PIXELS;
  const deviation = Math.sqrt(variance);
  for (let p = 0; p < PIXELS; p++) out[p] = (bytes[p] - mean) / deviation;
  return out;
}

function glowAt(row: number, column: number, centre: number, spread: number): number {
  return Math.exp(-((column - SIZE * centre) ** 2 + (row - SIZE * centre) ** 2) / (2 * (SIZE * spread) ** 2));
}

function metalSheen(row: number, column: number): number {
  const x = column / SIZE;
  const y = row / SIZE;
  return 0.86 + 0.22 * (1 - (x + y) / 2) + 0.12 * Math.exp(-((x - 0.32) ** 2 + (y - 0.3) ** 2) / 0.035);
}

/** How far inside the face's rounded edge a point of the 64-pixel face lies; negative outside. */
export function inside(x: number, y: number, corner: number): number {
  const [x0, y0, x1, y1] = EDGE;
  const qx = Math.abs(x - (x0 + x1) / 2) - ((x1 - x0) / 2 - corner);
  const qy = Math.abs(y - (y0 + y1) / 2) - ((y1 - y0) / 2 - corner);
  const outX = Math.max(qx, 0);
  const outY = Math.max(qy, 0);
  return corner - Math.sqrt(outX * outX + outY * outY) - Math.min(Math.max(qx, qy), 0);
}

/** Measures a die's body and pip colours from its icon (RGBA). */
export function measurePalette(icon: Bitmap): Palette {
  const rgb = dropAlpha(icon);
  const solid = erode(channel(icon, 3), 5).data;
  const all = toLab(rgb.data);
  const smooth = toLab(median(rgb, 9).data);
  const body: number[] = [];
  const marks: { at: number; apart: number }[] = [];
  for (let p = 0; p < solid.length; p++) {
    if (solid[p] < 250) continue;
    const i = p * 3;
    const apart = Math.hypot(all[i] - smooth[i], all[i + 1] - smooth[i + 1], all[i + 2] - smooth[i + 2]);
    if (apart <= 0.06) body.push(i);
    else marks.push({ at: i, apart });
  }
  const mean = (indices: number[]): [number, number, number] => {
    const sum = [0, 0, 0];
    for (const i of indices) for (let k = 0; k < 3; k++) sum[k] += all[i + k];
    return [sum[0] / indices.length, sum[1] / indices.length, sum[2] / indices.length];
  };
  body.sort((a, b) => all[a] - all[b]);
  const light = mean(body.slice(Math.trunc(body.length * 0.6), Math.trunc(body.length * 0.9)));
  marks.sort((a, b) => b.apart - a.apart);
  const top = marks.slice(0, Math.max(1, marks.length >> 2)).map((m) => m.at);
  const rise = (i: number) => all[i] - smooth[i];
  const lighter = top.reduce((sum, i) => sum + rise(i), 0) > 0;
  const pip = mean(top.filter((i) => rise(i) > 0 === lighter));
  if (Math.abs(pip[0] - light[0]) < 0.3) pip[0] = lighter ? Math.min(0.98, light[0] + 0.3) : Math.max(0.05, light[0] - 0.3);
  return { light, pip };
}

/**
 * The devil's head as a pip mask, from the game's strip of seven 64-pixel face symbols (RGBA):
 * what the head leaves uncovered of the first symbol's silhouette, and its dark lines.
 */
export function devilMask(symbols: Bitmap): Bitmap {
  const one = crop(symbols, 0, 0, 64, 64);
  const devil = crop(symbols, DEVIL * 64, 0, 64, 64);
  const oneAlpha = channel(one, 3);
  const bordered = bitmap(66, 66);
  paste(
    bordered,
    map(oneAlpha, (v) => (v >= 250 ? 255 : 0)),
    1,
    1,
  );
  floodFill(bordered, 0, 0, 128);
  const outside = crop(bordered, 1, 1, 64, 64);
  const silhouette = erode(
    zip(oneAlpha, outside, (a, o) => (o === 128 ? a : 255)),
    11,
  ).data;
  const alpha = channel(devil, 3).data;
  const lab = toLab(dropAlpha(devil).data);
  const body = Float64Array.from(alpha)
    .map((a, p) => (a === 255 ? lab[p * 3] : Infinity))
    .sort();
  const solid = alpha.reduce((count, a) => count + (a === 255 ? 1 : 0), 0);
  const level = body[solid >> 1] - 0.12;
  const mask = new Float64Array(64 * 64);
  for (let p = 0; p < mask.length; p++) {
    const ink = alpha[p] > 0 ? clip((level - lab[p * 3]) / 0.2, 0, 1) : 0;
    mask[p] = Math.max(1 - alpha[p] / 255, ink) * silhouette[p];
  }
  return resize(fromFloats(mask, 64, 64), SIZE, SIZE, "lanczos");
}

// Replaces what stands out from its surroundings with their median. Wood keeps its grain: only broad blemishes go.
function despeckle(image: Bitmap, keepGrain: boolean): Bitmap {
  const smooth = median(image, 17);
  const apart = bitmap(image.width, image.height, 3);
  for (let i = 0; i < apart.data.length; i++) apart.data[i] = Math.abs(image.data[i] - smooth.data[i]);
  let far = map(grey(apart), (v) => (v > 12 ? 255 : 0));
  far = keepGrain
    ? dilate(
        map(blur(far, 3), (v) => (v > 100 ? 255 : 0)),
        9,
      )
    : dilate(far, 3);
  const mask = blur(far, 1.5).data;
  const out = bitmap(image.width, image.height, 3);
  for (let i = 0; i < out.data.length; i++) {
    const m = mask[Math.trunc(i / 3)];
    const t = image.data[i] * (255 - m) + smooth.data[i] * m + 128;
    out.data[i] = ((t >> 8) + t) >> 8;
  }
  return out;
}

/** The seed of everything random about one face of a die. */
export function faceSeed(look: Look, value: number): number {
  return look.seed * 10 + value;
}

/** Whether a look's material patches keep their grain. */
export function keepsGrain(look: Look): boolean {
  return look.finish === "wood";
}

/**
 * Cuts a face's square from a material (RGB) at the place its seed picks, and cleans it. This is
 * most of the cost of a face and depends on nothing in a look but its material, seed and
 * `keepsGrain`, so a caller redrawing a face with other values can keep the patch.
 */
export function materialPatch(material: Bitmap, seed: number, keepGrain: boolean): MaterialPatch {
  const rng = new Random(seed);
  const x = rng.below(material.width - MATERIAL_CROP);
  const y = rng.below(material.height - MATERIAL_CROP);
  const square = resize(crop(material, x, y, MATERIAL_CROP, MATERIAL_CROP), SIZE, SIZE, "lanczos");
  return { pixels: despeckle(square, keepGrain), source: { width: material.width, height: material.height } };
}

function bodySurface(look: Look, body: Lab, seed: number, patch: MaterialPatch): Colours {
  const rng = new Random(seed);
  // The draws that placed the patch, so what follows continues the same stream.
  rng.below(patch.source.width - MATERIAL_CROP);
  rng.below(patch.source.height - MATERIAL_CROP);
  const detail = toLab(patch.pixels.data);
  for (let k = 0; k < 3; k++) {
    let mean = 0;
    for (let i = k; i < detail.length; i += 3) mean += detail[i] / PIXELS;
    for (let i = k; i < detail.length; i += 3) detail[i] -= mean;
  }
  if (look.finish === "copper") return tarnishedCopper(rng, body, detail);
  const lab = new Float64Array(PIXELS * 3);
  for (let p = 0, i = 0; p < PIXELS; p++, i += 3) {
    const row = Math.trunc(p / SIZE);
    const column = p % SIZE;
    let lightness = body[0] + TEXTURE_CLIP * Math.tanh((detail[i] * look.contrast) / TEXTURE_CLIP);
    let a = body[1];
    let b = body[2];
    if (look.finish === "pearl") {
      const across = (column + row) / (2 * SIZE);
      a = NACRE[0][0] * (1 - across) + NACRE[1][0] * across;
      b = NACRE[0][1] * (1 - across) + NACRE[1][1] * across;
      lightness += 0.08 * glowAt(row, column, 0.3, 0.3);
    }
    if (look.finish === "metal") lightness *= metalSheen(row, column);
    lab[i] = clip(lightness, 0, 1);
    lab[i + 1] = a + detail[i + 1] * look.chroma;
    lab[i + 2] = b + detail[i + 2] * look.chroma;
  }
  return toRgb(lab);
}

function tarnishedCopper(rng: Random, body: Lab, detail: Float64Array): Colours {
  const [tarnish, patches, specks, spatter, crust, hue] = [10, 12, 48, 80, 24, 14].map((grid) => noise(rng, grid));
  const lab = new Float64Array(PIXELS * 3);
  for (let p = 0, i = 0; p < PIXELS; p++, i += 3) {
    const row = Math.trunc(p / SIZE);
    const column = p % SIZE;
    const dull = Math.max(0, tarnish[p]);
    let copper = body[0] + 0.035 * Math.tanh((detail[i] * 1.2) / 0.035) - 0.035 * dull - 0.03 * Math.max(0, -specks[p] - 1.6);
    copper = copper * (1 + (metalSheen(row, column) - 1) * 0.85) + 0.06 * glowAt(row, column, 0.3, 0.28);
    const rim = Math.min(Math.min(column, row), SIZE - 1 - Math.max(column, row)) / SIZE;
    const growth = patches[p] * 0.9 + spatter[p] * 0.2 + specks[p] * 0.25 + Math.max(0, 1 - rim * 8) * 1.3;
    const cover = clip((growth - 0.5) * 0.65, 0, 1) * (0.8 + 0.2 * clip(crust[p], -1, 1));
    const patina = [PATINA[0] + 0.07 * crust[p] - 0.04 * dull, PATINA[1] * (0.75 + 0.35 * clip(hue[p], -1, 1)), PATINA[2] + 0.02 * hue[p]];
    lab[i] = clip(copper * (1 - cover) + patina[0] * cover, 0, 1);
    lab[i + 1] = body[1] * (1 - cover) + patina[1] * cover;
    lab[i + 2] = body[2] * (1 - cover) + patina[2] * cover;
  }
  return toRgb(lab);
}

// The grey level three quarters of a texture is darker than: its clean surface.
function cleanLevel(lightness: Bitmap): number {
  return lightness.data.slice().sort()[(PIXELS * 3) >> 2];
}

const dirtOf = new WeakMap<Bitmap, Bitmap>();

// The marks on a side of the game's texture that aren't its pips, which depend on no look.
function dirt(albedo: Bitmap): Bitmap {
  const known = dirtOf.get(albedo);
  if (known) return known;
  const shade = grey(albedo);
  const clean = cleanLevel(shade);
  const blotches = map(blur(shade, 4), (v) => (v < clean * 0.8 ? 255 : 0));
  const thin = dilate(
    map(shade, (v) => (v < clean * 0.6 ? 255 : 0)),
    3,
  );
  const lines = map(blur(thin, 6), (v) => (v > 40 ? 255 : 0));
  const pips = blur(dilate(lighter(blotches, lines), 13), 3);
  const marks = map(shade, (v) => clip((clean - v - 8) * 4, 0, 255));
  const out = zip(marks, pips, (m, p) => Math.trunc((m * (255 - p)) / 255));
  dirtOf.set(albedo, out);
  return out;
}

function grime(look: Look, value: number, sides: readonly Bitmap[]): Plane {
  let marks = dirt(sides[value % DEVIL]);
  if (look.grimeEverywhere) marks = lighter(marks, turn(dirt(sides[0]), value));
  return unit(marks).map((v) => v * look.grime);
}

function inkedMarks(albedo: Bitmap): Plane {
  const shade = grey(albedo);
  const clean = cleanLevel(shade);
  return unit(
    blur(
      map(shade, (v) => clip((clean - v - 30) * 4, 0, 255)),
      0.7,
    ),
  );
}

function pipMask(value: number, look: Look, size: number, seed: number | null, rings: Rings | null): Bitmap {
  const rng = seed === null ? null : new Random(seed);
  const big = bitmap(SIZE * SUPERSAMPLE, SIZE * SUPERSAMPLE);
  const points = new Float64Array(PIP_SIDES * 2);
  const outline = new Float64Array(PIP_SIDES);
  for (const [gx, gy] of PIP_GRID[value]) {
    let cx = SIZE / 2 + gx * PIP_PITCH;
    let cy = SIZE / 2 + gy * PIP_PITCH;
    let radius = PIP_RADIUS * size;
    outline.fill(1);
    if (rng) {
      radius *= 1 + rng.uniform(-PIP_JITTER, PIP_JITTER) * look.handmade;
      cx += rng.uniform(-0.7, 0.7) * look.handmade;
      cy += rng.uniform(-0.7, 0.7) * look.handmade;
      for (const k of [2, 3, 5]) {
        const amount = rng.uniform(0, rings ? 0.02 : 0.035) * look.handmade;
        const phase = rng.uniform(0, 2 * Math.PI);
        for (let i = 0; i < PIP_SIDES; i++) outline[i] += amount * Math.sin((k * i * 2 * Math.PI) / PIP_SIDES + phase);
      }
    }
    const discs: [number, number][] = rings
      ? [
          [1, rings.cut],
          [rings.inner, 0],
          [rings.dot, rings.dotCut],
        ]
      : [[1, 1]];
    if (rings?.point) discs.push([rings.point, rings.cut * 0.25]);
    for (const [share, depth] of discs) {
      for (let i = 0; i < PIP_SIDES; i++) {
        const t = (i * 2 * Math.PI) / PIP_SIDES;
        const r = radius * share * outline[i];
        points[2 * i] = (cx + r * Math.cos(t)) * SUPERSAMPLE;
        points[2 * i + 1] = (cy + r * Math.sin(t)) * SUPERSAMPLE;
      }
      fillPolygon(big, points, Math.round(255 * depth));
    }
  }
  return resize(big, SIZE, SIZE, "box");
}

// The pixels a mask touches, in OKLab, and which pixels they are.
function touched(rgb: Colours, mask: Plane): { pixels: number[]; lab: Float64Array } {
  const pixels: number[] = [];
  for (let p = 0; p < PIXELS; p++) if (mask[p] > 0) pixels.push(p);
  const picked = new Float64Array(pixels.length * 3);
  pixels.forEach((p, j) => {
    for (let k = 0; k < 3; k++) picked[j * 3 + k] = rgb[p * 3 + k];
  });
  return { pixels, lab: toLab(picked) };
}

function roughen(rgb: Colours, mask: Plane, seed: number, amount: number, speck = 0): Colours {
  const rng = new Random(seed);
  const grain = noise(rng, 24);
  const specks = speck ? noise(rng, 64) : null;
  const { pixels, lab } = touched(rgb, mask);
  pixels.forEach((p, j) => {
    lab[j * 3] = clip(lab[j * 3] + grain[p] * amount + (specks && specks[p] > 2.1 ? speck : 0), 0, 1);
  });
  const rough = toRgb(lab);
  const out = rgb.slice();
  pixels.forEach((p, j) => {
    for (let k = 0; k < 3; k++) out[p * 3 + k] = rough[j * 3 + k];
  });
  return out;
}

// Shades a mask's shape as a hollow lit from the top left, `floor` being the lightness of its bottom.
function bowl(rgb: Colours, mask: Bitmap, floor: number, seed: number, soft = 5): Colours {
  const rng = new Random(seed);
  const lean = noise(rng, 4);
  const grit = noise(rng, 40);
  const rim = unit(blur(mask, 0.8));
  const depth = unit(blur(mask, soft));
  for (let p = 0; p < PIXELS; p++) depth[p] = Math.max(0, depth[p] - 0.5) * 2 * (1 + 0.25 * lean[p]);
  const out = new Float64Array(rgb.length);
  for (let p = 0; p < PIXELS; p++) {
    const row = Math.trunc(p / SIZE);
    const column = p % SIZE;
    const gx = (depth[column < SIZE - 1 ? p + 1 : p] - depth[column > 0 ? p - 1 : p]) * 1.75;
    const gy = (depth[row < SIZE - 1 ? p + SIZE : p] - depth[row > 0 ? p - SIZE : p]) * 1.75;
    const shade = Math.max(0, (gx * LIGHT[0] + gy * LIGHT[1] + LIGHT[2]) / Math.sqrt(gx * gx + gy * gy + 1) / LIGHT[2]);
    const factor = shade * (1 - (1 - floor) * Math.sqrt(clip(depth[p], 0, 1)));
    const edge = clip(rim[p] + 0.35 * grit[p] * rim[p] * (1 - rim[p]) * 4, 0, 1);
    const gain = 1 + (factor - 1) * (edge < 0.01 ? 0 : edge);
    for (let k = 0; k < 3; k++) out[p * 3 + k] = Math.min(255, rgb[p * 3 + k] * gain);
  }
  return out;
}

// Stamps a mask's shape into the surface: lit along its lower right edges, shadowed along its upper left.
function relief(rgb: Colours, mask: Bitmap, depth = 2, strength = 0.65): Colours {
  const big = resize(mask, SIZE * SUPERSAMPLE, SIZE * SUPERSAMPLE, "bicubic");
  const step = depth * SUPERSAMPLE;
  const [shadow, lit] = [1, -1].map((k) => unit(resize(subtract(big, offset(big, k * step, k * step)), SIZE, SIZE, "box")));
  const out = new Float64Array(rgb.length);
  for (let p = 0; p < PIXELS; p++) {
    for (let i = p * 3; i < p * 3 + 3; i++) {
      const raised = rgb[i] * (1 - lit[p]) + Math.min(255, rgb[i] * (1 + strength)) * lit[p];
      out[i] = raised * (1 - shadow[p]) + raised * (1 - strength) * shadow[p];
    }
  }
  return out;
}

function wearPaint(rgb: Colours, look: Look, seed: number): Colours {
  if (!look.paintWear) return rgb;
  const rng = new Random(seed);
  const [rough, grit, blob, fleck] = [12, 40, 8, 28].map((grid) => noise(rng, grid));
  const bare = new Float64Array(PIXELS);
  for (let p = 0; p < PIXELS; p++) {
    const t = inside(((p % SIZE) + 0.5) / 2, (Math.trunc(p / SIZE) + 0.5) / 2, look.corner);
    const reach = look.paintWear * Math.max(0.3, 1 + 0.5 * rough[p]);
    const edge = clip(1.6 * (1 - Math.max(0, t) / reach) + 0.4 * grit[p], 0, 1);
    const splotch = clip((blob[p] + 0.6 * fleck[p] - 2.1) * 1.4, 0, 1);
    bare[p] = 255 * 0.85 * Math.max(edge, splotch);
  }
  return blend(rgb, rgbOf(BARE_WOOD), unit(blur(fromFloats(bare, SIZE, SIZE), 0.6)));
}

// Sets Jimbo's picture, from a side of the game's texture, into the face. The picture's blue ground
// is flattened and shifted until, once worn, it averages the same as the body around it.
function picture(surface: Colours, look: Look, seed: number, art: Bitmap): Colours {
  const side = Math.round((EDGE[3] - EDGE[1]) * 2 - 12);
  const left = (SIZE - side) >> 1;
  const count = side * side;
  const lab = toLab(resize(turn(art, 3), side, side, "lanczos").data);
  const chroma = (p: number) => Math.hypot(lab[p * 3 + 1], lab[p * 3 + 2]);
  const mean = (use: (p: number) => boolean): [number, number, number] => {
    const sum = [0, 0, 0];
    let n = 0;
    for (let p = 0; p < count; p++) {
      if (!use(p)) continue;
      for (let k = 0; k < 3; k++) sum[k] += lab[p * 3 + k];
      n++;
    }
    return [sum[0] / n, sum[1] / n, sum[2] / n];
  };
  const blue = mean((p) => {
    const row = Math.trunc(p / side);
    const column = p % side;
    return lab[p * 3 + 2] < -0.04 && Math.min(Math.min(column, row), side - 1 - Math.max(column, row)) < side * 0.12;
  });
  const nearBlue = (p: number) => Math.hypot(lab[p * 3] - blue[0], lab[p * 3 + 1] - blue[1], lab[p * 3 + 2] - blue[2]) < 0.08;
  const greyish = (p: number) => chroma(p) < 0.04 && lab[p * 3] < 0.72;
  const ground = Array.from({ length: count }, (_, p) => lab[p * 3] > 0.4 && (nearBlue(p) || greyish(p)));
  const weight = unit(blur(fromFloats(ground.map(Number), side, side, 1, 255), 5));
  const centre = mean((p) => ground[p]);
  const slow = new Float64Array(count * 3);
  for (let k = 0; k < 3; k++) {
    let low = Infinity;
    let high = -Infinity;
    for (let p = 0; p < count; p++) {
      low = Math.min(low, lab[p * 3 + k]);
      high = Math.max(high, lab[p * 3 + k]);
    }
    const span = high - low + 1e-6;
    const scaled = Float64Array.from({ length: count }, (_, p) => (ground[p] ? ((lab[p * 3 + k] - low) / span) * 255 : 0));
    const blurred = unit(blur(fromFloats(scaled, side, side), 5));
    for (let p = 0; p < count; p++) slow[p * 3 + k] = weight[p] > 0 ? low + (blurred[p] / Math.max(weight[p], 1e-6)) * span : centre[k];
  }
  for (let p = 0; p < count; p++) {
    if (ground[p]) for (let k = 0; k < 3; k++) lab[p * 3 + k] = centre[k] + (lab[p * 3 + k] - slow[p * 3 + k]) * 0.5;
  }
  for (let p = 0; p < count; p++) {
    if (chroma(p) < 0.04 && lab[p * 3] > 0.4 && lab[p * 3] < 0.72) {
      lab[p * 3] += (BARE_WOOD[0] - 0.56) * 0.6;
      lab[p * 3 + 1] = BARE_WOOD[1];
      lab[p * 3 + 2] = BARE_WOOD[2];
    }
  }
  const seen = toLab(toRgb(lab));
  const tinted = Array.from({ length: count }, (_, p) => seen[p * 3] > 0.4 && (nearBlue(p) || greyish(p)));

  const frame = bitmap(side, side);
  const radius = 12;
  for (let y = 2; y <= side - 3; y++) {
    for (let x = 2; x <= side - 3; x++) {
      const dx = Math.max(2 + radius - x, x - (side - 3 - radius), 0);
      const dy = Math.max(2 + radius - y, y - (side - 3 - radius), 0);
      if (dx * dx + dy * dy <= (radius + 0.5) ** 2) frame.data[y * side + x] = 255;
    }
  }
  const framed = unit(blur(frame, 3));
  const start = left / 2;
  const end = (left + side) / 2;
  const ring: number[] = [];
  for (let y = Math.ceil(start) + 2; y < Math.trunc(end) - 2; y++) {
    for (let x = Math.ceil(start) + 1; x < Math.trunc(end) - 1; x++) {
      if (Math.min(Math.min(x - start, y - start), end - Math.max(x, y)) < (side / 2) * 0.2) ring.push(y * 64 + x);
    }
  }

  // The blue a viewer sees around the picture, at the size and brightness the face is shown.
  const background = (rgb: Colours): [number, number, number] => {
    const small = resize(fromFloats(wearPaint(rgb, look, seed), SIZE, SIZE, 3), 64, 64, "box").data;
    const sum = [0, 0, 0];
    let n = 0;
    for (const p of ring) {
      const [l, a, b] = toLab([0, 1, 2].map((k) => Math.min(255, Math.round(small[p * 3 + k] * BRIGHTNESS))));
      if (l > 0.4 && (b < -0.04 || (Math.hypot(a, b) < 0.04 && l < 0.72))) {
        sum[0] += l;
        sum[1] += a;
        sum[2] += b;
        n++;
      }
    }
    return [sum[0] / n, sum[1] / n, sum[2] / n];
  };

  const wanted = background(surface);
  const shift = [0, 0, 0];
  let out = surface;
  for (let round = 0; round < 5; round++) {
    const moved = new Float64Array(lab.length);
    for (let p = 0; p < count; p++) {
      moved[p * 3] = clip(lab[p * 3] + shift[0], 0, 1);
      moved[p * 3 + 1] = lab[p * 3 + 1] + (tinted[p] ? shift[1] : 0);
      moved[p * 3 + 2] = lab[p * 3 + 2] + (tinted[p] ? shift[2] : 0);
    }
    const rgb = toRgb(moved);
    out = surface.slice();
    for (let p = 0; p < count; p++) {
      const to = ((left + Math.trunc(p / side)) * SIZE + left + (p % side)) * 3;
      for (let k = 0; k < 3; k++) out[to + k] = out[to + k] * (1 - framed[p]) + rgb[p * 3 + k] * framed[p];
    }
    const got = background(out);
    for (let k = 0; k < 3; k++) shift[k] += wanted[k] - got[k];
  }
  return out;
}

function paintPips(rgb: Colours, layer: Bitmap, look: Look, body: Lab, pip: Lab, seed: number): Colours {
  let colour: Lab;
  if (look.paint) colour = look.paint;
  else if (pip[0] < body[0]) colour = [0.18, pip[1] * 0.25, pip[2] * 0.25];
  else colour = [Math.min(Math.max(pip[0], body[0] + 0.15), body[0] + 0.25), pip[1], pip[2]];
  const flat = rgbOf(colour);
  let coat: Colours = new Float64Array(rgb.length).map((_, i) => flat[i % 3]);
  let paint = layer;
  if (!look.flatPaint) {
    paint = blur(erode(layer, 5), 0.7);
    rgb = bowl(rgb, layer, 0.85, seed);
    const cast = blur(subtract(paint, offset(paint, 3, 3)), 1.2);
    coat = blend(
      coat,
      coat.map((v) => v * 0.72),
      unit(cast),
    );
  }
  const cover = unit(paint);
  const thin = cover.map((c) => c * (1 - 0.05 * c));
  return roughen(blend(rgb, coat, thin), cover, seed, 0.02, (body[0] - colour[0]) * 0.6);
}

function engravePips(rgb: Colours, layer: Bitmap, look: Look, body: Lab, pip: Lab, value: number, seed: number): Colours {
  const cover = unit(layer);
  if (look.rings) {
    const muted: Lab = [body[0] * 0.55, body[1] * 0.6 + pip[1] * 0.4, body[2] * 0.6 + pip[2] * 0.4];
    return relief(roughen(blend(rgb, rgbOf(muted), cover), cover, seed, 0.035, 0.18), layer);
  }
  const stamped = look.finish === "metal" || value === DEVIL;
  if (stamped) {
    const { pixels, lab } = touched(rgb, cover);
    for (let i = 0; i < lab.length; i += 3) lab[i] *= look.engrave;
    const dark = toRgb(lab);
    rgb = rgb.slice();
    pixels.forEach((p, j) => {
      for (let k = 0; k < 3; k++) rgb[p * 3 + k] = rgb[p * 3 + k] * (1 - cover[p]) + dark[j * 3 + k] * cover[p];
    });
  }
  rgb = roughen(rgb, cover, seed, 0.025);
  if (stamped) return relief(rgb, layer);
  return bowl(rgb, layer, look.engrave, seed, (1 + 4 * look.dish) * Math.min(1, look.pipSize / 1.65));
}

function surface(look: Look, value: number, body: Lab, sources: FaceSources): Colours {
  const { pip } = sources.palette;
  const seed = faceSeed(look, value);
  const ink: Lab = pip[0] < body[0] - 0.4 ? pip : [Math.max(0.06, body[0] - 0.45), body[1] * 0.5, body[2] * 0.5];
  let rgb = bodySurface(look, body, seed, sources.patch);
  if (look.art?.value === value) {
    if (look.art.kind === "picture") return wearPaint(picture(rgb, look, seed, sources.sides[0]), look, seed);
    return blend(rgb, rgbOf(ink), inkedMarks(sources.sides[value]));
  }
  if (look.grime) rgb = blend(rgb, rgbOf(ink), grime(look, value, sources.sides));
  let layer: Bitmap;
  if (value === DEVIL) {
    layer = sources.devil;
  } else {
    layer = pipMask(value, look, look.pipSize, seed, look.rings);
    // Around each pip the surface evens out towards the half of its colours the pip stands out against.
    const small = resize(fromFloats(rgb, SIZE, SIZE, 3), 32, 32, "box").data;
    const order = Array.from({ length: 32 * 32 }, (_, p) => p).sort(
      (p, q) => small[p * 3] + small[p * 3 + 1] + small[p * 3 + 2] - (small[q * 3] + small[q * 3 + 1] + small[q * 3 + 2]),
    );
    const half = isPainted(look) && pip[0] > body[0] ? order.slice(0, order.length >> 1) : order.slice(order.length >> 1);
    const even = [0, 1, 2].map((k) => half.reduce((sum, p) => sum + small[p * 3 + k], 0) / half.length) as [number, number, number];
    const around = unit(blur(pipMask(value, look, look.pipSize * 1.2, null, null), 1.5));
    rgb = blend(rgb, even, around, 0.75);
  }
  rgb = isPainted(look) ? paintPips(rgb, layer, look, body, pip, seed) : engravePips(rgb, layer, look, body, pip, value, seed);
  return wearPaint(rgb, look, seed);
}

/** Draws one face of a die: `value` 0 to 5 for one pip to six, or DEVIL. */
export function renderFace(look: Look, value: number, sources: FaceSources): Face {
  const { light } = sources.palette;
  const body: Lab = look.body ?? [clip(light[0], 0.52, 0.86), light[1], light[2]];
  const rng = new Random(faceSeed(look, value));
  const [broad, fine, chips] = [8, 16, 12].map((grid) => noise(rng, grid));
  const edgeNoise = broad.map((v, p) => 0.55 * v + 0.2 * fine[p] - Math.max(0, chips[p] - 1.4));
  return { surface: surface(look, value, body, sources), edgeNoise, look };
}
