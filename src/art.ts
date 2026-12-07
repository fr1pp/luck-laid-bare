import { type Bitmap, bitmap } from "./image.ts";
import { toLab } from "./render/colour.ts";
import { CARVING_REACH } from "./render/inputs.ts";

/** The side of the square images artwork is stored as. */
export const ART = 128;

function lightness(image: Bitmap): Float32Array {
  const out = new Float32Array(image.width * image.height);
  for (let i = 0; i < out.length; i++) {
    const at = i * image.channels;
    out[i] = toLab(image.data[at] / 255, image.data[at + 1] / 255, image.data[at + 2] / 255)[0];
  }
  return out;
}

/**
 * A symbol from the game's sheet of die sides as a carving: how far inside its dark lines each
 * point lies, in the symbol's own pixels, stored with 128 at a line's edge.
 */
export function carving(symbol: Bitmap): Bitmap {
  const n = symbol.width;
  const light = lightness(symbol);
  const solid = [...light].filter((_, i) => symbol.data[i * 4 + 3] === 255).sort((a, b) => a - b);
  const body = solid[solid.length >> 1];
  const dark = solid[Math.floor(solid.length * 0.02)];
  // How inked each pixel is. The symbol's own frame, around its edge, isn't part of the carving.
  const FRAME = 7;
  const ink = Float32Array.from(light, (l, i) => {
    const x = i % n;
    const y = Math.floor(i / n);
    return Math.min(x, y, n - 1 - x, n - 1 - y) < FRAME ? 0 : Math.min(1, Math.max(0, (body - l) / (body - dark)));
  });
  const at = (x: number, y: number) => {
    const u = Math.min(n - 1.001, Math.max(0, x - 0.5));
    const v = Math.min(n - 1.001, Math.max(0, y - 0.5));
    const x0 = Math.floor(u);
    const y0 = Math.floor(v);
    const fx = u - x0;
    const fy = v - y0;
    return (
      (ink[y0 * n + x0] * (1 - fx) + ink[y0 * n + x0 + 1] * fx) * (1 - fy) +
      (ink[(y0 + 1) * n + x0] * (1 - fx) + ink[(y0 + 1) * n + x0 + 1] * fx) * fy
    );
  };
  // Points on the line where the symbol is half inked, found along the lines of a fine grid.
  const FINE = 6;
  const edge: number[] = [];
  for (let j = 0; j < n * FINE; j++) {
    for (let i = 0; i < n * FINE; i++) {
      const x = (i + 0.5) / FINE;
      const y = (j + 0.5) / FINE;
      const here = at(x, y) - 0.5;
      for (const [dx, dy] of [
        [1 / FINE, 0],
        [0, 1 / FINE],
      ]) {
        const there = at(x + dx, y + dy) - 0.5;
        if (here * there < 0) edge.push(x + (dx * here) / (here - there), y + (dy * here) / (here - there));
      }
    }
  }
  const out = bitmap(ART, ART);
  for (let j = 0; j < ART; j++) {
    for (let i = 0; i < ART; i++) {
      const x = ((i + 0.5) * n) / ART;
      const y = ((j + 0.5) * n) / ART;
      let nearest = CARVING_REACH * CARVING_REACH;
      for (let k = 0; k < edge.length; k += 2) nearest = Math.min(nearest, (edge[k] - x) ** 2 + (edge[k + 1] - y) ** 2);
      const inside = Math.sqrt(nearest) * (at(x, y) > 0.5 ? 1 : -1);
      out.data[j * ART + i] = Math.round(Math.min(255, Math.max(0, 128 + (inside * 127) / CARVING_REACH)));
    }
  }
  return out;
}

/**
 * The marks inked on a side of a die's texture: how much darker than the clean surface each point
 * is. Where the side is clear, having reached past its texture, there is no ink.
 */
export function inked(side: Bitmap): Bitmap {
  const light = lightness(side);
  const solid = (i: number) => (side.channels === 4 ? side.data[i * 4 + 3] / 255 : 1);
  const whole = light.filter((_, i) => solid(i) === 1).sort();
  const clean = whole[(whole.length * 3) >> 2];
  return bitmap(
    side.width,
    side.height,
    1,
    Uint8Array.from(light, (l, i) => Math.round(255 * solid(i) * Math.min(1, Math.max(0, (clean - l - 0.14) * 4)))),
  );
}
