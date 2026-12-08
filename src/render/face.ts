import { toLab, toRgb } from "./colour.ts";
import { type Look, SUBSTANCES, type Wear } from "./look.ts";
import { noise, stream } from "./noise.ts";

export const FACE = 64;
// Where the face's edge runs: the same as on the game's own faces.
const LEFT = 2.5;
const TOP = 4.5;
const RIGHT = 61.5;
const BOTTOM = 59.5;
const PITCH = 14.75;
const GRID: readonly (readonly [number, number])[][] = [
  [[0, 0]],
  [
    [-1, -1],
    [1, 1],
  ],
  [
    [-1, -1],
    [0, 0],
    [1, 1],
  ],
  [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ],
  [
    [-1, -1],
    [1, -1],
    [0, 0],
    [-1, 1],
    [1, 1],
  ],
  [
    [-1, -1],
    [1, -1],
    [-1, 0],
    [1, 0],
    [-1, 1],
    [1, 1],
  ],
];
const LIGHT = [-0.45, -0.55, 0.7].map((v) => v / Math.hypot(0.45, 0.55, 0.7));
const SHADE = 0.7;
// Most the material may lighten or darken the surface, in OKLab, so its specks never read as pips.
const GRAIN_LIMIT = 0.06;
const SHADOW = 0.35;
const SHADOW_REACH = 1.5;
const PATINA = [0.549, -0.048, -0.011];
const NACRE = [0.076, 0.001, 0.007, -0.071];
// How dark the shadow a cut's rim throws across its floor is, and how soft its edge, as a share of the cut's depth.
const CAST = 0.45;
const PENUMBRA = 0.3;
// The side of the square a picture is set into, the radius of its corners and the width of its softened edge.
const INSET = 49;
const INSET_CORNER = 6;
const INSET_EDGE = 1.5;
// How far over a die's rounded edge turns: at 1 it would stand upright at the outline.
const ROLL = 0.9;
// Half the breadth of a face, by which a ball that cuts a die's corners is measured.
const HALF = (RIGHT - LEFT + BOTTOM - TOP) / 4;
// The directions and distances the surface around a point in a cut is looked at, to find how much of the sky it hides.
const AROUND = Array.from({ length: 8 }, (_, k) => [Math.cos((k + 0.5) * (Math.PI / 4)), Math.sin((k + 0.5) * (Math.PI / 4))]);
const REACHES = [0.4, 0.9, 1.6, 2.6, 4, 6, 9];
// How much of the light the hidden sky takes away, and the most the nearest wall alone takes in a quick drawing.
const WALLS = 0.7;
const QUICK_WALLS = 0.5;

/** A square image of `channels` values per pixel. */
export interface Plane {
  size: number;
  channels: number;
  data: Float32Array;
}

/** A square of material as its difference from its own mean colour, in OKLab. */
export function grain(rgb: Uint8Array, size: number): Plane {
  const data = new Float32Array(size * size * 3);
  const mean = [0, 0, 0];
  for (let i = 0; i < data.length; i += 3) {
    const lab = toLab(rgb[i] / 255, rgb[i + 1] / 255, rgb[i + 2] / 255);
    for (let k = 0; k < 3; k++) {
      data[i + k] = lab[k];
      mean[k] += lab[k] / (size * size);
    }
  }
  for (let i = 0; i < data.length; i++) data[i] -= mean[i % 3];
  return { size, channels: 3, data };
}

/** What a face is drawn from besides its look. */
export interface FaceInputs {
  grain: Plane;
  /** For a carving, how far inside the artwork's lines each point lies, in pixels; sRGB of 0 to 1 for a picture. */
  art?: Plane;
}

interface Pip {
  x: number;
  y: number;
  radius: number;
  // The outline's second, third and fifth harmonics, each as the weights of its sine and cosine.
  bumps: number[];
}

function placePips(look: Look, count: number, seed: number): Pip[] {
  const next = stream(seed);
  const spread = (amount: number) => (next() * 2 - 1) * amount * look.pips.wobble;
  return GRID[count - 1].map(([gx, gy]) => ({
    radius: look.pips.radius * (1 + spread(0.03)),
    x: FACE / 2 + gx * PITCH + spread(0.35),
    y: FACE / 2 + gy * PITCH + spread(0.35),
    bumps: [2, 3, 5].flatMap(() => {
      const amount = next() * 0.035 * look.pips.wobble;
      const phase = next() * 2 * Math.PI;
      return [amount * Math.cos(phase), amount * Math.sin(phase)];
    }),
  }));
}

/** Where a point lies across a pip, as a share of the radius in that direction: 0 at the centre, 1 at the rim. */
function across(pip: Pip, x: number, y: number): number {
  const dx = x - pip.x;
  const dy = y - pip.y;
  const r = Math.sqrt(dx * dx + dy * dy);
  if (r > pip.radius * 1.3) return 2;
  if (r === 0) return 0;
  // The sines and cosines of twice, three and five times the direction's angle, from the direction itself.
  const c = dx / r;
  const s = dy / r;
  const s2 = 2 * s * c;
  const c2 = c * c - s * s;
  const s3 = s * (3 - 4 * s * s);
  const c3 = c * (4 * c * c - 3);
  const b = pip.bumps;
  const rim = 1 + b[0] * s2 + b[1] * c2 + b[2] * s3 + b[3] * c3 + b[4] * (s3 * c2 + c3 * s2) + b[5] * (c3 * c2 - s3 * s2);
  return r / (pip.radius * rim);
}

/** How far inside the face's rounded outline a point lies; negative outside. */
export function inside(x: number, y: number, corner: number): number {
  const qx = Math.abs(x - (LEFT + RIGHT) / 2) - ((RIGHT - LEFT) / 2 - corner);
  const qy = Math.abs(y - (TOP + BOTTOM) / 2) - ((BOTTOM - TOP) / 2 - corner);
  return corner - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0);
}

const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (v: number) => {
  const t = clamp(v);
  return t * t * (3 - 2 * t);
};

function sample(plane: Plane, channel: number, u: number, v: number): number {
  const { size, channels, data } = plane;
  const x = Math.min(size - 1.001, Math.max(0, u * size - 0.5));
  const y = Math.min(size - 1.001, Math.max(0, v * size - 0.5));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const i = (y0 * size + x0) * channels + channel;
  const below = i + size * channels;
  return (data[i] * (1 - fx) + data[i + channels] * fx) * (1 - fy) + (data[below] * (1 - fx) + data[below + channels] * fx) * fy;
}

/** A light on the rim of a face, from a halo behind it. */
export interface RimLight {
  colour: readonly [number, number, number];
  strength: number;
}

export interface FaceOptions {
  rim?: RimLight;
  /** Judges the light in a cut from its nearest wall alone, without looking at the surface around each point: faster, and nearly the same. */
  quick?: boolean;
}

/**
 * Draws one face of a die, `size` pixels across, as straight-alpha RGBA bytes.
 * `value` is the game's value for the face: 0 to 5 for one pip to six, or a value the look has artwork for.
 * `seed` varies the hand-cut irregularities from face to face.
 */
export function drawFace(look: Look, value: number, seed: number, inputs: FaceInputs, size: number, options: FaceOptions = {}): Uint8Array {
  const { rim } = options;
  const { surface, edge } = look;
  const style = look.pips.style;
  const radius = look.pips.radius;
  const art = look.art?.[value];
  const carving = art?.as === "carving" ? inputs.art : undefined;
  const pips = art ? [] : placePips(look, value + 1, seed);
  const depth = style.depth || 0.01;
  const bevel = Math.max(edge.bevel, 0.01);
  // Less of the light from all around reaches the bottom of a deep cut than a shallow one.
  const hollow = Math.min(0.33, 0.077 * depth);
  const body = surface.colour;
  const ink = [0, 0, 0];
  toRgb(Math.max(0.06, body[0] - 0.45), body[1] * 0.5, body[2] * 0.5, ink);
  const scale = size / FACE;
  const step = 0.5 / scale;
  // The way to the light across the face, and how steeply it climbs.
  const sunX = LIGHT[0] / Math.hypot(LIGHT[0], LIGHT[1]);
  const sunY = LIGHT[1] / Math.hypot(LIGHT[0], LIGHT[1]);
  const climb = LIGHT[2] / Math.hypot(LIGHT[0], LIGHT[1]);

  const tool = SUBSTANCES[surface.material];
  const chipping = Math.min(tool.chipping, style.depth);

  // How far inside the edge of a cut a point lies, in pixels: a pip's rim, a ring or its dot, or a carving's lines.
  const into = (x: number, y: number, pip: Pip | undefined): number => {
    if (!carving && !pip) return -Infinity;
    let e: number;
    if (carving) e = sample(carving, 0, x / FACE, y / FACE);
    else {
      const t = across(pip as Pip, x, y);
      e = (style.kind === "ringed" ? Math.max(Math.min(1 - t, t - style.ring), style.dot - t) : 1 - t) * radius;
    }
    return e;
  };

  // How far inside a cut's edge a point lies once bits have broken from the edge, which takes it back by no more than
  // the cut is deep.
  const chipped = (x: number, y: number, e: number): number => {
    if (!chipping || e < -1.3 * chipping || e > 1.5 * chipping) return e;
    // Bits break away along the grain.
    const u = x / FACE / Math.sqrt(tool.stretch);
    const v = (y / FACE) * Math.sqrt(tool.stretch);
    const chip = Math.max(0, noise(u, v, 18, seed + 23) - 0.4) + 0.3 * Math.max(0, noise(u, v, 34, seed + 24));
    return e + chipping * Math.min(1.3, chip) * Math.min(1, 1 - e / (1.5 * chipping));
  };

  // How deep the die's cuts are a distance in from their edge, as a share of the depth. Pips and carvings are cut alike.
  const cut = (e: number, slope = tool.slope): number => {
    if (e <= 0) return 0;
    // A flat-floored cut's walls slope as the tool leaves them, so a narrow one never reaches its full depth.
    const flat = 1 - (1 - Math.min(1, (e * slope) / depth)) ** 2;
    if (style.kind === "ringed") return flat;
    const bowl = e >= radius ? 1 : 1 - (1 - e / radius) ** 2;
    return style.roundness * bowl + (1 - style.roundness) * flat;
  };

  // How deep the surface is cut at a point, as a share of the depth. Where a bit has broken from a cut's edge, the
  // break falls away as the material breaks, which may be less steeply than the tool cuts.
  const sunk = (within: number, broken: number): number =>
    broken > within ? Math.max(cut(within), cut(broken, tool.breaks)) : cut(within);

  const painted = look.pips.paint;
  const bare = [0, 0, 0];
  if (tool.bare) toRgb(tool.bare[0], tool.bare[1], tool.bare[2], bare);

  // How much of a coat of paint has gone at a point a distance in from the paint's edge.
  const wornAway = (wear: Wear | undefined, distance: number, u: number, v: number): number => {
    if (!wear) return 0;
    const scuffed = wear.scuffs * clamp(0.6 * noise(u, v, 30, seed + 25) + 0.5 * noise(u / 4, v, 64, seed + 26) - 1.05);
    if (!wear.edges) return scuffed;
    const reach = wear.edges * Math.max(0.3, 1 + 0.5 * noise(u, v, 12, seed + 10));
    return Math.max(scuffed, clamp(1.6 * (1 - Math.max(0, distance) / reach) + 0.4 * noise(u, v, 40, seed + 11)));
  };

  // How far in from the outline wear is felt: it takes less further in, so the surface falls to the worn edge without a step.
  const reach = Math.max(bevel, 6 * edge.wear + 1);
  // How far inside the die's worn outline a point lies. Wear only takes material away: most at the corners, which
  // round off unevenly where the material is soft, and along the edges, which crumble where it is brittle. The edges of
  // a die cut by hand were never true to begin with.
  const within = (x: number, y: number): number => {
    const d = inside(x, y, edge.corner);
    if (d >= reach) return d;
    const cx = x - (LEFT + RIGHT) / 2;
    const cy = y - (TOP + BOTTOM) / 2;
    const qx = Math.abs(cx) - ((RIGHT - LEFT) / 2 - edge.corner);
    const qy = Math.abs(cy) - ((BOTTOM - TOP) / 2 - edge.corner);
    const u = x / FACE;
    const v = y / FACE;
    const cornered =
      ease(qx / edge.corner + 0.5) * ease(qy / edge.corner + 0.5) * (0.5 + 0.5 * clamp(0.5 + 0.5 * noise(u, v, 3, seed + 1)));
    const lean = 0.3 * noise(u, v, 3, seed + 4);
    const fade = (1 - clamp(d / reach)) ** 2;
    // A brittle material keeps its corners and loses its edge; a soft one is rubbed round.
    let taken = edge.wear * (1.5 * (1 - 0.7 * tool.brittle) * cornered + lean) * fade;
    if (tool.hewn || (tool.brittle && edge.wear)) {
      // What follows is judged at the nearest point of the outline, so anything broken from the edge opens onto it.
      const round = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const ox = qx > 0 && qy > 0 ? (Math.sign(cx) * qx) / round : qx > qy ? Math.sign(cx) : 0;
      const oy = qx > 0 && qy > 0 ? (Math.sign(cy) * qy) / round : qx > qy ? 0 : Math.sign(cy);
      const gu = (x + ox * d) / FACE / Math.sqrt(tool.stretch);
      const gv = ((y + oy * d) / FACE) * Math.sqrt(tool.stretch);
      // An edge cut by hand runs in short straight stretches that meet at angles.
      taken += tool.hewn * (Math.abs(noise(gu, gv, 5, seed + 7)) + 0.5 * Math.abs(noise(gu, gv, 11, seed + 8))) * fade;
      const broken = edge.wear * tool.brittle;
      // With wear the edge crumbles finely all along, more in some places, and is nicked here and there.
      // What breaks away reaches in about as far as it is deep.
      const crumb = broken * 1.2 * clamp(0.5 + 0.5 * noise(gu, gv, 38, seed + 9)) * clamp(0.6 + 0.6 * noise(gu, gv, 7, seed + 10));
      const nick = broken * (1.6 * Math.max(0, noise(gu, gv, 22, seed + 3) - 1.15) + Math.max(0, noise(gu, gv, 9, seed + 2) - 1.3));
      if (crumb) taken += crumb * (1 - clamp(d / (2 * crumb + 0.4))) ** 1.5;
      if (nick) taken += nick * (1 - clamp(d / (2.5 * nick + 0.5))) ** 2;
    }
    return d - taken;
  };

  // The surface's height before anything is cut into it: zero on the flat, turning over at the edge, falling away
  // where a ball cuts the corners, and rising and falling a little where the face is uneven.
  const ground = (x: number, y: number): number => {
    const d = Math.max(0, within(x, y));
    // The edge turns over as a quarter of a circle, eased in where it leaves the flat so the light shows no seam there.
    const over = d < bevel ? (1 - d / bevel) ** 1.5 : 0;
    let h = -ROLL * bevel * (1 - Math.sqrt(1 - over * over));
    if (edge.ball) {
      const { flat, fall, crease } = edge.ball;
      const past = Math.hypot((x - (LEFT + RIGHT) / 2) / ((RIGHT - LEFT) / 2), (y - (TOP + BOTTOM) / 2) / ((BOTTOM - TOP) / 2)) - flat;
      // The crease is rounded over: the surface leaves the flat a little before it and joins the ball a little after.
      const out = flat + (Math.sqrt(past * past + crease * crease) + past) / 2;
      h += (Math.sqrt(Math.max(0, flat * flat + 1 - out * out)) - 1) * HALF * fall;
    }
    if (surface.uneven) h += surface.uneven * (noise(x / FACE, y / FACE, 3, seed + 31) + 0.5 * noise(x / FACE, y / FACE, 6, seed + 32));
    return h;
  };
  const shaped = Boolean(edge.ball || surface.uneven);

  // The surface's height with its cuts, whose floors are uneven.
  const height = (x: number, y: number, pip: Pip | undefined): number => {
    const h = ground(x, y);
    const whole = into(x, y, pip);
    const share = sunk(whole, chipped(x, y, whole));
    return share ? h - depth * share * (1 + tool.roughness * noise(x / FACE / tool.stretch, y / FACE, tool.fineness, seed + 20)) : h;
  };

  const rgb = [0, 0, 0];
  const blend = (to: readonly number[], amount: number) => {
    for (let k = 0; k < 3; k++) rgb[k] += (to[k] - rgb[k]) * amount;
  };
  const pixel = [0, 0, 0, 0];
  // Adds one point of the face to `pixel`, premultiplied; returns whether it lies on an edge, where one sample is too few.
  const shade = (x: number, y: number): boolean => {
    const u = x / FACE;
    const v = y / FACE;
    const d = inside(x, y, edge.corner);
    const worn = within(x, y);
    const cover = clamp(worn * scale + 0.5);
    const shadow = SHADOW * clamp(1 + Math.min(worn, 0) / SHADOW_REACH) ** 1.5;
    pixel[3] += cover + (1 - cover) * shadow;
    if (cover === 0) return shadow > 0;

    // Pips never overlap, so only the nearest one matters at any point.
    let pip: Pip | undefined;
    let nearest = Infinity;
    for (const p of pips) {
      const away = Math.hypot(x - p.x, y - p.y);
      if (away < nearest && away < p.radius * 1.3 + step) [pip, nearest] = [p, away];
    }
    const whole = into(x, y, pip);
    const e = chipped(x, y, whole);
    const level = !shaped && d >= reach + step && e < -step;
    const h = level ? 0 : height(x, y, pip);
    const hx = level ? 0 : (height(x + step, y, pip) - h) / step;
    const hy = level ? 0 : (height(x, y + step, pip) - h) / step;
    const facing = Math.max(0, (-hx * LIGHT[0] - hy * LIGHT[1] + LIGHT[2]) / Math.hypot(hx, hy, 1)) / LIGHT[2];
    const share = sunk(whole, e);
    const dent = share ? clamp((ground(x, y) - h) / depth) : 0;
    // A point is in shadow by as much as the surface on the way to the light stands above the light's path to it.
    let shadowed = 0;
    if (share) {
      for (let k = 1; k <= 3; k++) {
        const reach = (k * depth) / 3;
        shadowed = Math.max(shadowed, height(x + sunX * reach, y + sunY * reach, pip) - h - reach * climb);
      }
      shadowed = clamp(shadowed / (PENUMBRA * depth));
    }
    // The depth of a cut keeps out some of the light from all around, and so do its walls, which hide the sky up to their tops.
    let walled = 0;
    if (share && options.quick) {
      // Only the nearest wall, as seen from this far inside it and this far down.
      const down = depth * share;
      walled = (QUICK_WALLS * down * down) / (down * down + e * e);
    } else if (share) {
      let seen = 0;
      for (const [dx, dy] of AROUND) {
        let rise = 0;
        for (const r of REACHES) rise = Math.max(rise, (height(x + dx * r, y + dy * r, pip) - h) / r);
        seen += 1 / (1 + rise * rise);
      }
      walled = WALLS * (1 - seen / AROUND.length);
    }
    const hidden = 1 - (1 - hollow * Math.sqrt(dent)) * (1 - walled);
    const lit = (1 + (facing - 1) * (facing > 1 ? tool.shine : SHADE)) * (1 - hidden) * (1 - CAST * shadowed);

    // Paint is a coat on the material: it changes the colour and leaves the grain showing.
    let coat = painted ? clamp(e * scale + 0.5) : 0;
    if (coat) coat *= 1 - wornAway(painted?.worn, e, u, v);
    const base = painted?.colour ?? body;
    const detail = sample(inputs.grain, 0, u, v);
    const underL = body[0] + (base[0] - body[0]) * coat;
    const underA = body[1] + (base[1] - body[1]) * coat;
    const underB = body[2] + (base[2] - body[2]) * coat;
    let l = underL + GRAIN_LIMIT * Math.tanh((detail * surface.contrast) / GRAIN_LIMIT);
    let a = underA + sample(inputs.grain, 1, u, v) * surface.tint;
    let b = underB + sample(inputs.grain, 2, u, v) * surface.tint;
    const gleam = tool.sheen
      ? 1 + (0.22 * (1 - (u + v) / 2) + 0.12 * Math.exp(-((u - 0.32) ** 2 + (v - 0.3) ** 2) / 0.035) - 0.14) * tool.sheen
      : 1;
    if (surface.effect === "nacre") {
      const t = (u + v) / 2;
      a += (NACRE[0] * (1 - t) + NACRE[2] * t - body[1]) * (1 - coat);
      b += (NACRE[1] * (1 - t) + NACRE[3] * t - body[2]) * (1 - coat);
      l += 0.08 * Math.exp(-((u - 0.3) ** 2 + (v - 0.3) ** 2) / 0.18);
    }
    if (surface.effect === "patina") {
      const tarnish = noise(u, v, 10, seed + 4);
      const specks = noise(u, v, 48, seed + 5);
      const crust = noise(u, v, 24, seed + 6);
      const hue = noise(u, v, 14, seed + 7);
      l = underL + 0.035 * Math.tanh((detail * 1.2) / 0.035) - 0.035 * Math.max(0, tarnish) - 0.03 * Math.max(0, -specks - 1.6);
      l = l * gleam + 0.06 * Math.exp(-((u - 0.3) ** 2 + (v - 0.3) ** 2) / 0.157);
      const rim = Math.min(u, v, 1 - u, 1 - v);
      const growth = noise(u, v, 12, seed + 8) * 0.9 + noise(u, v, 80, seed + 9) * 0.2 + specks * 0.25 + Math.max(0, 1 - rim * 8) * 1.3;
      const grown = clamp((growth - 0.5) * 0.65) * (0.8 + 0.2 * Math.max(-1, Math.min(1, crust)));
      l += (PATINA[0] + 0.07 * crust - 0.04 * Math.max(0, tarnish) - l) * grown;
      a = underA + (PATINA[1] * (0.75 + 0.35 * Math.max(-1, Math.min(1, hue))) - underA) * grown;
      b = underB + (PATINA[2] + 0.02 * hue - underB) * grown;
    }
    if (surface.effect !== "patina") l *= gleam;
    toRgb(clamp(l), a, b, rgb);
    if (art?.as === "picture" && inputs.art) {
      // A picture is set into the middle of the face, a border of the die's own surface left around its rounded edge.
      const qx = Math.abs(x - FACE / 2) - (INSET / 2 - INSET_CORNER);
      const qy = Math.abs(y - FACE / 2) - (INSET / 2 - INSET_CORNER);
      const within = INSET_CORNER - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0);
      const shown = clamp(within / INSET_EDGE);
      if (shown) {
        const pu = (x - (FACE - INSET) / 2) / INSET;
        const pv = (y - (FACE - INSET) / 2) / INSET;
        for (let c = 0; c < 3; c++) rgb[c] += (sample(inputs.art, c, pu, pv) - rgb[c]) * shown;
      }
    }
    if (look.grime) {
      // Dirt lies in blotches, broken up into specks, and gathers in anything cut into the surface.
      const blotch = 0.55 * noise(u, v, 9, seed + 14) + 0.45 * noise(u, v, 23, seed + 15);
      const speck = noise(u, v, 110, seed + 16);
      blend(ink, clamp(look.grime * (ease((blotch - 0.3) / 1.5) * (0.1 + 0.55 * clamp(0.3 + 0.6 * speck)) + 0.12 * dent)));
    }
    if (look.pips.pigment && dent) {
      // Pigment settles at the bottom of a cut and in against its walls, thinning up them, and lies a little unevenly.
      const tucked = walled / (options.quick ? QUICK_WALLS : WALLS);
      const patchy = 0.85 + 0.15 * noise(u, v, 20, seed + 27);
      blend(ink, clamp(look.pips.pigment * dent ** 1.5 * (0.6 + 0.4 * tucked) * patchy));
    }
    if (surface.worn) blend(bare, wornAway(surface.worn, d, u, v));
    for (let c = 0; c < 3; c++) rgb[c] = Math.min(1, rgb[c] * lit);
    // A halo behind the face lights its very edge.
    if (rim) blend(rim.colour, rim.strength * (1 - clamp((Math.max(0, worn) - 1) / 1.5)));
    pixel[0] += rgb[0] * cover;
    pixel[1] += rgb[1] * cover;
    pixel[2] += rgb[2] * cover;
    return cover < 1 || Math.abs(e) * scale < 1.5;
  };

  const out = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      pixel.fill(0);
      let taken = 1;
      if (shade((px + 0.5) / scale, (py + 0.5) / scale)) {
        pixel.fill(0);
        taken = 0;
        for (let sy = 0; sy < 2; sy++)
          for (let sx = 0; sx < 2; sx++, taken++) shade((px + sx / 2 + 0.25) / scale, (py + sy / 2 + 0.25) / scale);
      }
      const i = (py * size + px) * 4;
      if (pixel[3] > 0) {
        out[i] = Math.round((255 * pixel[0]) / pixel[3]);
        out[i + 1] = Math.round((255 * pixel[1]) / pixel[3]);
        out[i + 2] = Math.round((255 * pixel[2]) / pixel[3]);
        out[i + 3] = Math.round((255 * pixel[3]) / taken);
      }
    }
  }
  return out;
}
