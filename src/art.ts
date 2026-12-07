import { toLab, toRgb } from "./die/colour.ts";
import type { Lab } from "./die/look.ts";
import { type Bitmap, bitmap, shrunk } from "./image.ts";

/** The side of the square images artwork is stored as. */
export const ART = 128;
/** How many of the game's pixels the ends of a stored carving's range of distances stand for. */
export const CARVING_REACH = 8;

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

/** The marks inked on a side of a die's texture: how much darker than the clean surface each point is. */
export function inked(side: Bitmap): Bitmap {
  const light = lightness(side);
  const clean = light.slice().sort()[(light.length * 3) >> 2];
  return bitmap(
    side.width,
    side.height,
    1,
    Uint8Array.from(light, (l) => Math.round(255 * Math.min(1, Math.max(0, (clean - l - 0.14) * 4)))),
  );
}

// A picture is set into the face with a border of the die's own surface left around it.
const INSET = 98;
const INSET_CORNER = 12;
const INSET_EDGE = 3;

/**
 * A side of a die's texture as a picture for a die of a colour: set into the middle of the face,
 * clear around its softened, rounded edge, and its ground, taken from around its own edge, shifted
 * to the die's colour.
 */
export function picture(side: Bitmap, colour: Lab): Bitmap {
  const fitted = shrunk(side, INSET, INSET);
  const labs: [number, number, number][] = [];
  const ring: number[][] = [[], [], []];
  for (let i = 0; i < INSET * INSET; i++) {
    const lab = toLab(fitted.data[i * 3] / 255, fitted.data[i * 3 + 1] / 255, fitted.data[i * 3 + 2] / 255);
    labs.push(lab);
    const x = i % INSET;
    const y = Math.floor(i / INSET);
    if (Math.min(x, y, INSET - 1 - x, INSET - 1 - y) < INSET * 0.1) for (let k = 0; k < 3; k++) ring[k].push(lab[k]);
  }
  const ground = ring.map((values) => values.sort((a, b) => a - b)[values.length >> 1]);
  const out = bitmap(ART, ART, 4);
  const start = (ART - INSET) / 2;
  const rgb = [0, 0, 0];
  labs.forEach((lab, i) => {
    const x = i % INSET;
    const y = Math.floor(i / INSET);
    toRgb(Math.min(1, Math.max(0, lab[0] + colour[0] - ground[0])), lab[1] + colour[1] - ground[1], lab[2] + colour[2] - ground[2], rgb);
    // How far inside the inset's rounded edge the pixel lies.
    const qx = Math.abs(x + 0.5 - INSET / 2) - (INSET / 2 - INSET_CORNER);
    const qy = Math.abs(y + 0.5 - INSET / 2) - (INSET / 2 - INSET_CORNER);
    const within = INSET_CORNER - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0);
    const at = ((start + y) * ART + start + x) * 4;
    out.data.set([...rgb.map((v) => Math.round(v * 255)), Math.round(255 * Math.min(1, Math.max(0, within / INSET_EDGE)))], at);
  });
  return out;
}
