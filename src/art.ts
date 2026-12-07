import { type Bitmap, bitmap } from "./image.ts";
import { toLab } from "./render/colour.ts";
import { FACE } from "./render/face.ts";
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
 * How inked each point of a symbol from the game's sheet of die sides is. The symbol's own frame,
 * around its edge, is left out.
 */
export function symbol(image: Bitmap): Bitmap {
  const n = image.width;
  const light = lightness(image);
  const solid = [...light].filter((_, i) => image.data[i * 4 + 3] === 255).sort((a, b) => a - b);
  const body = solid[solid.length >> 1];
  const dark = solid[Math.floor(solid.length * 0.02)];
  const FRAME = 7;
  return bitmap(
    n,
    n,
    1,
    Uint8Array.from(light, (l, i) => {
      const x = i % n;
      const y = Math.floor(i / n);
      return Math.min(x, y, n - 1 - x, n - 1 - y) < FRAME ? 0 : Math.round(255 * Math.min(1, Math.max(0, (body - l) / (body - dark))));
    }),
  );
}

// A faint mark is kept where it joins one this inked, and a mark's edge lies where it is this inked.
const STRONG = 0.3;
const FAINT = 0.14;
// The widest gap between marks that is bridged, and the width of the stroke that bridges it, in pixels of an image 128 across.
const GAP = 7;
const STROKE = 2;
// The smallest mark kept, as a share of the image.
const SPECK = 0.0012;

/**
 * The marks of an inked side worth carving, smoothed: each mark that is strong somewhere, out to
 * where it fades, and nothing of the specks around them. Half inked is a mark's edge.
 */
export function marks(ink: Bitmap): Bitmap {
  const n = ink.width;
  let field = Float32Array.from(ink.data, (v) => v / 255);
  const pass = (from: Float32Array, step: number) => {
    const to = new Float32Array(from.length);
    for (let i = 0; i < from.length; i++) {
      const at = step === 1 ? i % n : Math.floor(i / n);
      to[i] = (from[at > 0 ? i - step : i] + 2 * from[i] + from[at < n - 1 ? i + step : i]) / 4;
    }
    return to;
  };
  for (let k = 0; k < 4 * Math.round(n / 128); k++) field = pass(pass(field, 1), n);
  // Each mark is the points joined to one another that are at least faintly inked.
  const mark = new Int32Array(n * n).fill(-1);
  const kept: boolean[] = [];
  for (let start = 0; start < n * n; start++) {
    if (field[start] <= FAINT || mark[start] >= 0) continue;
    const members = [start];
    mark[start] = kept.length;
    let strongest = 0;
    for (let k = 0; k < members.length; k++) {
      const i = members[k];
      strongest = Math.max(strongest, field[i]);
      for (const next of [i % n > 0 ? i - 1 : -1, i % n < n - 1 ? i + 1 : -1, i - n, i + n]) {
        if (next < 0 || next >= n * n || field[next] <= FAINT || mark[next] >= 0) continue;
        mark[next] = kept.length;
        members.push(next);
      }
    }
    kept.push(strongest > STRONG && members.length > SPECK * n * n);
  }
  const inked = Float32Array.from(field, (v, i) => (kept[mark[i]] ? Math.min(1, v / (2 * FAINT)) : 0));
  // Marks that all but touch are one mark: a stroke is drawn across the narrowest place between two a gap or less apart.
  const gap = (GAP * n) / 128;
  const reach = Math.ceil(gap);
  const narrowest = new Map<number, [distance: number, from: number, to: number]>();
  for (let i = 0; i < n * n; i++) {
    if (inked[i] <= 0.5) continue;
    const x = i % n;
    const y = Math.floor(i / n);
    for (let v = Math.max(0, y - reach); v <= Math.min(n - 1, y + reach); v++) {
      for (let u = Math.max(0, x - reach); u <= Math.min(n - 1, x + reach); u++) {
        const j = v * n + u;
        if (inked[j] <= 0.5 || mark[j] <= mark[i]) continue;
        const distance = Math.hypot(u - x, v - y);
        const pair = mark[i] * kept.length + mark[j];
        if (distance <= gap && distance < (narrowest.get(pair)?.[0] ?? Infinity)) narrowest.set(pair, [distance, i, j]);
      }
    }
  }
  const half = (STROKE * n) / 128 / 2;
  for (const [, from, to] of narrowest.values()) {
    const [x0, y0, x1, y1] = [from % n, Math.floor(from / n), to % n, Math.floor(to / n)];
    for (let y = Math.min(y0, y1) - 2; y <= Math.max(y0, y1) + 2; y++) {
      for (let x = Math.min(x0, x1) - 2; x <= Math.max(x0, x1) + 2; x++) {
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        const along = Math.min(1, Math.max(0, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2)));
        const away = Math.hypot(x - x0 - along * (x1 - x0), y - y0 - along * (y1 - y0));
        inked[y * n + x] = Math.max(inked[y * n + x], Math.min(1, 0.5 + half - away));
      }
    }
  }
  return bitmap(
    n,
    n,
    1,
    Uint8Array.from(inked, (v) => Math.round(255 * v)),
  );
}

/**
 * Ink as a carving: how far inside its edge, where it is half inked, each point lies, in the
 * game's pixels, stored with 128 at the edge.
 */
export function carving(inked: Bitmap): Bitmap {
  const n = inked.width;
  const ink = Float32Array.from(inked.data, (v) => v / 255);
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
      let nearest = ((CARVING_REACH * n) / FACE) ** 2;
      for (let k = 0; k < edge.length; k += 2) nearest = Math.min(nearest, (edge[k] - x) ** 2 + (edge[k + 1] - y) ** 2);
      const inside = ((Math.sqrt(nearest) * FACE) / n) * (at(x, y) > 0.5 ? 1 : -1);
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
