import { expect, test } from "bun:test";
import { Random } from "../src/core/random.ts";
import {
  type Bitmap,
  bitmap,
  blur,
  dilate,
  erode,
  fillPolygon,
  floodFill,
  grey,
  median,
  offset,
  resize,
  resizeRgba,
  rint,
  turn,
} from "../src/core/raster.ts";

function speckled(width: number, height: number, channels = 1, seed = 1): Bitmap {
  const rng = new Random(seed);
  const out = bitmap(width, height, channels);
  for (let i = 0; i < out.data.length; i++) out.data[i] = rng.below(256);
  return out;
}

const hash = (image: Bitmap) => Bun.hash(image.data).toString(16);

test("rint rounds halves to even", () => {
  expect([0.5, 1.5, 2.5, -0.5, -1.5, 2.4, 2.6].map(rint)).toEqual([0, 2, 2, -0, -2, 2, 3]);
});

test("a flat image stays flat through every filter", () => {
  const flat = bitmap(40, 30, 3);
  flat.data.fill(137);
  for (const out of [
    blur(flat, 4.5),
    median(flat, 9),
    erode(flat, 5),
    dilate(flat, 5),
    resize(flat, 17, 55, "lanczos"),
    resize(flat, 90, 11, "bicubic"),
  ]) {
    expect(out.data.every((v) => v === 137)).toBe(true);
  }
});

test("box resizing averages whole blocks", () => {
  const image = bitmap(4, 4, 1, Uint8Array.from([0, 0, 255, 255, 0, 0, 255, 255, 10, 20, 100, 100, 30, 40, 100, 100]));
  expect([...resize(image, 2, 2, "box").data]).toEqual([0, 255, 25, 100]);
});

test("rows go first only when the image loses over twice as many rows as columns", () => {
  const image = speckled(133, 155, 3);
  const rowsFirst = resize(resize(image, 133, 128, "lanczos"), 128, 128, "lanczos");
  const columnsFirst = resize(resize(image, 128, 155, "lanczos"), 128, 128, "lanczos");
  expect(hash(resize(image, 128, 128, "lanczos"))).toBe(hash(rowsFirst));
  expect(hash(rowsFirst)).not.toBe(hash(columnsFirst));
  const squarer = speckled(150, 160, 3);
  expect(hash(resize(squarer, 128, 128, "lanczos"))).toBe(hash(resize(resize(squarer, 128, 160, "lanczos"), 128, 128, "lanczos")));
});

test("clear pixels don't bleed their colour when RGBA is resized", () => {
  const image = bitmap(8, 8, 4);
  for (let i = 0; i < 64; i++) image.data.set(i % 8 < 4 ? [200, 50, 50, 255] : [0, 255, 0, 0], i * 4);
  const out = resizeRgba(image, 4, 4, "lanczos");
  for (let i = 0; i < 16; i++) if (out.data[i * 4 + 3] > 0) expect(out.data[i * 4 + 1]).toBeLessThanOrEqual(51);
});

test("the median removes specks and keeps edges", () => {
  const image = bitmap(20, 20);
  for (let y = 0; y < 20; y++) for (let x = 10; x < 20; x++) image.data[y * 20 + x] = 200;
  image.data[5 * 20 + 3] = 255;
  image.data[12 * 20 + 15] = 0;
  const out = median(image, 5);
  for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) expect(out.data[y * 20 + x]).toBe(x < 10 ? 0 : 200);
});

test("the median is the middle of each window", () => {
  const image = speckled(31, 23, 2, 9);
  const out = median(image, 7);
  for (const [x, y, k] of [
    [0, 0, 0],
    [30, 22, 1],
    [15, 11, 0],
    [2, 20, 1],
  ]) {
    const window: number[] = [];
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        window.push(image.data[(Math.min(22, Math.max(0, y + dy)) * 31 + Math.min(30, Math.max(0, x + dx))) * 2 + k]);
      }
    }
    expect(out.data[(y * 31 + x) * 2 + k]).toBe(window.sort((a, b) => a - b)[24]);
  }
});

test("erode and dilate take the least and greatest of each window", () => {
  const image = bitmap(9, 9);
  image.data[4 * 9 + 4] = 255;
  const grown = dilate(image, 3);
  expect(grown.data.reduce((sum, v) => sum + v / 255, 0)).toBe(9);
  expect(erode(grown, 3).data.reduce((sum, v) => sum + v / 255, 0)).toBe(1);
});

test("a polygon covers the pixels on and inside its outline", () => {
  const image = bitmap(12, 12);
  fillPolygon(image, [2, 3, 8, 3, 8, 9, 2, 9], 7);
  for (let y = 0; y < 12; y++)
    for (let x = 0; x < 12; x++) expect(image.data[y * 12 + x]).toBe(x >= 2 && x <= 8 && y >= 3 && y <= 9 ? 7 : 0);
  const clipped = bitmap(6, 6);
  fillPolygon(clipped, [-10, -10, 30, -10, 30, 30, -10, 30], 1);
  expect(clipped.data.every((v) => v === 1)).toBe(true);
});

test("a triangle fills about half its box", () => {
  const image = bitmap(101, 101);
  fillPolygon(image, [0, 0, 100, 0, 0, 100], 1);
  const area = image.data.reduce((sum, v) => sum + v, 0);
  expect(area).toBeGreaterThan(5000);
  expect(area).toBeLessThan(5300);
});

test("turns anticlockwise and shifts with wraparound", () => {
  const image = bitmap(2, 2, 1, Uint8Array.from([1, 2, 3, 4]));
  expect([...turn(image, 1).data]).toEqual([2, 4, 1, 3]);
  expect([...turn(image, 2).data]).toEqual([4, 3, 2, 1]);
  expect([...turn(turn(image, 3), 1).data]).toEqual([1, 2, 3, 4]);
  expect([...offset(image, 1, 0).data]).toEqual([2, 1, 4, 3]);
  expect([...offset(image, 0, -1).data]).toEqual([3, 4, 1, 2]);
});

test("flood fill stops at other values and doesn't cross corners", () => {
  const image = bitmap(3, 3, 1, Uint8Array.from([0, 9, 0, 9, 0, 9, 0, 9, 0]));
  floodFill(image, 0, 0, 5);
  expect([...image.data]).toEqual([5, 9, 0, 9, 0, 9, 0, 9, 0]);
});

test("grey weighs green most", () => {
  expect([...grey(bitmap(3, 1, 3, Uint8Array.from([255, 0, 0, 0, 255, 0, 0, 0, 255]))).data]).toEqual([76, 150, 29]);
});

// The kernels' exact output on fixed noise: every face is built from these, so a change here changes every die.
test("the kernels give the output the dice were tuned with", () => {
  const image = speckled(64, 48, 3, 42);
  expect({
    lanczos: hash(resize(image, 29, 31, "lanczos")),
    bicubic: hash(resize(image, 128, 128, "bicubic")),
    box: hash(resize(image, 16, 12, "box")),
    blur: hash(blur(image, 3)),
    fineBlur: hash(blur(image, 0.7)),
    median: hash(median(image, 17)),
    erode: hash(erode(image, 5)),
    dilate: hash(dilate(image, 13)),
  }).toMatchSnapshot();
});
