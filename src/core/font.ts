import type { Contour, Glyphs } from "./strip.ts";

/** A font as extraction writes it: outlines as SVG path data in `em` units, y down from the baseline. */
export interface Font {
  name: string;
  style: string;
  em: number;
  ascent: number;
  descent: number;
  glyphs: Record<string, { advance: number; path: string }>;
}

const CURVE_STEPS = 8;

/**
 * Path data as closed polygons, curves cut into straight steps. Reads the commands fonts are
 * written in: an absolute M, then relative l, h, v, q and z.
 */
export function polygons(path: string, scale = 1): Contour[] {
  const contours: Contour[] = [];
  let contour: Contour = [];
  let x = 0;
  let y = 0;
  for (const [, command, rest] of path.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const n = rest.trim() ? rest.trim().split(/\s+/).map(Number) : [];
    if (command === "M") {
      [x, y] = n;
      contour = [x * scale, y * scale];
      contours.push(contour);
      continue;
    }
    if (command === "z") continue;
    const [fromX, fromY] = [x, y];
    if (command === "l") [x, y] = [x + n[0], y + n[1]];
    else if (command === "h") x += n[0];
    else if (command === "v") y += n[0];
    else if (command === "q") [x, y] = [x + n[2], y + n[3]];
    else throw new Error(`path command ${command} isn't read`);
    if (command !== "q") {
      contour.push(x * scale, y * scale);
      continue;
    }
    for (let step = 1; step <= CURVE_STEPS; step++) {
      const t = step / CURVE_STEPS;
      const near = (1 - t) ** 2;
      const mid = 2 * (1 - t) * t;
      const far = t * t;
      contour.push((near * fromX + mid * (fromX + n[0]) + far * x) * scale, (near * fromY + mid * (fromY + n[1]) + far * y) * scale);
    }
  }
  return contours;
}

/** A character's advance in ems. */
export function advance(font: Font, char: string): number {
  const glyph = font.glyphs[char];
  if (!glyph) throw new Error(`${font.name} has no glyph for ${JSON.stringify(char)}`);
  return glyph.advance / font.em;
}

/** A character's outlines in ems. */
export function outlines(font: Font, char: string): Contour[] {
  advance(font, char);
  return polygons(font.glyphs[char].path, 1 / font.em);
}

/**
 * The glyphs labels are written in. The game draws descriptions in several fonts, the item panel's
 * first: the outlines are that one's, and the advances are averaged over them all.
 */
export function labelGlyphs(fonts: Font[]): Glyphs {
  const glyphs: Glyphs = {};
  for (const char of "0123456789%") {
    glyphs[char] = {
      advance: fonts.reduce((sum, font) => sum + advance(font, char), 0) / fonts.length,
      contours: outlines(fonts[0], char),
    };
  }
  return glyphs;
}
