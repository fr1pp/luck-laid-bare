import { mix, type Rgb } from "./colour.ts";
import { BRIGHTNESS, EDGE, type Face, inside, LIGHT, SIZE } from "./face.ts";
import { Random, seedOf } from "./random.ts";
import { type Bitmap, bitmap, blur, fillPolygon, rint, toByte } from "./raster.ts";

const FACE = 64;
/** Width of the description field, in the UI's units. */
export const IMG_WIDTH = 661;
// Width of the strip on a 1440p screen, in pixels.
const SCREEN_WIDTH = 401;
const EDGE_SAMPLES = 4;
const LABEL_SAMPLES = 8;
const BLUE: Rgb = [0x66, 0xbf, 0xff];
const WHITE: Rgb = [255, 255, 255];
const CHALK: Rgb = [0xe9, 0xe2, 0xcf];
const INK: Rgb = [12, 16, 24];
const BLACK: Rgb = [0, 0, 0];
const BASELINE = 67;
const MARK_TOP = FACE - EDGE[1] + 3;

/** A closed outline as x, y pairs. */
export type Contour = number[];

/** A character's outlines and advance in ems, y down from the baseline. */
export interface Glyph {
  advance: number;
  contours: Contour[];
}

/** The characters labels are written in: the digits and the percent sign. */
export type Glyphs = Record<string, Glyph>;

interface Part {
  colour: Rgb;
  opacity: number;
  contours: Contour[];
}

export interface Preset {
  label: "percent" | "bars" | "tally" | "none";
  labelColour: "white_to_blue" | "chalk";
  /** Screen pixels cut from the face around its label. */
  knockout: number;
  /** Pixels of dark edge under each label, so light labels read on white. */
  outline: number;
  outlineOpacity: number;
  /** Share of the outline's ink behind a bar's track. */
  trackBacking: number;
  glow: boolean;
  glowRadius: number;
  rimTint: number;
  tintWidth: number;
  tintFade: number;
  /** Share of its size a face would lose at 0%. */
  shrink: number;
  greyZero: boolean;
  zeroDesaturate: number;
  zeroDarken: number;

  feather: number;
  shadowOpacity: number;
  shadowReach: number;
  bevelHighlight: number;
  bevelShade: number;
  bevelPerCorner: number;

  digitSize: number;
  percentSize: number;
  /** Share of the widest label that hangs past the face. */
  hang: number;

  tallyDown: number;
  tallyNudge: number;
  /** Percent per stroke. */
  tallyStep: number;
  tallyLength: number;
  tallyWidth: number;
  tallySpacing: number;
  tallyGroupGap: number;
  tallyLean: number;
  tallyAngleJitter: number;
  tallyLengthJitter: number;
  tallyWobble: number;
  tallyTaper: number;

  barDown: number;
  barWidth: number;
  barHeight: number;
  barTrack: number;
}

const DEFAULTS: Omit<Preset, "label"> = {
  labelColour: "white_to_blue",
  knockout: 0.0,
  outline: 0.0,
  outlineOpacity: 0.5,
  trackBacking: 0.3,
  glow: true,
  glowRadius: 5.5,
  rimTint: 0.35,
  tintWidth: 1.0,
  tintFade: 1.5,
  shrink: 0.0,
  greyZero: true,
  zeroDesaturate: 0.8,
  zeroDarken: 0.45,
  feather: 1.0,
  shadowOpacity: 0.35,
  shadowReach: 1.5,
  bevelHighlight: 0.8,
  bevelShade: 0.2,
  bevelPerCorner: 0.5,
  digitSize: 27,
  percentSize: 16,
  hang: 1 / 3,
  tallyDown: 0.0,
  tallyNudge: 0.0,
  tallyStep: 6.0,
  tallyLength: 13.0,
  tallyWidth: 2.0,
  tallySpacing: 5.0,
  tallyGroupGap: 4.0,
  tallyLean: 6.0,
  tallyAngleJitter: 5.0,
  tallyLengthJitter: 0.12,
  tallyWobble: 0.5,
  tallyTaper: 0.5,
  barDown: 0.0,
  barWidth: 0.7,
  barHeight: 4.0,
  barTrack: 0.15,
};

export function preset(settings: Partial<Preset> & Pick<Preset, "label">): Preset {
  return { ...DEFAULTS, ...settings };
}

export interface Die {
  name: string;
  title: string;
  icon: string;
  ui_info: string;
  /** The value of each of the six sides: 0 to 5 for one pip to six, 6 for the devil's head. */
  values: number[];
  weights: number[];
}

/** One face of a strip: side `side` of `die`, drawn as `face`. */
export interface Slot {
  die: Die;
  side: number;
  face: Face;
}

const total = (die: Die) => die.weights.reduce((sum, w) => sum + w, 0);

/** The chance of each side, in percent. */
export function odds(die: Die): number[] {
  const sum = total(die);
  return die.weights.map((w) => (100 * w) / sum);
}

/** The chance of each side to the nearest percent, halves rounding up. */
export function percentages(die: Die): string[] {
  const sum = total(die);
  return die.weights.map((w) => String(Math.floor((200 * w + sum) / (2 * sum))));
}

function leads(die: Die): number[] {
  const fair = 100 / 6;
  const most = Math.max(...odds(die));
  return odds(die).map((x) => (x > fair ? (x - fair) / (most - fair) : 0));
}

function sized(text: string, p: Preset): [string, number][] {
  return [...[...text].map((c): [string, number] => [c, p.digitSize]), ["%", p.percentSize]];
}

function textWidth(text: string, p: Preset, glyphs: Glyphs): number {
  return sized(text, p).reduce((sum, [c, size]) => sum + glyphs[c].advance * size, 0);
}

function percentLabel(text: string, p: Preset, hang: number, glyphs: Glyphs): Contour[] {
  const contours: Contour[] = [];
  let x = FACE + hang - textWidth(text, p, glyphs);
  for (const [c, size] of sized(text, p)) {
    for (const contour of glyphs[c].contours) contours.push(contour.map((v, i) => (i % 2 ? BASELINE + v * size : x + v * size)));
    x += glyphs[c].advance * size;
  }
  return contours;
}

// A chalk stroke: a slightly bowed line that tapers, with round ends.
function stroke(x0: number, y0: number, x1: number, y1: number, p: Preset, bow: number): Contour {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const nx = (y0 - y1) / length;
  const ny = (x1 - x0) / length;
  const cx = (x0 + x1) / 2 + nx * bow * 2;
  const cy = (y0 + y1) / 2 + ny * bow * 2;
  const angle = Math.atan2(ny, nx);
  const half = (t: number) => (p.tallyWidth / 2) * (1 - p.tallyTaper * t);
  const side = (t: number, sign: number) => [
    (1 - t) ** 2 * x0 + 2 * (1 - t) * t * cx + t * t * x1 + sign * nx * half(t),
    (1 - t) ** 2 * y0 + 2 * (1 - t) * t * cy + t * t * y1 + sign * ny * half(t),
  ];
  const cap = (x: number, y: number, r: number, start: number) =>
    Array.from({ length: 7 }, (_, k) => [x + r * Math.cos(start - (Math.PI * k) / 6), y + r * Math.sin(start - (Math.PI * k) / 6)]);
  const steps = Array.from({ length: 9 }, (_, k) => k / 8);
  const left = steps.map((t) => side(t, 1));
  const right = steps.toReversed().map((t) => side(t, -1));
  return [...left, ...cap(x1, y1, half(1), angle), ...right, ...cap(x0, y0, half(0), angle - Math.PI)].flat();
}

function tallyLabel(die: Die, i: number, p: Preset): Contour[] {
  const rng = new Random(seedOf(`${die.name}:${i}`));
  const count = rint(odds(die)[i] / p.tallyStep);
  const top = MARK_TOP + p.tallyDown;
  const lean = (p.tallyLean * Math.PI) / 180;
  const contours: Contour[] = [];
  let x = EDGE[0] + p.tallyNudge;
  let start = x;
  const jitter = (amount: number) => rng.uniform(-amount, amount);
  for (let n = 0; n < count; n++) {
    if (n % 5 === 4) {
      const x0 = start - p.tallySpacing * 0.6;
      const x1 = x - p.tallySpacing * 0.4 + Math.sin(lean) * p.tallyLength;
      const y0 = top + p.tallyLength * (0.8 + jitter(0.08));
      const y1 = top + p.tallyLength * (0.2 + jitter(0.08));
      contours.push(stroke(x0, y0, x1, y1, p, jitter(p.tallyWobble)));
      x += p.tallyGroupGap;
      start = x;
      continue;
    }
    const angle = lean + jitter((p.tallyAngleJitter * Math.PI) / 180);
    const length = p.tallyLength * (1 + jitter(p.tallyLengthJitter));
    const x0 = x + jitter(0.3);
    const y0 = top + jitter(0.4);
    contours.push(stroke(x0, y0, x0 + Math.sin(angle) * length, y0 + Math.cos(angle) * length, p, jitter(p.tallyWobble)));
    x += p.tallySpacing;
  }
  return contours;
}

function barLabel(chance: number, p: Preset, ink: Rgb): Part[] {
  const width = FACE * p.barWidth;
  const height = p.barHeight;
  const x = (FACE - width) / 2;
  const y = MARK_TOP + p.barDown;
  const r = height / 2;
  const track: Contour = [];
  for (const [cx, start] of [
    [x + width - r, -90],
    [x + width - r, 0],
    [x + r, 90],
    [x + r, 180],
  ]) {
    for (let k = 0; k < 5; k++) {
      const turn = ((start + 22.5 * k) * Math.PI) / 180;
      track.push(cx + r * Math.cos(turn), y + r + r * Math.sin(turn));
    }
  }
  const end = x + (width * chance) / 100;
  const fair = x + width / 6;
  // Outlined bars keep the tick inside the track, where the outline would otherwise frame its overhang.
  const over = p.outline ? 0 : 1;
  const notch = [fair - 0.5, y - over, fair + 0.5, y - over, fair + 0.5, y + height + over, fair - 0.5, y + height + over];
  const fill = track.map((v, i) => (i % 2 ? v : Math.min(v, end)));
  return [
    { colour: WHITE, opacity: p.barTrack, contours: [track] },
    ...(chance ? [{ colour: ink, opacity: 1, contours: [fill] }] : []),
    { colour: BLACK, opacity: 0.7, contours: [notch] },
  ];
}

function label(die: Die, i: number, p: Preset, hang: number, glyphs: Glyphs): Part[] {
  let ink: Rgb;
  if (p.labelColour === "chalk") ink = CHALK;
  else if (p.labelColour === "white_to_blue") ink = mix(WHITE, BLUE, leads(die)[i]);
  else throw new Error(`unknown label colour ${p.labelColour}`);
  switch (p.label) {
    case "percent":
      return [{ colour: ink, opacity: 1, contours: percentLabel(percentages(die)[i], p, hang, glyphs) }];
    case "tally":
      return [{ colour: ink, opacity: 1, contours: tallyLabel(die, i, p) }];
    case "bars":
      return barLabel(odds(die)[i], p, ink);
    case "none":
      return [];
    default:
      throw new Error(`unknown label ${p.label}`);
  }
}

/** Where a strip's faces sit, in the game's pixels. Every die of a preset shares one layout. */
export interface Layout {
  width: number;
  height: number;
  left: number;
  top: number;
  pitch: number;
  hang: number;
}

/** The height a strip is shown at in the description field, in the UI's units. */
export function imgHeight(at: Layout): number {
  return rint((IMG_WIDTH * at.height) / at.width);
}

/** The layout that fits every die's labels. */
export function layout(dice: Die[], p: Preset, glyphs: Glyphs): Layout {
  const glow = Math.ceil(2 * p.glowRadius);
  const hang = rint(p.hang * Math.max(...dice.flatMap((d) => percentages(d).map((t) => textWidth(t, p, glyphs)))));
  let right = FACE;
  let bottom = FACE;
  for (const die of dice) {
    for (let i = 0; i < 6; i++) {
      for (const part of label(die, i, p, hang, glyphs)) {
        for (const contour of part.contours) {
          for (let k = 0; k < contour.length; k += 2) {
            right = Math.max(right, contour[k]);
            bottom = Math.max(bottom, contour[k + 1]);
          }
        }
      }
    }
  }
  const gap = Math.max(glow, Math.ceil(right - FACE) + 1);
  const height = glow + Math.max(FACE + glow, Math.ceil(bottom) + 1);
  return { width: glow + 6 * (FACE + gap), height, left: glow, top: glow, pitch: FACE + gap, hang };
}

/**
 * How much of each pixel the outlines cover, grown outwards by `grow`. Outlines wound opposite ways
 * cut holes in each other. `zoom` scales the outlines up onto a `width` x `height` image.
 */
export function coverage(contours: Contour[], dx: number, dy: number, width: number, height: number, grow = 0, zoom = 1): Float64Array {
  const out = new Float64Array(width * height);
  const n = LABEL_SAMPLES;
  const k = zoom * n;
  const r = grow * k;
  const reach = Math.ceil(r);
  // Sample centres sit half a sample in from each pixel's edge.
  const moved = contours.map((contour) => contour.map((v, i) => (v + (i % 2 ? dy : dx)) * k - 0.5));
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const points of moved) {
    for (let i = 0; i < points.length; i += 2) {
      x0 = Math.min(x0, points[i]);
      x1 = Math.max(x1, points[i]);
      y0 = Math.min(y0, points[i + 1]);
      y1 = Math.max(y1, points[i + 1]);
    }
  }
  const left = Math.max(0, Math.floor((x0 - reach - 1) / n));
  const top = Math.max(0, Math.floor((y0 - reach - 1) / n));
  const columns = Math.min(width, Math.floor((x1 + reach + 1) / n) + 1) - left;
  const rows = Math.min(height, Math.floor((y1 + reach + 1) / n) + 1) - top;
  if (!(columns > 0 && rows > 0)) return out;
  const winding = new Int8Array(columns * n * rows * n);
  const filled = bitmap(columns * n, rows * n);
  const stroked = bitmap(columns * n, rows * n);
  for (const points of moved) {
    const local = points.map((v, i) => v - (i % 2 ? top : left) * n);
    let area = 0;
    for (let i = 0; i < local.length; i += 2) {
      const j = (i + 2) % local.length;
      area += local[i] * local[j + 1] - local[j] * local[i + 1];
    }
    filled.data.fill(0);
    fillPolygon(filled, local, 1);
    const sign = area > 0 ? 1 : -1;
    for (let i = 0; i < winding.length; i++) if (filled.data[i]) winding[i] += sign;
    if (r) for (let i = 0; i < local.length; i += 2) thicken(stroked, local, i, rint(2 * r), r);
  }
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      let count = 0;
      for (let sy = 0; sy < n; sy++) {
        const at = ((y * n + sy) * columns + x) * n;
        for (let sx = 0; sx < n; sx++) if (winding[at + sx] || stroked.data[at + sx]) count++;
      }
      out[(top + y) * width + left + x] = count / (n * n);
    }
  }
  return out;
}

// Thickens the outline at point `i`: a disc of radius `r` there, and a bar `width` across along the
// segment to the next point. Both snap to whole samples, as the outline's fill does.
function thicken(stroked: Bitmap, points: number[], i: number, width: number, r: number): void {
  const j = (i + 2) % points.length;
  const [left, top, right, bottom] = [points[i] - r, points[i + 1] - r, points[i] + r, points[i + 1] + r].map(Math.trunc);
  const rx = (right - left + 1) / 2;
  const ry = (bottom - top + 1) / 2;
  for (let y = Math.max(0, top); y <= Math.min(stroked.height - 1, bottom); y++) {
    for (let x = Math.max(0, left); x <= Math.min(stroked.width - 1, right); x++) {
      if (((x - (left + right) / 2) / rx) ** 2 + ((y - (top + bottom) / 2) / ry) ** 2 <= 1) stroked.data[y * stroked.width + x] = 1;
    }
  }
  const [ax, ay, bx, by] = [points[i], points[i + 1], points[j], points[j + 1]].map(Math.trunc);
  const length = Math.hypot(bx - ax, by - ay);
  if (!length) return;
  const dx = Math.round(((width - 1) / 2 / length) * (by - ay));
  const dy = Math.round(((width - 1) / 2 / length) * (bx - ax));
  fillPolygon(stroked, [ax - dx, ay + dy, bx - dx, by + dy, bx + dx, by - dy, ax + dx, ay - dy], 1);
}

/** Premultiplied RGBA floats over part of a strip's width. */
interface Layer {
  left: number;
  width: number;
  data: Float64Array;
}

function faceLayer(face: Face, p: Preset, at: Layout, slot: number, scale: number, glowing: boolean, zoom: number): Layer {
  const n = EDGE_SAMPLES;
  const height = rint(at.height * zoom);
  const start = Math.floor((at.left + slot * at.pitch - Math.floor((at.pitch - FACE) / 2)) * zoom);
  const span = Math.ceil(at.pitch * zoom);
  const data = new Float64Array(height * span * 4);
  const { corner, wear } = face.look;
  const { surface, edgeNoise } = face;
  const [lx, ly, lz] = LIGHT;
  const bevelWidth = Math.max(1.5, corner * p.bevelPerCorner);
  const centre = at.left + slot * at.pitch + FACE / 2;
  const last = SIZE - 1;
  const share = 1 / (n * n);
  const colour = [0, 0, 0];
  // Further than this outside the edge, neither the worn edge nor its shadow reaches.
  let roughest = 0;
  for (let i = 0; i < edgeNoise.length; i++) roughest = Math.max(roughest, Math.abs(edgeNoise[i]));
  const margin = wear * roughest + Math.max(p.shadowReach, p.feather / 2);
  for (let sy = 0; sy < height * n; sy++) {
    const y = ((sy + 0.5) / n / zoom - at.top - FACE / 2) / scale + FACE / 2;
    if (y < EDGE[1] - margin || y > EDGE[3] + margin) continue;
    for (let sx = 0; sx < span * n; sx++) {
      const x = (((sx + 0.5) / n + start) / zoom - centre) / scale + FACE / 2;
      if (x < EDGE[0] - margin || x > EDGE[2] + margin) continue;
      const depth = inside(x, y, corner);
      // Drawn larger than the game draws it, the art is interpolated rather than stepped.
      let u0 = Math.trunc(Math.min(Math.max(2 * x, 0), last));
      let v0 = Math.trunc(Math.min(Math.max(2 * y, 0), last));
      let fu = 0;
      let fv = 0;
      if (zoom !== 1) {
        const u = Math.min(Math.max(2 * x - 0.5, 0), last);
        const v = Math.min(Math.max(2 * y - 0.5, 0), last);
        u0 = Math.min(Math.trunc(u), last - 1);
        v0 = Math.min(Math.trunc(v), last - 1);
        fu = u - u0;
        fv = v - v0;
      }
      const at00 = v0 * SIZE + u0;
      const sample = (values: Float64Array, stride: number, k: number) => {
        const i = at00 * stride + k;
        if (zoom === 1) return values[i];
        const upper = values[i] * (1 - fu) + values[i + stride] * fu;
        const lower = values[i + SIZE * stride] * (1 - fu) + values[i + (SIZE + 1) * stride] * fu;
        return upper * (1 - fv) + lower * fv;
      };
      const worn = depth + wear * sample(edgeNoise, 1, 0);
      const cover = Math.min(Math.max(worn / p.feather + 0.5, 0), 1);
      const shadow = p.shadowOpacity * Math.min(Math.max(1 + Math.min(worn, 0) / p.shadowReach, 0), 1) ** 1.5;
      if (cover === 0 && shadow === 0) continue;
      const to = (Math.trunc(sy / n) * span + Math.trunc(sx / n)) * 4;
      data[to + 3] += (cover + (1 - cover) * shadow) * share;
      if (cover === 0) continue;
      let bevel = 1;
      if (depth > 0 && depth < bevelWidth) {
        const gx = inside(x + 0.5, y, corner) - inside(x - 0.5, y, corner);
        const gy = inside(x, y + 0.5, corner) - inside(x, y - 0.5, corner);
        const steep = Math.max(Math.sqrt(gx * gx + gy * gy), 1e-9);
        const tilt = Math.sqrt(Math.max(0, 1 - (depth / bevelWidth) ** 2));
        const shade = Math.max(0, (-(gx * lx + gy * ly) / steep) * tilt + Math.sqrt(1 - tilt ** 2) * lz) / lz;
        bevel = 1 + (shade - 1) * (shade > 1 ? p.bevelHighlight : p.bevelShade);
      }
      for (let k = 0; k < 3; k++) colour[k] = Math.min(1, (sample(surface, 3, k) / 255) * (bevel * BRIGHTNESS));
      if (glowing) {
        const tint = p.rimTint * (1 - Math.min(Math.max((Math.max(0, worn) - p.tintWidth) / p.tintFade, 0), 1));
        for (let k = 0; k < 3; k++) colour[k] = colour[k] * (1 - tint) + (BLUE[k] / 255) * tint;
      }
      for (let k = 0; k < 3; k++) data[to + k] += colour[k] * cover * share;
    }
  }
  return { left: start, width: span, data };
}

function greyOut(layer: Layer, p: Preset): void {
  const d = layer.data;
  for (let i = 0; i < d.length; i += 4) {
    const luma = d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722;
    for (let k = 0; k < 3; k++) d[i + k] = (luma * p.zeroDesaturate + d[i + k] * (1 - p.zeroDesaturate)) * (1 - p.zeroDarken);
  }
}

class Canvas {
  readonly data: Float64Array;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Float64Array(width * height * 4);
  }

  /** Lays a layer over the canvas, less what `cut` covers. */
  layer(layer: Layer, cut: Float64Array): void {
    for (let y = 0; y < this.height; y++) {
      for (let x = Math.max(0, -layer.left); x < Math.min(layer.width, this.width - layer.left); x++) {
        const from = (y * layer.width + x) * 4;
        const pixel = y * this.width + layer.left + x;
        const keep = 1 - cut[pixel];
        const under = 1 - layer.data[from + 3] * keep;
        for (let k = 0; k < 4; k++) this.data[pixel * 4 + k] = layer.data[from + k] * keep + this.data[pixel * 4 + k] * under;
      }
    }
  }

  /** Lays a colour over the canvas where `alpha` says. */
  ink(colour: Rgb, alpha: Float64Array, opacity = 1): void {
    for (let pixel = 0; pixel < alpha.length; pixel++) {
      const a = alpha[pixel] * opacity;
      if (a === 0) continue;
      for (let k = 0; k < 3; k++) this.data[pixel * 4 + k] = (a * colour[k]) / 255 + this.data[pixel * 4 + k] * (1 - a);
      this.data[pixel * 4 + 3] = a + this.data[pixel * 4 + 3] * (1 - a);
    }
  }

  erase(cut: Float64Array): void {
    for (let pixel = 0; pixel < cut.length; pixel++) {
      if (cut[pixel]) for (let k = 0; k < 4; k++) this.data[pixel * 4 + k] *= 1 - cut[pixel];
    }
  }

  /** Straight-alpha RGBA bytes. */
  bitmap(): Bitmap {
    const out = bitmap(this.width, this.height, 4);
    for (let i = 0; i < this.data.length; i += 4) {
      const alpha = this.data[i + 3];
      for (let k = 0; k < 3; k++) out.data[i + k] = alpha > 0 ? toByte((this.data[i + k] / alpha) * 255) : 0;
      out.data[i + 3] = toByte(alpha * 255);
    }
    return out;
  }
}

// The blue halo around the lit faces: their joint silhouette, blurred.
function glow(layers: Layer[], p: Preset, width: number, height: number, zoom: number): Float64Array {
  const radius = p.glowRadius * zoom;
  const room = Math.ceil(3 * radius);
  const padded = bitmap(width + 2 * room, height + 2 * room);
  const alpha = new Float64Array(width * height);
  for (const layer of layers) {
    for (let y = 0; y < height; y++) {
      for (let x = Math.max(0, -layer.left); x < Math.min(layer.width, width - layer.left); x++) {
        const pixel = y * width + layer.left + x;
        alpha[pixel] += layer.data[(y * layer.width + x) * 4 + 3] * (1 - alpha[pixel]);
      }
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) padded.data[(y + room) * padded.width + x + room] = toByte(alpha[y * width + x] * 255);
  }
  const soft = blur(padded, radius);
  return alpha.map((_, pixel) => soft.data[(Math.trunc(pixel / width) + room) * padded.width + (pixel % width) + room] / 255);
}

/**
 * Draws faces side by side with their labels, as straight-alpha RGBA. `zoom` draws the same strip
 * at a higher resolution: the layout stays in the game's pixels, only the output grows.
 */
export function renderStrip(slots: Slot[], p: Preset, at: Layout, glyphs: Glyphs, zoom = 1): Bitmap {
  const width = rint(at.width * zoom);
  const height = rint(at.height * zoom);
  const knockout = (p.knockout * at.width) / SCREEN_WIDTH;
  const faces: { layer: Layer; cut: Float64Array; lit: boolean }[] = [];
  const inks: { colour: Rgb; alpha: Float64Array; opacity: number }[] = [];
  slots.forEach(({ die, side, face }, slot) => {
    const chances = odds(die);
    const most = Math.max(...chances);
    const chance = chances[side];
    const lit = p.glow && chance === most && most > 100 / 6;
    const layer = faceLayer(face, p, at, slot, 1 - (p.shrink * (most - chance)) / most, lit, zoom);
    if (p.greyZero && chance === 0) greyOut(layer, p);
    const dx = at.left + slot * at.pitch;
    const parts = label(die, side, p, at.hang, glyphs);
    const cut = new Float64Array(width * height);
    const shapes = parts.map((part) => coverage(part.contours, dx, at.top, width, height, 0, zoom));
    parts.forEach((part, i) => {
      const grown = knockout ? coverage(part.contours, dx, at.top, width, height, knockout, zoom) : shapes[i];
      for (let pixel = 0; pixel < cut.length; pixel++) cut[pixel] = Math.max(cut[pixel], grown[pixel]);
    });
    faces.push({ layer, cut, lit });
    if (p.outline && parts.length) {
      // A ring outside the light parts, and a faint ink behind translucent ones so a white bar fill still shows on white.
      const edge = new Float64Array(width * height);
      const shape = new Float64Array(width * height);
      const backing = new Float64Array(width * height);
      parts.forEach((part, i) => {
        if (part.colour[0] + part.colour[1] + part.colour[2] < 3 * 128) return;
        const grown = coverage(part.contours, dx, at.top, width, height, p.outline, zoom);
        for (let pixel = 0; pixel < edge.length; pixel++) {
          shape[pixel] = Math.max(shape[pixel], shapes[i][pixel]);
          edge[pixel] = Math.max(edge[pixel], grown[pixel]);
          if (part.opacity < 1) backing[pixel] = Math.max(backing[pixel], shapes[i][pixel]);
        }
      });
      for (let pixel = 0; pixel < edge.length; pixel++) {
        edge[pixel] = Math.min(Math.max(Math.min(Math.max(edge[pixel] - shape[pixel], 0), 1) + backing[pixel] * p.trackBacking, 0), 1);
      }
      inks.push({ colour: INK, alpha: edge, opacity: p.outlineOpacity });
    }
    parts.forEach((part, i) => inks.push({ colour: part.colour, alpha: shapes[i], opacity: part.opacity }));
  });

  const canvas = new Canvas(width, height);
  const lit = faces.filter((f) => f.lit).map((f) => f.layer);
  if (lit.length) {
    canvas.ink(BLUE, glow(lit, p, width, height, zoom));
    for (const { cut } of faces) canvas.erase(cut);
  }
  for (const { layer, cut } of faces) canvas.layer(layer, cut);
  for (const { colour, alpha, opacity } of inks) canvas.ink(colour, alpha, opacity);
  return canvas.bitmap();
}
