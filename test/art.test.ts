import { expect, test } from "bun:test";
import { ART, carving, inked, marks, picture, symbol } from "../src/art.ts";
import { bitmap } from "../src/image.ts";
import { CARVING_REACH } from "../src/render/inputs.ts";

test("clear pixels of a texture's side are not ink, and dark ones are", () => {
  const side = bitmap(8, 8, 4);
  for (let i = 0; i < 64; i++) side.data.set(i % 8 < 2 ? [0, 0, 0, 0] : i === 36 ? [20, 20, 20, 255] : [200, 200, 200, 255], i * 4);
  const mask = inked(side);
  expect([mask.width, mask.height, mask.channels]).toEqual([8, 8, 1]);
  expect(mask.data[0]).toBe(0);
  expect(mask.data[8]).toBe(0);
  expect(mask.data[36]).toBe(255);
  expect(mask.data[37]).toBe(0);
});

test("a carving stores how far inside a symbol's dark lines each point lies", () => {
  // A light symbol with a dark bar ten pixels wide down its middle.
  const sheet = bitmap(64, 64, 4);
  for (let i = 0; i < 64 * 64; i++) sheet.data.set(Math.abs((i % 64) - 31.5) < 5 ? [20, 20, 20, 255] : [220, 200, 120, 255], i * 4);
  const field = carving(symbol(sheet));
  expect([field.width, field.height, field.channels]).toEqual([ART, ART, 1]);
  const inside = ((field.data[64 * ART + 64] - 128) * CARVING_REACH) / 127;
  const outside = ((field.data[64 * ART + 100] - 128) * CARVING_REACH) / 127;
  expect(inside).toBeGreaterThan(3.5);
  expect(inside).toBeLessThan(5.5);
  expect(outside).toBe(-CARVING_REACH);
  // The symbol's own frame, round its edge, is no part of the carving.
  expect(field.data[64 * ART + 2]).toBeLessThan(128);
});

test("marks worth carving keep what joins a strong mark and drop the specks", () => {
  const ink = bitmap(128, 128);
  const fill = (left: number, top: number, side: number, value: number) => {
    for (let y = top; y < top + side; y++) ink.data.fill(value, y * 128 + left, y * 128 + left + side);
  };
  fill(20, 20, 20, 255);
  fill(40, 26, 8, 60);
  fill(90, 90, 20, 60);
  fill(100, 20, 2, 255);
  const kept = marks(ink);
  expect(kept.data[30 * 128 + 30]).toBe(255);
  // A faint tail joined to the strong mark stays; a faint mark alone, and a speck however dark, go.
  expect(kept.data[30 * 128 + 43]).toBeGreaterThan(127);
  expect(kept.data[100 * 128 + 100]).toBe(0);
  expect(kept.data[21 * 128 + 101]).toBe(0);
});

test("marks that all but touch are joined by a stroke, and marks further apart are not", () => {
  const ink = bitmap(128, 128);
  for (const left of [20, 45, 80]) for (let y = 50; y < 70; y++) ink.data.fill(255, y * 128 + left, y * 128 + left + 20);
  const kept = marks(ink);
  const column = (x: number) => Math.max(...Array.from({ length: 128 }, (_, y) => kept.data[y * 128 + x]));
  expect(column(42)).toBeGreaterThan(127);
  expect(column(72)).toBe(0);
});

test("a picture's ground loses the wear its texture shows, and the picture keeps its colours", () => {
  const side = bitmap(64, 64, 3);
  for (let i = 0; i < 64 * 64; i++) {
    const x = i % 64;
    const y = Math.floor(i / 64);
    const figure = Math.hypot(x - 32, y - 32) < 12;
    side.data.set(figure ? [200, 40, 30] : x === 8 || x === 50 ? [120, 120, 120] : [70, 130, 200], i * 3);
  }
  const out = picture(side);
  expect([...out.data.subarray((32 * 64 + 32) * 3, (32 * 64 + 32) * 3 + 3)]).toEqual([200, 40, 30]);
  const streak = [...out.data.subarray((20 * 64 + 8) * 3, (20 * 64 + 8) * 3 + 3)];
  const ground = [...out.data.subarray((20 * 64 + 20) * 3, (20 * 64 + 20) * 3 + 3)];
  for (let k = 0; k < 3; k++) expect(Math.abs(streak[k] - ground[k])).toBeLessThan(25);
});
