import { expect, test } from "bun:test";
import { Random, seedOf } from "../src/core/random.ts";

// Draws CPython's random module gives for the same seeds.
test("draws the Mersenne Twister's sequence", () => {
  const rng = new Random(1690830);
  expect([rng.below(704), rng.below(192), rng.below(256)]).toEqual([38, 191, 150]);
  expect(rng.uniform(-0.03, 0.03)).toBe(0.019511591582899286);
  expect(rng.random()).toBe(0.15418443795201542);
  expect(rng.below(1)).toBe(0);
  expect(rng.below(2 ** 31)).toBe(746110527);
});

test("seeds from zero and from seeds past 31 bits", () => {
  expect(new Random(0).below(704)).toBe(394);
  expect(new Random(4000000000).below(704)).toBe(419);
});

test("the same seed gives the same draws", () => {
  const a = new Random(seedOf("dieLucky:3"));
  const b = new Random(seedOf("dieLucky:3"));
  expect(Array.from({ length: 5 }, () => a.random())).toEqual(Array.from({ length: 5 }, () => b.random()));
  expect(seedOf("dieLucky:3")).not.toBe(seedOf("dieLucky:4"));
  expect(seedOf("")).toBe(0x811c9dc5);
});
