import { type Bitmap, bitmap } from "./image.ts";
import { toLab, toRgb } from "./render/colour.ts";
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

// How far in from the edge of a square image `n` across a point lies.
const inFrom = (i: number, n: number) => Math.min(i % n, Math.floor(i / n), n - 1 - (i % n), n - 1 - Math.floor(i / n));

// The points given, and every point of a square image `n` across joined to them through points that are `open`.
function joined(n: number, from: number[], open: (i: number) => boolean): number[] {
  const members = [...from];
  const seen = new Set(from);
  for (let k = 0; k < members.length; k++) {
    const at = members[k];
    for (const next of [at % n > 0 ? at - 1 : -1, at % n < n - 1 ? at + 1 : -1, at - n, at + n]) {
      if (next < 0 || next >= n * n || seen.has(next) || !open(next)) continue;
      seen.add(next);
      members.push(next);
    }
  }
  return members;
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
    Uint8Array.from(light, (l, i) => (inFrom(i, n) < FRAME ? 0 : Math.round(255 * Math.min(1, Math.max(0, (body - l) / (body - dark)))))),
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
    const members = joined(n, [start], (i) => field[i] > FAINT);
    for (const i of members) mark[i] = kept.length;
    kept.push(members.some((i) => field[i] > STRONG) && members.length > SPECK * n * n);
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

// How near the ground's own colour, in OKLab, a point of a picture must be to be ground, and how light.
const GROUND = 0.1;
const LIGHT = 0.53;
// How light the ground must be where it is in shade and told by its hue.
const SHADE = 0.44;
// The largest thing standing alone in the ground that is taken for wear, as a share of the picture.
const ALONE = 0.006;

/**
 * A painted side of a die's texture as a picture, with the wear the texture shows taken off its
 * ground, since how worn a die is is for its look to say. The ground is the paint around the
 * picture's edge, and the grey streaks worn through it; it is made even, and its finer marks fainter.
 */
export function picture(side: Bitmap): Bitmap {
  const n = side.width;
  const labs = Array.from({ length: n * n }, (_, i) => {
    const at = i * side.channels;
    return toLab(side.data[at] / 255, side.data[at + 1] / 255, side.data[at + 2] / 255);
  });
  // The paint's own colour is that of the most coloured half of the picture's edge, where less has worn through.
  const ring = labs.filter((_, i) => inFrom(i, n) < n * 0.12).sort((p, q) => Math.hypot(q[1], q[2]) - Math.hypot(p[1], p[2]));
  const coloured = ring.slice(0, ring.length >> 1);
  const paint = [0, 1, 2].map((k) => coloured.map((lab) => lab[k]).sort((a, b) => a - b)[coloured.length >> 1]);
  const unlike = (lab: number[]) => Math.hypot(lab[0] - paint[0], lab[1] - paint[1], lab[2] - paint[2]);
  // Where the paint has worn through, the texture is grey.
  const grey = (lab: number[]) => Math.hypot(lab[1], lab[2]) < 0.045 && lab[0] < 0.62;
  // The ground's paint is told from paint of nearly its colour in the picture, such as a pale part of something blue
  // on a blue ground, by being lighter. Where the ground lies in shade, close in among the picture's parts, it is as
  // dark as they are, and told by its hue.
  const lit = (lab: number[]) => lab[0] > LIGHT && unlike(lab) < GROUND;
  const shaded = (lab: number[]) => lab[0] > SHADE && Math.abs(lab[1] - paint[1]) < 0.012 && unlike(lab) < 1.4 * GROUND;
  const like = labs.map((lab) => (lit(lab) || shaded(lab) || (grey(lab) && lab[0] > 0.5) ? 1 : 0));
  // Dark grey is wear too where it runs in from the side's edge, and part of the picture anywhere else.
  const dark = (i: number) => !like[i] && grey(labs[i]) && labs[i][0] > 0.36;
  const rim = labs.flatMap((_, i) => (dark(i) && inFrom(i, n) < n * 0.06 ? [i] : []));
  for (const i of joined(n, rim, dark)) like[i] = 1;
  const smooth = (from: Float32Array, reach: number): Float32Array => {
    let field = from;
    for (let pass = 0; pass < 3; pass++) {
      for (const step of [1, n]) {
        const to = new Float32Array(field.length);
        for (let i = 0; i < field.length; i++) {
          const at = step === 1 ? i % n : Math.floor(i / n);
          let sum = 0;
          for (let k = -reach; k <= reach; k++) sum += field[i + (Math.min(n - 1, Math.max(0, at + k)) - at) * step];
          to[i] = sum / (2 * reach + 1);
        }
        field = to;
      }
    }
    return field;
  };
  // A point is ground where most of what is close around it is like the ground, whatever it is like itself: a fleck
  // of wear in the ground is ground, and a glint of the ground's colour in the picture is not.
  const share = smooth(Float32Array.from(like), Math.max(1, Math.round(n * 0.015)));
  const ground = Array.from(share, (part) => (part > 0.6 ? 1 : 0));
  // Nor is anything that stands alone in the ground a part of the picture, if it is small or as long and thin as a streak.
  const seen = new Uint8Array(n * n);
  for (let start = 0; start < n * n; start++) {
    if (ground[start] || seen[start]) continue;
    const members = joined(n, [start], (i) => !ground[i]);
    for (const i of members) seen[i] = 1;
    const across = members.map((i) => i % n);
    const down = members.map((i) => Math.floor(i / n));
    const wide = Math.max(...across) - Math.min(...across) + 1;
    const tall = Math.max(...down) - Math.min(...down) + 1;
    if (members.length < ALONE * n * n || Math.max(wide, tall) > 3 * Math.min(wide, tall)) for (const i of members) ground[i] = 1;
  }
  // How much of the picture is close by each point.
  const near = smooth(
    Float32Array.from(ground, (g) => 1 - g),
    Math.max(1, Math.round(n * 0.012)),
  );
  // What the ground is like around each point, from the ground alone.
  const reach = Math.round(n * 0.04);
  const weight = smooth(Float32Array.from(ground), reach);
  const around = [0, 1, 2].map((k) =>
    smooth(
      Float32Array.from(labs, (lab, i) => lab[k] * ground[i]),
      reach,
    ),
  );
  const amount = ground.reduce((sum: number, g) => sum + g, 0);
  const even = [0, 1, 2].map((k) => labs.reduce((sum, lab, i) => sum + lab[k] * ground[i], 0) / amount);
  const out = bitmap(n, n, 3);
  const rgb = [0, 0, 0];
  labs.forEach((lab, i) => {
    // Right at the picture's edge the two are mixed, so that the picture's soft edge is not cut off sharp against
    // the even ground.
    const given = Math.max(0, 1 - near[i] / 0.7);
    const [l, a, b] = [0, 1, 2].map((k) => {
      if (!given) return lab[k];
      const evened = even[k] + (ground[i] ? (lab[k] - around[k][i] / weight[i]) * 0.25 : 0);
      return lab[k] + (evened - lab[k]) * given;
    });
    toRgb(Math.min(1, Math.max(0, l)), a, b, rgb);
    out.data.set(
      rgb.map((v) => Math.round(255 * Math.min(1, Math.max(0, v)))),
      i * 3,
    );
  });
  return out;
}
