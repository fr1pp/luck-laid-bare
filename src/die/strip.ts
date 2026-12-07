import { toLab, toRgb } from "./colour.ts";
import { drawFace, FACE, type FaceInputs, inside } from "./face.ts";
import type { Look } from "./look.ts";
import { stream } from "./noise.ts";
import { both, box, capsule, either, filled, outline, type Shape, stroke } from "./shape.ts";

/** What a strip shows beside its faces. */
export interface Preset {
  label: "percent" | "bars" | "tallies" | "none";
  /** Share of its size a face loses at 0%. */
  shrink: number;
  /** A halo on the likeliest faces. */
  glow: boolean;
  /** Faces that can't be rolled are greyed. */
  greyZero: boolean;
}

export const PRESETS = {
  percentages: { label: "percent", shrink: 0, glow: true, greyZero: true },
  bars: { label: "bars", shrink: 0, glow: true, greyZero: true },
  tallies: { label: "tallies", shrink: 0, glow: false, greyZero: false },
  sizes: { label: "none", shrink: 0.33, glow: false, greyZero: true },
  sizes_glow: { label: "none", shrink: 0.33, glow: true, greyZero: true },
} satisfies Record<string, Preset>;

export interface Die {
  name: string;
  icon: string;
  /** The game's value for each of the six sides: 0 to 5 for one pip to six, 6 for the devil's head. */
  values: number[];
  weights: number[];
}

/** The chance of each side, in percent. */
export function odds(die: Die): number[] {
  const total = die.weights.reduce((sum, w) => sum + w, 0);
  return die.weights.map((w) => (100 * w) / total);
}

/** The digits and the percent sign: each one's advance in ems and its outline as SVG path data in ems, y down from the baseline. */
export type Glyphs = Record<string, { advance: number; path: string }>;

type Rgb = readonly [number, number, number];
const WHITE: Rgb = [1, 1, 1];
const BLUE: Rgb = [0x66 / 255, 0xbf / 255, 1];
const CHALK: Rgb = [0xe9 / 255, 0xe2 / 255, 0xcf / 255];
const BLACK: Rgb = [0, 0, 0];

// Room around the faces for the halo, and below them for a label.
const MARGIN = 11;
const HALO = 5.5;
const RIM_TINT = 0.35;
// Where a mark under a face starts, just below the face's bottom edge.
const MARK_TOP = 62.5;
const DIGIT = 27;
const PERCENT = 16;
const BASELINE = 67;
// How far the widest percentage hangs past its face.
const HANG = 15;

/** A strip's size, the distance from one face to the next and the room left around the faces, in the game's pixels. */
export function geometry(preset: Preset): { width: number; height: number; pitch: number; margin: number } {
  const pitch = FACE + (preset.label === "percent" ? HANG : MARGIN);
  return { width: MARGIN + 6 * pitch, height: preset.label === "tallies" ? 93 : 86, pitch, margin: MARGIN };
}

interface Part {
  shape: Shape;
  colour: Rgb;
  opacity: number;
}

interface Label {
  parts: Part[];
  /** How far around the label the face is cut away, so the label reads against it. */
  clearance: number;
  /** A box nothing of the label or its clearance lies outside: left, top, right, bottom. */
  bounds: readonly [number, number, number, number];
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  const from = toLab(a[0], a[1], a[2]);
  const to = toLab(b[0], b[1], b[2]);
  const out = [0, 0, 0];
  toRgb(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t, out);
  return [out[0], out[1], out[2]];
}

function percent(chance: number, colour: Rgb, glyphs: Glyphs): Label {
  // Halves round up, as the game's own percentages do.
  const sized: [string, number][] = [...[...String(Math.floor(chance + 0.5))].map((c): [string, number] => [c, DIGIT]), ["%", PERCENT]];
  const left = FACE + HANG - sized.reduce((sum, [c, size]) => sum + glyphs[c].advance * size, 0);
  let x = left;
  const shapes = sized.map(([c, size]) => {
    const shape = filled(outline(glyphs[c].path, size, x, BASELINE));
    x += glyphs[c].advance * size;
    return shape;
  });
  return {
    parts: [{ shape: either(shapes), colour, opacity: 1 }],
    clearance: 2.4,
    bounds: [left - 4, BASELINE - DIGIT, FACE + HANG + 4, BASELINE + 8],
  };
}

function bar(chance: number, colour: Rgb): Label {
  const width = FACE * 0.7;
  const height = 4;
  const left = (FACE - width) / 2;
  const top = MARK_TOP + 2.75;
  const track = capsule(left, top, width, height);
  const fair = left + width / 6;
  const parts: Part[] = [{ shape: track, colour: WHITE, opacity: 0.15 }];
  if (chance) parts.push({ shape: both(track, box(-Infinity, -Infinity, left + (width * chance) / 100, Infinity)), colour, opacity: 1 });
  parts.push({ shape: box(fair - 0.5, top - 1, fair + 0.5, top + height + 1), colour: BLACK, opacity: 0.7 });
  return { parts, clearance: 0.3, bounds: [left - 2, top - 3, left + width + 2, top + height + 3] };
}

// One chalk stroke for every six percent, each fifth struck across the four before it.
function tally(chance: number, seed: number): Label {
  const LENGTH = 13;
  const SPACING = 5;
  const next = stream(seed);
  const jitter = (amount: number) => (next() * 2 - 1) * amount;
  const lean = (6 * Math.PI) / 180;
  const top = MARK_TOP + 2.75;
  const shapes: Shape[] = [];
  let x = 7.5;
  let start = x;
  for (let n = 0; n < Math.round(chance / 6); n++) {
    if (n % 5 === 4) {
      const [y0, y1] = [0.8, 0.2].map((share) => top + LENGTH * (share + jitter(0.08)));
      shapes.push(stroke(start - SPACING * 0.6, y0, x - SPACING * 0.4 + Math.sin(lean) * LENGTH, y1, 2, 0.5, jitter(0.5)));
      x += 4;
      start = x;
      continue;
    }
    const angle = lean + jitter((5 * Math.PI) / 180);
    const length = LENGTH * (1 + jitter(0.12));
    const x0 = x + jitter(0.3);
    const y0 = top + jitter(0.4);
    shapes.push(stroke(x0, y0, x0 + Math.sin(angle) * length, y0 + Math.cos(angle) * length, 2, 0.5, jitter(0.5)));
    x += SPACING;
  }
  return {
    parts: shapes.length ? [{ shape: either(shapes), colour: CHALK, opacity: 1 }] : [],
    clearance: 0.3,
    bounds: [0, top - 3, x + 8, top + LENGTH + 6],
  };
}

function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

// The area under a bell curve of spread 1 to the left of `x`.
function bell(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) * Math.SQRT1_2);
  const tail = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp((-x * x) / 2);
  return x < 0 ? tail / 2 : 1 - tail / 2;
}

/** One place in a strip: a side of a die, drawn in a look. */
export interface Slot {
  die: Die;
  side: number;
  look: Look;
  inputs: FaceInputs;
}

/** A die's six sides as the slots of its strip. `inputs` gives what each side's face is drawn from. */
export function slotsOf(die: Die, look: Look, inputs: FaceInputs[]): Slot[] {
  return die.values.map((_, side) => ({ die, side, look, inputs: inputs[side] }));
}

/**
 * Draws faces in a row, each with the odds of its side on its own die, `scale` pixels to each of
 * the game's, as straight-alpha RGBA.
 */
export function drawStrip(
  slots: Slot[],
  preset: Preset,
  glyphs: Glyphs,
  scale = 1,
): { width: number; height: number; channels: 4; data: Uint8Array } {
  const at = geometry(preset);
  const width = Math.round(at.width * scale);
  const height = Math.round(at.height * scale);
  // Premultiplied.
  const canvas = new Float32Array(width * height * 4);
  const fair = 100 / 6;

  slots.forEach(({ die, side, look, inputs }, slot) => {
    const chances = odds(die);
    const chance = chances[side];
    const most = Math.max(...chances);
    const seed = hash(die.icon);
    const corner = look.edge.corner;
    const left = MARGIN + slot * at.pitch;
    const size = 1 - (preset.shrink * (most - chance)) / most;
    const lit = preset.glow && chance === most && most > fair;
    const lead = chance > fair ? (chance - fair) / (most - fair) : 0;
    const colour = mix(WHITE, BLUE, lead);
    const label: Label =
      preset.label === "percent"
        ? percent(chance, colour, glyphs)
        : preset.label === "bars"
          ? bar(chance, colour)
          : preset.label === "tallies"
            ? tally(chance, hash(`${die.name}:${side}`))
            : { parts: [], clearance: 0, bounds: [0, 0, 0, 0] };
    const mark = either(label.parts.map((part) => part.shape));

    const pixels = Math.round(FACE * size * scale);
    const face = drawFace(
      look,
      die.values[side],
      seed + die.values[side] * 31,
      inputs,
      pixels,
      lit ? { colour: BLUE, strength: RIM_TINT } : undefined,
    );
    const faceLeft = Math.round((left + (FACE * (1 - size)) / 2) * scale);
    const faceTop = Math.round((MARGIN + (FACE * (1 - size)) / 2) * scale);

    const x0 = Math.max(0, Math.floor((left - MARGIN) * scale));
    const x1 = Math.min(width, Math.ceil((left + at.pitch) * scale));
    for (let py = 0; py < height; py++) {
      for (let px = x0; px < x1; px++) {
        // The point in the face's own pixels, whatever size the face is drawn.
        const x = (px + 0.5) / scale - left;
        const y = (py + 0.5) / scale - MARGIN;
        const fx = (x - FACE / 2) / size + FACE / 2;
        const fy = (y - FACE / 2) / size + FACE / 2;
        const i = (py * width + px) * 4;
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        const d = lit ? inside(fx, fy, corner) * size : 0;
        if (lit) {
          a = bell(d / HALO);
          [r, g, b] = [BLUE[0] * a, BLUE[1] * a, BLUE[2] * a];
        }
        const u = px - faceLeft;
        const v = py - faceTop;
        if (u >= 0 && v >= 0 && u < pixels && v < pixels) {
          const f = (v * pixels + u) * 4;
          const cover = face[f + 3] / 255;
          let fr = face[f] / 255;
          let fg = face[f + 1] / 255;
          let fb = face[f + 2] / 255;
          if (preset.greyZero && chance === 0) {
            const luma = 0.2126 * fr + 0.7152 * fg + 0.0722 * fb;
            [fr, fg, fb] = [fr, fg, fb].map((c) => (luma * 0.8 + c * 0.2) * 0.55);
          }
          r = fr * cover + r * (1 - cover);
          g = fg * cover + g * (1 - cover);
          b = fb * cover + b * (1 - cover);
          a = cover + a * (1 - cover);
        }
        if (label.parts.length && x >= label.bounds[0] && y >= label.bounds[1] && x <= label.bounds[2] && y <= label.bounds[3]) {
          const keep = 1 - Math.min(1, Math.max(0, (mark(x, y) + label.clearance) * scale + 0.5));
          [r, g, b, a] = [r * keep, g * keep, b * keep, a * keep];
          for (const part of label.parts) {
            const ink = part.opacity * Math.min(1, Math.max(0, part.shape(x, y) * scale + 0.5));
            r = part.colour[0] * ink + r * (1 - ink);
            g = part.colour[1] * ink + g * (1 - ink);
            b = part.colour[2] * ink + b * (1 - ink);
            a = ink + a * (1 - ink);
          }
        }
        // Neighbouring slots share the columns where one's halo or label reaches the other.
        canvas[i] = r + canvas[i] * (1 - a);
        canvas[i + 1] = g + canvas[i + 1] * (1 - a);
        canvas[i + 2] = b + canvas[i + 2] * (1 - a);
        canvas[i + 3] = a + canvas[i + 3] * (1 - a);
      }
    }
  });

  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < canvas.length; i += 4) {
    const a = canvas[i + 3];
    if (a <= 0) continue;
    data[i] = Math.round((255 * canvas[i]) / a);
    data[i + 1] = Math.round((255 * canvas[i + 1]) / a);
    data[i + 2] = Math.round((255 * canvas[i + 2]) / a);
    data[i + 3] = Math.round(255 * Math.min(1, a));
  }
  return { width, height, channels: 4, data };
}
