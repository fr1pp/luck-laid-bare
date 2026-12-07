import { filled, outline, type Shape } from "./shape.ts";

/** A font as extraction writes it: outlines as SVG path data in `em` units, y down from the baseline. */
export interface Font {
  name: string;
  style: string;
  em: number;
  ascent: number;
  descent: number;
  glyphs: Record<string, { advance: number; path: string }>;
}

/** A character's shape and a box nothing of it lies outside: left, top, right, bottom. */
export interface Piece {
  shape: Shape;
  box: [number, number, number, number];
}

/** A line of text set at a size. */
export interface Text {
  pieces: Piece[];
  /** How far the line runs from its start to where the next character would go. */
  width: number;
  /** The box of the ink. */
  box: [number, number, number, number];
}

/** Sets a line of text `size` high with its baseline starting at a point, y down. */
export function setText(font: Font, text: string, size: number, x = 0, baseline = 0): Text {
  const pieces: Piece[] = [];
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  let at = x;
  for (const char of text) {
    const glyph = font.glyphs[char];
    if (!glyph) throw new Error(`${font.name} has no glyph for ${JSON.stringify(char)}`);
    const segments = outline(glyph.path, size / font.em, at, baseline);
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
    at += (glyph.advance / font.em) * size;
  }
  return { pieces, width: at - x, box };
}
