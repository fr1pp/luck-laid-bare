import { expect, test } from "bun:test";
import { ART, carving, inked } from "../src/art.ts";
import { bitmap } from "../src/image.ts";
import { SWATCH, swatches } from "../src/swatches.ts";
import { CARVING_REACH } from "../src/render/inputs.ts";

// A flat grey photograph with one dark speck in every 40 pixels each way.
function photo(side: number) {
  const out = bitmap(side, side, 3);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) out.data.fill(x % 40 < 4 && y % 40 < 4 ? 20 : 150, (y * side + x) * 3, (y * side + x) * 3 + 3);
  }
  return out;
}

test("a die gets a swatch for each face, the same each time, with the specks taken out", () => {
  const cut = swatches(photo(600), false, "die_a", 7);
  expect(cut).toHaveLength(7);
  expect([cut[0].width, cut[0].height, cut[0].channels]).toEqual([SWATCH, SWATCH, 3]);
  expect(swatches(photo(600), false, "die_a", 7)[3].data).toEqual(cut[3].data);
  expect(swatches(photo(600), false, "die_b", 1)[0].data).not.toEqual(cut[0].data);
  expect(Math.min(...cut[0].data)).toBeGreaterThan(120);
});

test("a grained material keeps what a speck would lose", () => {
  expect(Math.min(...swatches(photo(600), true, "die_a", 1)[0].data)).toBeLessThan(120);
});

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
