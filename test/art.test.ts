import { expect, test } from "bun:test";
import { ART, carving, inked } from "../src/art.ts";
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
  const symbol = bitmap(64, 64, 4);
  for (let i = 0; i < 64 * 64; i++) symbol.data.set(Math.abs((i % 64) - 31.5) < 5 ? [20, 20, 20, 255] : [220, 200, 120, 255], i * 4);
  const field = carving(symbol);
  expect([field.width, field.height, field.channels]).toEqual([ART, ART, 1]);
  const inside = ((field.data[64 * ART + 64] - 128) * CARVING_REACH) / 127;
  const outside = ((field.data[64 * ART + 100] - 128) * CARVING_REACH) / 127;
  expect(inside).toBeGreaterThan(3.5);
  expect(inside).toBeLessThan(5.5);
  expect(outside).toBe(-CARVING_REACH);
  // The symbol's own frame, round its edge, is no part of the carving.
  expect(field.data[64 * ART + 2]).toBeLessThan(128);
});
