import { expect, test } from "bun:test";
import { mix, toLab, toRgb } from "../src/core/colour.ts";

test("white, black and red land where OKLab puts them", () => {
  const [white, black, red] = [toLab([255, 255, 255]), toLab([0, 0, 0]), toLab([255, 0, 0])];
  expect(white[0]).toBeCloseTo(1, 6);
  expect(Math.hypot(white[1], white[2])).toBeLessThan(1e-6);
  expect([...black]).toEqual([0, 0, 0]);
  expect(red[0]).toBeCloseTo(0.628, 3);
  expect(red[1]).toBeCloseTo(0.2249, 3);
  expect(red[2]).toBeCloseTo(0.1258, 3);
});

test("colours survive the trip to OKLab and back", () => {
  const colours = [12, 16, 24, 0x66, 0xbf, 0xff, 253, 234, 136, 1, 254, 77];
  toRgb(toLab(colours)).forEach((v, i) => expect(v).toBeCloseTo(colours[i], 2));
});

test("colours outside sRGB are clipped", () => {
  expect([...toRgb([1.5, 0, 0])]).toEqual([255, 255, 255]);
  expect([...toRgb([-0.2, 0, 0])]).toEqual([0, 0, 0]);
});

test("mixes through OKLab", () => {
  expect(mix([255, 255, 255], [0x66, 0xbf, 0xff], 0).map(Math.round)).toEqual([255, 255, 255]);
  expect(mix([255, 255, 255], [0x66, 0xbf, 0xff], 1).map(Math.round)).toEqual([0x66, 0xbf, 0xff]);
  const half = mix([255, 255, 255], [0, 0, 0], 0.5);
  expect(half[0]).toBeCloseTo(half[1], 4);
  expect(half[0]).toBeCloseTo(99.0, 0);
});
