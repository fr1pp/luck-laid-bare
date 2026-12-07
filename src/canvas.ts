import type { Font } from "./assets.ts";
import { filled, outline, type Shape } from "./die/shape.ts";
import { type Bitmap, bitmap } from "./image.ts";

export type Rgb = readonly [number, number, number];

const byte = (v: number) => Math.min(255, Math.max(0, Math.round(v)));

// Lays colour over a pixel of straight-alpha RGBA by an opacity of 0 to 1.
function over(onto: Bitmap, at: number, r: number, g: number, b: number, a: number): void {
  if (a <= 0) return;
  const under = (onto.data[at + 3] / 255) * (1 - a);
  const out = a + under;
  onto.data[at] = byte((r * a + onto.data[at] * under) / out);
  onto.data[at + 1] = byte((g * a + onto.data[at + 1] * under) / out);
  onto.data[at + 2] = byte((b * a + onto.data[at + 2] * under) / out);
  onto.data[at + 3] = byte(out * 255);
}

/** Lays an RGBA image over another. */
export function composite(onto: Bitmap, top: Bitmap, left = 0, top0 = 0): void {
  for (let y = Math.max(0, -top0); y < Math.min(top.height, onto.height - top0); y++) {
    for (let x = Math.max(0, -left); x < Math.min(top.width, onto.width - left); x++) {
      const from = (y * top.width + x) * 4;
      over(
        onto,
        ((y + top0) * onto.width + x + left) * 4,
        top.data[from],
        top.data[from + 1],
        top.data[from + 2],
        top.data[from + 3] / 255,
      );
    }
  }
}

/** A shape and a box nothing of it lies outside: left, top, right, bottom. */
export interface Piece {
  shape: Shape;
  box: [number, number, number, number];
}

/** A line of text set at a pixel size, from the start of its baseline, y down. */
export interface Text {
  pieces: Piece[];
  width: number;
  /** The box of the ink. */
  box: [number, number, number, number];
}

export function setText(font: Font, text: string, size: number): Text {
  const pieces: Piece[] = [];
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  let x = 0;
  for (const char of text) {
    const glyph = font.glyphs[char];
    if (!glyph) throw new Error(`${font.name} has no glyph for ${JSON.stringify(char)}`);
    const segments = outline(glyph.path, size / font.em, x, 0);
    if (segments.length) {
      const own: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < segments.length; i += 2) {
        own[0] = Math.min(own[0], segments[i]);
        own[2] = Math.max(own[2], segments[i]);
        own[1] = Math.min(own[1], segments[i + 1]);
        own[3] = Math.max(own[3], segments[i + 1]);
      }
      pieces.push({ shape: filled(segments), box: own });
      box[0] = Math.min(box[0], own[0]);
      box[1] = Math.min(box[1], own[1]);
      box[2] = Math.max(box[2], own[2]);
      box[3] = Math.max(box[3], own[3]);
    }
    x += (glyph.advance / font.em) * size;
  }
  return { pieces, width: x, box };
}

/** Draws text with its baseline starting at a point, widened all round by `grow` pixels. */
export function drawText(onto: Bitmap, text: Text, x: number, baseline: number, colour: Rgb, grow = 0): void {
  for (const { shape, box } of text.pieces) {
    const x0 = Math.max(0, Math.floor(box[0] + x - grow - 1));
    const x1 = Math.min(onto.width, Math.ceil(box[2] + x + grow + 1));
    const y0 = Math.max(0, Math.floor(box[1] + baseline - grow - 1));
    const y1 = Math.min(onto.height, Math.ceil(box[3] + baseline + grow + 1));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const cover = Math.min(1, Math.max(0, shape(px + 0.5 - x, py + 0.5 - baseline) + grow + 0.5));
        over(onto, (py * onto.width + px) * 4, colour[0], colour[1], colour[2], cover);
      }
    }
  }
}

/** A soft dark shape behind everything in an image that isn't clear, reaching `radius` pixels past it. */
export function halo(image: Bitmap, radius: number, colour: Rgb, opacity: number): Bitmap {
  const { width, height } = image;
  let alpha = Float32Array.from({ length: width * height }, (_, i) => image.data[i * 4 + 3] / 255);
  const r = Math.max(1, Math.round(radius / 2));
  const pass = (from: Float32Array, dx: number, dy: number) => {
    const to = new Float32Array(from.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let sum = 0;
        for (let k = -r; k <= r; k++) {
          const u = Math.min(width - 1, Math.max(0, x + k * dx));
          const v = Math.min(height - 1, Math.max(0, y + k * dy));
          sum += from[v * width + u];
        }
        to[y * width + x] = sum / (2 * r + 1);
      }
    }
    return to;
  };
  for (let n = 0; n < 2; n++) alpha = pass(pass(alpha, 1, 0), 0, 1);
  const out = bitmap(width, height, 4);
  for (let i = 0; i < alpha.length; i++)
    out.data.set([colour[0], colour[1], colour[2], byte(Math.min(1, alpha[i] * 1.8) * opacity * 255)], i * 4);
  composite(out, image);
  return out;
}

/** An RGBA image at another size, each pixel a blend of the four nearest. */
export function resized(image: Bitmap, width: number, height: number): Bitmap {
  const out = bitmap(width, height, 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = Math.min(image.width - 1.001, Math.max(0, ((x + 0.5) * image.width) / width - 0.5));
      const v = Math.min(image.height - 1.001, Math.max(0, ((y + 0.5) * image.height) / height - 0.5));
      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const fx = u - x0;
      const fy = v - y0;
      // Blended premultiplied, so clear pixels lend no colour.
      const sum = [0, 0, 0, 0];
      for (const [dx, dy, w] of [
        [0, 0, (1 - fx) * (1 - fy)],
        [1, 0, fx * (1 - fy)],
        [0, 1, (1 - fx) * fy],
        [1, 1, fx * fy],
      ]) {
        const at = ((y0 + dy) * image.width + x0 + dx) * 4;
        const a = (image.data[at + 3] / 255) * w;
        for (let k = 0; k < 3; k++) sum[k] += image.data[at + k] * a;
        sum[3] += a;
      }
      const at = (y * width + x) * 4;
      for (let k = 0; k < 3; k++) out.data[at + k] = sum[3] ? byte(sum[k] / sum[3]) : 0;
      out.data[at + 3] = byte(sum[3] * 255);
    }
  }
  return out;
}

/** The part of an RGBA image that isn't clear. */
export function inkBox(image: Bitmap): [left: number, top: number, right: number, bottom: number] {
  let [left, top, right, bottom] = [image.width, image.height, 0, 0];
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (!image.data[(y * image.width + x) * 4 + 3]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
  }
  if (!right) throw new Error("nothing was drawn");
  return [left, top, right, bottom];
}
