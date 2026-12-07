import { join } from "node:path";
import { decodePng, encodePng } from "../src/codecs/png.ts";
import type { Bitmap } from "../src/image.ts";

const GOLDEN = join(import.meta.dir, "golden");
// Accepts what this run renders as the new reference: `just golden`.
const UPDATING = Boolean(process.env.UPDATE_GOLDEN);

/**
 * How far an image is from its reference: the mean difference of a byte, and the share of bytes
 * that differ by more than a tenth of their range. An image with no reference becomes it.
 */
export async function drift(name: string, image: Bitmap): Promise<{ mean: number; far: number }> {
  const file = Bun.file(join(GOLDEN, `${name}.png`));
  if (UPDATING || !(await file.exists())) {
    await Bun.write(file, encodePng(image));
    return { mean: 0, far: 0 };
  }
  const reference = decodePng(await file.bytes());
  if (reference.width !== image.width || reference.height !== image.height) return { mean: Infinity, far: 1 };
  let sum = 0;
  let far = 0;
  for (let i = 0; i < image.data.length; i++) {
    const d = Math.abs(image.data[i] - reference.data[i]);
    sum += d;
    if (d > 25) far++;
  }
  return { mean: sum / image.data.length, far: far / image.data.length };
}
