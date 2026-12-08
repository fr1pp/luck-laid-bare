import { toLab, toRgb } from "./render/colour.ts";
import { stream } from "./render/noise.ts";
import { type Bitmap, bitmap, crop, shrunk } from "./image.ts";

/** The side of a swatch. */
export const SWATCH = 128;
// The side of the square of photograph a swatch is cut from.
const CUT = 320;
// A speck is anything this far, of 255, from what surrounds it.
const SPECK = 12;

// The middle value of each channel around every pixel of a small image, `reach` pixels each way.
function surroundings(image: Bitmap, reach: number): Bitmap {
  const { width, height } = image;
  const out = bitmap(width, height, 3);
  const counts = new Uint16Array(256);
  for (let k = 0; k < 3; k++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        counts.fill(0);
        let n = 0;
        for (let v = Math.max(0, y - reach); v <= Math.min(height - 1, y + reach); v++) {
          for (let u = Math.max(0, x - reach); u <= Math.min(width - 1, x + reach); u++, n++) counts[image.data[(v * width + u) * 3 + k]]++;
        }
        let seen = 0;
        let middle = 0;
        while ((seen += counts[middle]) * 2 < n) middle++;
        out.data[(y * width + x) * 3 + k] = middle;
      }
    }
  }
  return out;
}

// A square of a photograph for one face, cut at a place the seed chooses and kept as the grey of its lightness.
function swatch(photo: Bitmap, seed: number): Bitmap {
  const next = stream(seed);
  const cut = crop(photo, Math.floor(next() * (photo.width - CUT)), Math.floor(next() * (photo.height - CUT)), CUT, CUT);
  const small = shrunk(cut, SWATCH, SWATCH);
  // What surrounds a pixel is judged at half the size, where it is much quicker to find.
  const around = surroundings(shrunk(small, SWATCH / 2, SWATCH / 2), 4);
  const out = bitmap(SWATCH, SWATCH);
  const rgb = [0, 0, 0];
  for (let y = 0; y < SWATCH; y++) {
    for (let x = 0; x < SWATCH; x++) {
      const at = (y * SWATCH + x) * 3;
      const from = ((y >> 1) * (SWATCH / 2) + (x >> 1)) * 3;
      const apart = Math.max(...[0, 1, 2].map((k) => Math.abs(small.data[at + k] - around.data[from + k])));
      // Replaced by its surroundings by as much as it stands out past a speck's threshold.
      const speck = Math.min(1, Math.max(0, (apart - SPECK) / SPECK));
      for (let k = 0; k < 3; k++) rgb[k] = (small.data[at + k] + (around.data[from + k] - small.data[at + k]) * speck) / 255;
      toRgb(toLab(rgb[0], rgb[1], rgb[2])[0], 0, 0, rgb);
      out.data[y * SWATCH + x] = Math.round(rgb[0] * 255);
    }
  }
  return out;
}

/**
 * Grey squares of a photograph of a material for the faces of the die an icon shows, one for each of
 * the game's values up to `faces`. The specks that would read as pips are taken out.
 */
export function swatches(photo: Bitmap, icon: string, faces: number): Bitmap[] {
  let seed = 0x811c9dc5;
  for (let i = 0; i < icon.length; i++) seed = Math.imul(seed ^ icon.charCodeAt(i), 0x01000193);
  return Array.from({ length: faces }, (_, value) => swatch(photo, (seed >>> 0) + value));
}
