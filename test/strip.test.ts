import { beforeAll, expect, test } from "bun:test";
import { Art, readDice, readFont, readLabelGlyphs, readPng, readPresets } from "../src/assets.ts";
import { renderDie } from "../src/build.ts";
import { encodePng } from "../src/codecs/png.ts";
import { advance, outlines, polygons } from "../src/core/font.ts";
import type { Bitmap } from "../src/core/raster.ts";
import { coverage, type Die, type Glyphs, imgHeight, layout, odds, type Preset, percentages, preset } from "../src/core/strip.ts";
import { goldenPath, UPDATING } from "./golden.ts";

const art = new Art();
let dice: Die[] = [];
let glyphs: Glyphs = {};
let presets: Record<string, Preset> = {};

beforeAll(async () => {
  [dice, glyphs, presets] = await Promise.all([readDice(), readLabelGlyphs(), readPresets()]);
});

const die = (weights: number[]): Die => ({
  name: "test",
  title: "Test",
  icon: "die_a",
  ui_info: "ui_test",
  values: [0, 1, 2, 3, 4, 5],
  weights,
});

test("odds are shares of the weights, and percentages round halves up", () => {
  expect(odds(die([1, 1, 1, 1, 1, 5]))).toEqual([10, 10, 10, 10, 10, 50]);
  expect(percentages(die([1, 1, 1, 1, 1, 1]))).toEqual(["17", "17", "17", "17", "17", "17"]);
  expect(percentages(die([1, 7, 0, 0, 0, 0]))).toEqual(["13", "88", "0", "0", "0", "0"]);
  expect(percentages(die([1, 0, 0, 0, 0, 199]))).toEqual(["1", "0", "0", "0", "0", "100"]);
});

test("presets read their settings from presets.toml over the defaults", () => {
  expect(Object.keys(presets)).toEqual(["percentages", "bars", "tallies", "sizes", "sizes_glow"]);
  expect(presets.tallies).toMatchObject({
    label: "tally",
    labelColour: "chalk",
    glow: false,
    greyZero: false,
    tallyDown: 2.75,
    tallyNudge: 5,
  });
  expect(presets.sizes).toEqual(preset({ label: "none", glow: false, shrink: 0.33 }));
});

// The size of every preset's textures, and the height the game is told to show them at.
test("every preset lays out as it did", () => {
  const sizes = Object.fromEntries(
    Object.entries(presets).map(([name, p]) => [name, { ...layout(dice, p, glyphs), shown: imgHeight(layout(dice, p, glyphs)) }]),
  );
  expect(sizes).toEqual({
    percentages: { width: 485, height: 86, left: 11, top: 11, pitch: 79, hang: 15, shown: 117 },
    bars: { width: 461, height: 86, left: 11, top: 11, pitch: 75, hang: 15, shown: 123 },
    tallies: { width: 461, height: 93, left: 11, top: 11, pitch: 75, hang: 15, shown: 133 },
    sizes: { width: 461, height: 86, left: 11, top: 11, pitch: 75, hang: 15, shown: 123 },
    sizes_glow: { width: 461, height: 86, left: 11, top: 11, pitch: 75, hang: 15, shown: 123 },
  });
});

test("label glyphs are the digits and the percent sign, with outlines above the baseline", () => {
  expect(Object.keys(glyphs).sort().join("")).toBe("%0123456789");
  for (const glyph of Object.values(glyphs)) {
    expect(glyph.advance).toBeGreaterThan(0.2);
    expect(glyph.advance).toBeLessThan(1);
    const ys = glyph.contours.flatMap((contour) => contour.filter((_, i) => i % 2 === 1));
    expect(Math.min(...ys)).toBeLessThan(-0.4);
    expect(Math.max(...ys)).toBeLessThan(0.3);
  }
  // A nought is a ring: an outline and a hole wound the other way.
  expect(glyphs["0"].contours.length).toBe(2);
});

test("path data becomes closed polygons with curves in eight steps", async () => {
  expect(polygons("M10 20l5 0v5h-5z")).toEqual([[10, 20, 15, 20, 15, 25, 10, 25]]);
  const [curve] = polygons("M0 0q8 0 8 8z", 0.5);
  expect(curve.length).toBe(18);
  expect(curve.slice(-2)).toEqual([4, 4]);
  expect(curve.slice(8, 10)).toEqual([3, 1]);
  expect(() => polygons("M0 0c1 1 2 2 3 3")).toThrow("isn't read");
  const font = await readFont("Kingdom Come Regular");
  expect(advance(font, "A")).toBeGreaterThan(0.3);
  expect(outlines(font, "A").length).toBe(2);
  expect(() => advance(font, "\u{1F3B2}")).toThrow("no glyph");
});

test("coverage is the share of each pixel inside, holes cut out and growth added", () => {
  const square = [2, 2, 6, 2, 6, 6, 2, 6];
  const area = (plane: Float64Array) => plane.reduce((sum, v) => sum + v, 0);
  const filled = coverage([square], 0, 0, 10, 10);
  expect(filled[4 * 10 + 4]).toBe(1);
  expect(filled[0]).toBe(0);
  expect(area(filled)).toBeGreaterThan(16);
  expect(area(filled)).toBeLessThan(17.1);
  const hole = [3, 3, 3, 5, 5, 5, 5, 3];
  expect(area(coverage([square, hole], 0, 0, 10, 10))).toBeLessThan(area(filled) - 3);
  const grown = area(coverage([square], 0, 0, 10, 10, 1));
  expect(grown).toBeGreaterThan(16 + 16 + 2.5);
  expect(grown).toBeLessThan(36);
  expect(area(coverage([square], 1, 2, 20, 20, 0, 2))).toBeGreaterThan(4 * 16);
  expect(area(coverage([square], 100, 0, 10, 10))).toBe(0);
});

// How far two strips are apart: the mean difference of their colour times alpha, and the share of pixels plainly different.
function apart(a: Bitmap, b: Bitmap): { mean: number; plain: number } {
  let sum = 0;
  let plain = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    let most = Math.abs(a.data[i + 3] - b.data[i + 3]);
    for (let k = 0; k < 3; k++) most = Math.max(most, Math.abs(a.data[i + k] * a.data[i + 3] - b.data[i + k] * b.data[i + 3]) / 255);
    sum += most;
    if (most > 24) plain++;
  }
  return { mean: sum / (a.data.length / 4), plain: plain / (a.data.length / 4) };
}

test("the Favourable die's strip looks as it did in every preset", async () => {
  const favourable = dice.find((d) => d.name === "dieFavourable") as Die;
  for (const [name, p] of Object.entries(presets)) {
    const strip = await renderDie(art, favourable, p, layout(dice, p, glyphs), glyphs);
    const path = goldenPath(`${name}.png`);
    if (UPDATING) await Bun.write(path, encodePng(strip));
    const golden = await readPng(path);
    expect([strip.width, strip.height]).toEqual([golden.width, golden.height]);
    const { mean, plain } = apart(strip, golden);
    expect(mean).toBeLessThan(0.05);
    expect(plain).toBe(0);
  }
});

test("glow, greying and shrinking each show where they should", async () => {
  // A die whose first side is likeliest and whose last can't land.
  const loaded = { ...(dice.find((d) => d.icon === "die_a") as Die), weights: [5, 1, 1, 1, 1, 0] };
  const plain = preset({ label: "none", glow: false, greyZero: false });
  const at = layout(dice, plain, glyphs);
  const base = await renderDie(art, loaded, plain, at, glyphs);
  const slot = (image: Bitmap, i: number) => {
    let alpha = 0;
    let colour = 0;
    for (let y = 0; y < image.height; y++) {
      for (let x = at.left + i * at.pitch - 8; x < at.left + i * at.pitch + 72; x++) {
        const p = (y * image.width + x) * 4;
        alpha += image.data[p + 3] / 255;
        colour += ((image.data[p] + image.data[p + 1] + image.data[p + 2]) * image.data[p + 3]) / 255;
      }
    }
    return { alpha, colour };
  };
  const glowing = await renderDie(art, loaded, { ...plain, glow: true }, at, glyphs);
  expect(slot(glowing, 0).alpha).toBeGreaterThan(slot(base, 0).alpha + 300);
  expect(slot(glowing, 3).alpha).toBeCloseTo(slot(base, 3).alpha, 6);
  const greyed = await renderDie(art, loaded, { ...plain, greyZero: true }, at, glyphs);
  expect(slot(greyed, 5).colour).toBeLessThan(slot(base, 5).colour * 0.7);
  expect(slot(greyed, 5).alpha).toBeCloseTo(slot(base, 5).alpha, 6);
  expect(slot(greyed, 0)).toEqual(slot(base, 0));
  const shrunk = await renderDie(art, loaded, { ...plain, shrink: 0.33 }, at, glyphs);
  expect(slot(shrunk, 5).alpha).toBeLessThan(slot(base, 5).alpha * 0.55);
  expect(slot(shrunk, 0).alpha).toBeCloseTo(slot(base, 0).alpha, 6);
});

test("a strip drawn at twice the size is twice as large and shows the same thing", async () => {
  const p = presets.bars;
  const at = layout(dice, p, glyphs);
  const once = await renderDie(art, dice[0], p, at, glyphs);
  const twice = await renderDie(art, dice[0], p, at, glyphs, 2);
  expect([twice.width, twice.height]).toEqual([once.width * 2, once.height * 2]);
  const ink = (image: Bitmap) => image.data.reduce((sum, v, i) => sum + (i % 4 === 3 ? v / 255 : 0), 0);
  expect(ink(twice) / 4).toBeGreaterThan(ink(once) * 0.98);
  expect(ink(twice) / 4).toBeLessThan(ink(once) * 1.02);
});
