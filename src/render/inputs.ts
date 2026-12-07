import { toLab, toRgb } from "./colour.ts";
import { type FaceInputs, grain, type Plane } from "./face.ts";
import type { Look } from "./look.ts";

/** Eight-bit pixels in rows, `channels` bytes each. */
export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly channels: number;
  readonly data: Uint8Array;
}

/** How many of the game's pixels the ends of a stored carving's range of distances stand for; 128 is a line's edge. */
export const CARVING_REACH = 8;

function plane(image: Pixels, channels: number, value: (byte: number) => number): Plane {
  const data = new Float32Array(image.width * image.height * channels);
  for (let i = 0; i < image.width * image.height; i++) {
    for (let k = 0; k < channels; k++) data[i * channels + k] = value(image.data[i * image.channels + k]);
  }
  return { size: image.width, channels, data };
}

// A picture with its ground, taken from around its edge, shifted to a colour.
function grounded(image: Pixels, colour: readonly [number, number, number]): Plane {
  const n = image.width;
  const labs: [number, number, number][] = [];
  const ring: number[][] = [[], [], []];
  for (let i = 0; i < n * n; i++) {
    const at = i * image.channels;
    const lab = toLab(image.data[at] / 255, image.data[at + 1] / 255, image.data[at + 2] / 255);
    labs.push(lab);
    const x = i % n;
    const y = Math.floor(i / n);
    if (Math.min(x, y, n - 1 - x, n - 1 - y) < n * 0.1) for (let k = 0; k < 3; k++) ring[k].push(lab[k]);
  }
  const ground = ring.map((values) => values.sort((a, b) => a - b)[values.length >> 1]);
  const data = new Float32Array(n * n * 3);
  const rgb = [0, 0, 0];
  labs.forEach((lab, i) => {
    toRgb(Math.min(1, Math.max(0, lab[0] + colour[0] - ground[0])), lab[1] + colour[1] - ground[1], lab[2] + colour[2] - ground[2], rgb);
    data.set(rgb, i * 3);
  });
  return { size: n, channels: 3, data };
}

/**
 * What a face of a look is drawn from, out of stored pixels: a square of the die's material, and
 * for a face that shows artwork, the artwork's image. A carving's image holds distances from its
 * lines' edges, an inked face's how inked each point is, and a picture's is the picture itself.
 */
export function faceInputs(look: Look, value: number, swatch: Pixels, artwork?: Pixels): FaceInputs {
  if (swatch.width !== swatch.height || swatch.channels < 3) throw new Error("a material swatch is a square of colour");
  const rgb = swatch.channels === 3 ? swatch.data : plane(swatch, 3, (byte) => byte).data;
  const inputs: FaceInputs = { grain: grain(Uint8Array.from(rgb), swatch.width) };
  const art = look.art?.[value];
  if (!art) return inputs;
  if (!artwork) throw new Error(`face ${value} shows the ${art.image} and was given no image of it`);
  if (art.as === "carving") return { ...inputs, art: plane(artwork, 1, (byte) => ((byte - 128) * CARVING_REACH) / 127) };
  if (art.as === "ink") return { ...inputs, art: plane(artwork, 1, (byte) => byte / 255) };
  return { ...inputs, art: grounded(artwork, look.surface.colour) };
}
