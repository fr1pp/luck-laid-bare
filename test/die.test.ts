import { expect, test } from "bun:test";
import { faceInputs, inputsFor, readDice, readLabelGlyphs } from "../src/assets.ts";
import { renderDie } from "../src/build.ts";
import { drawFace } from "../src/die/face.ts";
import { LOOKS } from "../src/die/looks.ts";
import { capsule, filled, outline, stroke } from "../src/die/shape.ts";
import { geometry, odds, PRESETS } from "../src/die/strip.ts";

test("every die in the game has a look and something to draw each of its faces from", async () => {
  for (const die of await readDice()) {
    expect(LOOKS[die.icon], die.name).toBeDefined();
    expect(await inputsFor(die)).toHaveLength(6);
  }
});

test("a face is solid in the middle and clear at its corners", async () => {
  const face = drawFace(LOOKS.die_a, 0, 1, await faceInputs("die_a", 0), 64);
  expect(face[(32 * 64 + 32) * 4 + 3]).toBe(255);
  expect(face[3]).toBe(0);
});

test("a face drawn twice is the same, and a different seed changes it", async () => {
  const inputs = await faceInputs("die_g", 3);
  const once = drawFace(LOOKS.die_g, 3, 5, inputs, 48);
  expect(drawFace(LOOKS.die_g, 3, 5, inputs, 48)).toEqual(once);
  expect(drawFace(LOOKS.die_g, 3, 6, inputs, 48)).not.toEqual(once);
});

test("every preset draws a strip of the size the game is told to expect", async () => {
  const dice = await readDice();
  const glyphs = await readLabelGlyphs();
  for (const [name, preset] of Object.entries(PRESETS)) {
    const strip = await renderDie(dice[0], preset, glyphs);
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

test("shapes measure how far inside them a point lies", () => {
  const bar = capsule(0, 0, 10, 4);
  expect(bar(5, 2)).toBeCloseTo(2);
  expect(bar(5, 0)).toBeCloseTo(0);
  expect(bar(-1, 2)).toBeCloseTo(-1);
  const square = filled(outline("M0 0 h10 v10 h-10 z", 1));
  expect(square(5, 5)).toBeCloseTo(5);
  expect(square(12, 5)).toBeCloseTo(-2);
  const line = stroke(0, 0, 10, 0, 2, 0, 0);
  expect(line(5, 0)).toBeCloseTo(1);
  expect(line(5, 3)).toBeCloseTo(-2);
});

test("a hole in an outline that winds the other way is outside it", () => {
  const ring = filled(outline("M0 0 h10 v10 h-10 z M3 3 v4 h4 v-4 z", 1));
  expect(ring(5, 5)).toBeLessThan(0);
  expect(ring(1.5, 5)).toBeGreaterThan(0);
});
