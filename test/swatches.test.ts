import { expect, test } from "bun:test";
import { bitmap } from "../src/image.ts";
import { SWATCH, swatches } from "../src/swatches.ts";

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
