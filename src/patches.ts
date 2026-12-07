import { stream } from "./die/noise.ts";
import { type Bitmap, bitmap, crop, paste, shrunk } from "./image.ts";

/** The photograph of a surface each die's material is cut from, by the die's icon. They are ambientCG's, in `assets/materials/`. */
export const PHOTOS: Record<string, string> = {
  die_a: "Rock030",
  die_b: "Rock030",
  die_d: "Rock030",
  dieCursed: "Rock030",
  die_o: "Plaster001",
  die_p: "Plaster001",
  die_l: "Concrete034",
  die_m: "Concrete034",
  die_e: "Concrete034",
  die_f: "Concrete034",
  die_i: "Metal042A",
  die_q: "Metal042A",
  die_q_devil: "Metal042A",
  die_j: "Metal009",
  die_k: "Metal047A",
  die_g: "Wood066",
  die_h: "Wood066",
  die_c: "PaintedWood009A",
  die_r: "PaintedWood007A",
  die_r_devil: "PaintedWood007A",
  die_balatro: "PaintedWood008A",
  die_kcd: "Marble021",
  problemovejParchant_pearlDice: "Marble021",
  dieSkull: "Ivory001B",
  dieTeeth_a: "Ivory001B",
  dieTeeth_b: "Ivory001B",
  dieTeeth_c: "Ivory001B",
};

/** The side of a patch, and of the square of photograph it is cut from. */
export const PATCH = 128;
const CUT = 320;
// A speck is anything this far, of 255, from what surrounds it.
const SPECK = 12;
// Wood's streaks are its grain, and stay.
const GRAINED = "Wood066";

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

/** A square of a photograph for one face, cut at a place the seed chooses, with the specks that would read as pips taken out. */
export function patch(photo: Bitmap, name: string, seed: number): Bitmap {
  const next = stream(seed);
  const cut = crop(photo, Math.floor(next() * (photo.width - CUT)), Math.floor(next() * (photo.height - CUT)), CUT, CUT);
  const small = shrunk(cut, PATCH, PATCH);
  if (name === GRAINED) return small;
  // What surrounds a pixel is judged at half the size, where it is much quicker to find.
  const around = surroundings(shrunk(small, PATCH / 2, PATCH / 2), 4);
  const out = bitmap(PATCH, PATCH, 3);
  for (let y = 0; y < PATCH; y++) {
    for (let x = 0; x < PATCH; x++) {
      const at = (y * PATCH + x) * 3;
      const from = ((y >> 1) * (PATCH / 2) + (x >> 1)) * 3;
      const apart = Math.max(...[0, 1, 2].map((k) => Math.abs(small.data[at + k] - around.data[from + k])));
      // Replaced by its surroundings by as much as it stands out past a speck's threshold.
      const speck = Math.min(1, Math.max(0, (apart - SPECK) / SPECK));
      for (let k = 0; k < 3; k++) out.data[at + k] = Math.round(small.data[at + k] + (around.data[from + k] - small.data[at + k]) * speck);
    }
  }
  return out;
}

/** The patches for a die's faces in a row: one for each of the game's values up to the highest the die's icon shows. */
export function patches(photo: Bitmap, name: string, icon: string, faces: number): Bitmap {
  let seed = 0x811c9dc5;
  for (let i = 0; i < icon.length; i++) seed = Math.imul(seed ^ icon.charCodeAt(i), 0x01000193);
  const out = bitmap(faces * PATCH, PATCH, 3);
  for (let value = 0; value < faces; value++) paste(out, patch(photo, name, (seed >>> 0) + value), value * PATCH, 0);
  return out;
}
