import { expect, test } from "bun:test";
import { LABEL_FONT, loadInputs, readDice, readFont } from "../src/assets.ts";
import { renderDie } from "../src/dice.ts";
import { toLab } from "../src/render/colour.ts";
import { drawFace } from "../src/render/face.ts";
import { CARVING_REACH, faceInputs } from "../src/render/inputs.ts";
import { LOOKS } from "../src/render/looks.ts";
import { faceSeed, geometry, odds, PRESETS } from "../src/render/strip.ts";
import { setText } from "../src/render/text.ts";
import { capsule, filled, outline, stroke } from "../src/render/shape.ts";

const square = (side: number, channels: number, fill: number[]) => ({
  width: side,
  height: side,
  channels,
  data: Uint8Array.from({ length: side * side * channels }, (_, i) => fill[i % channels]),
});

test("every die in the game has a look and something to draw each of its faces from", async () => {
  for (const die of await readDice()) {
    expect(LOOKS[die.icon], die.name).toBeDefined();
    for (const value of die.values) expect((await loadInputs(die.icon, value)).grain.size, die.name).toBeGreaterThan(0);
  }
});

test("a face is solid in the middle and clear at its corners", () => {
  const face = drawFace(LOOKS.die_a, 0, 1, faceInputs(LOOKS.die_a, 0, square(8, 3, [120, 120, 120])), 64);
  expect(face[(32 * 64 + 32) * 4 + 3]).toBe(255);
  expect(face[3]).toBe(0);
});

test("a quick face has the same outline and nearly the same light in its cuts", () => {
  const inputs = faceInputs(LOOKS.die_g, 3, square(8, 3, [90, 60, 40]));
  const full = drawFace(LOOKS.die_g, 3, 5, inputs, 48);
  const quick = drawFace(LOOKS.die_g, 3, 5, inputs, 48, { quick: true });
  expect(quick).not.toEqual(full);
  let furthest = 0;
  for (let i = 0; i < full.length; i++) {
    if (i % 4 === 3) expect(quick[i]).toBe(full[i]);
    else furthest = Math.max(furthest, Math.abs(quick[i] - full[i]));
  }
  expect(furthest).toBeLessThan(60);
});

test("a face drawn twice is the same, and a different seed changes it", () => {
  const inputs = faceInputs(LOOKS.die_g, 3, square(8, 3, [90, 60, 40]));
  const once = drawFace(LOOKS.die_g, 3, 5, inputs, 48);
  expect(drawFace(LOOKS.die_g, 3, 5, inputs, 48)).toEqual(once);
  expect(drawFace(LOOKS.die_g, 3, 6, inputs, 48)).not.toEqual(once);
});

test("a die's face has one seed, whichever die of that icon and wherever it is drawn", () => {
  expect(faceSeed("die_a", 2)).toBe(faceSeed("die_a", 2));
  expect(faceSeed("die_a", 2)).not.toBe(faceSeed("die_a", 3));
  expect(faceSeed("die_a", 2)).not.toBe(faceSeed("die_b", 2));
});

test("a face that shows artwork can't be prepared without its image", () => {
  const swatch = square(8, 3, [200, 200, 200]);
  expect(() => faceInputs(LOOKS.dieSkull, 1, swatch)).toThrow("skull");
  expect(faceInputs(LOOKS.dieSkull, 0, swatch).art).toBeUndefined();
});

test("a carving's image is read as distances, and a picture takes the die's colour for its ground", () => {
  const swatch = square(8, 3, [200, 200, 200]);
  const carved = faceInputs(LOOKS.die_q_devil, 6, swatch, square(4, 1, [255])).art;
  expect(carved?.data[0]).toBeCloseTo(CARVING_REACH);
  expect(faceInputs(LOOKS.die_q_devil, 6, swatch, square(4, 1, [128])).art?.data[0]).toBeCloseTo(0);
  // A picture of nothing but ground comes out the die's own colour, whatever colour it was.
  const flat = faceInputs(LOOKS.die_balatro, 6, swatch, square(10, 3, [10, 200, 10])).art;
  expect(flat?.channels).toBe(3);
  const [r, g, b] = flat?.data ?? [];
  toLab(r, g, b).forEach((v, k) => expect(v).toBeCloseTo(LOOKS.die_balatro.surface.colour[k], 2));
});

test("every preset draws a strip of the size the game is told to expect", async () => {
  const dice = await readDice();
  const font = await readFont(LABEL_FONT);
  for (const [name, preset] of Object.entries(PRESETS)) {
    const strip = await renderDie(dice[0], preset, font);
    expect([strip.width, strip.height], name).toEqual([geometry(preset).width, geometry(preset).height]);
  }
});

test("strips keep the sizes the released mod's descriptions were laid out for", () => {
  const size = (name: keyof typeof PRESETS) => [geometry(PRESETS[name]).width, geometry(PRESETS[name]).height];
  expect(size("percentages")).toEqual([485, 86]);
  expect(size("bars")).toEqual([461, 86]);
  expect(size("tallies")).toEqual([461, 93]);
  expect(size("sizes")).toEqual([461, 86]);
  expect(size("sizes_glow")).toEqual([461, 86]);
});

test("odds are each side's share of the weights", () => {
  expect(odds({ name: "", icon: "", values: [0, 1, 2, 3, 4, 5], weights: [1, 1, 2, 0, 0, 0] })).toEqual([25, 25, 50, 0, 0, 0]);
});

test("text is set from a font's outlines, each character after the last", () => {
  const font = {
    name: "Test",
    style: "normal",
    em: 10,
    ascent: 8,
    descent: 2,
    glyphs: { a: { advance: 10, path: "M0 0 h10 v-10 h-10 z" }, " ": { advance: 5, path: "" } },
  };
  const text = setText(font, "a a", 20, 100, 50);
  expect(text.width).toBe(50);
  expect(text.pieces).toHaveLength(2);
  expect(text.box).toEqual([100, 30, 150, 50]);
  expect(text.pieces[0].shape(110, 40)).toBeCloseTo(10);
  expect(text.pieces[1].shape(110, 40)).toBeLessThan(0);
  expect(() => setText(font, "b", 20)).toThrow("no glyph");
});

test("shapes measure how far inside them a point lies", () => {
  const bar = capsule(0, 0, 10, 4);
  expect(bar(5, 2)).toBeCloseTo(2);
  expect(bar(5, 0)).toBeCloseTo(0);
  expect(bar(-1, 2)).toBeCloseTo(-1);
  const box = filled(outline("M0 0 h10 v10 h-10 z", 1));
  expect(box(5, 5)).toBeCloseTo(5);
  expect(box(12, 5)).toBeCloseTo(-2);
  const line = stroke(0, 0, 10, 0, 2, 0, 0);
  expect(line(5, 0)).toBeCloseTo(1);
  expect(line(5, 3)).toBeCloseTo(-2);
});

test("a hole in an outline that winds the other way is outside it", () => {
  const ring = filled(outline("M0 0 h10 v10 h-10 z M3 3 v4 h4 v-4 z", 1));
  expect(ring(5, 5)).toBeLessThan(0);
  expect(ring(1.5, 5)).toBeGreaterThan(0);
});
