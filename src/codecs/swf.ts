import { inflateSync } from "node:zlib";

const DEFINE_FONT_3 = 75;
const STYLES = ["normal", "bold", "italic", "bold italic"] as const;

/** A font of a Scaleform font library, in the library's own units. */
export interface SwfFont {
  name: string;
  style: (typeof STYLES)[number];
  /** Units per em. */
  em: number;
  ascent: number;
  descent: number;
  /** By character: its advance, and its outline as SVG path data, y down from the baseline. */
  glyphs: Record<string, { advance: number; path: string }>;
}

class Bits {
  private at = 0;

  constructor(private readonly data: Uint8Array) {}

  unsigned(count: number): number {
    let value = 0;
    for (let i = 0; i < count; i++, this.at++) value = (value << 1) | ((this.data[this.at >> 3] >> (7 - (this.at & 7))) & 1);
    return value;
  }

  signed(count: number): number {
    const value = this.unsigned(count);
    return count && value >> (count - 1) ? value - 2 ** count : value;
  }
}

// A glyph's shape records as path data: an absolute move opens each contour, and every edge is relative.
function glyphPath(shape: Uint8Array): string {
  const bits = new Bits(shape);
  const fillBits = bits.unsigned(4);
  const lineBits = bits.unsigned(4);
  let path = "";
  let drawing = false;
  for (;;) {
    if (!bits.unsigned(1)) {
      const flags = bits.unsigned(5);
      if (flags & 16) throw new Error("a glyph defines its own fill styles, which isn't read");
      if (flags & 1 || !flags) {
        if (drawing) path += "z";
        if (!flags) return path;
        const count = bits.unsigned(5);
        path += `M${bits.signed(count)} ${bits.signed(count)}`;
        drawing = true;
      }
      bits.unsigned(fillBits * (Number(Boolean(flags & 2)) + Number(Boolean(flags & 4))) + lineBits * Number(Boolean(flags & 8)));
      continue;
    }
    const straight = bits.unsigned(1);
    const count = bits.unsigned(4) + 2;
    if (!straight) {
      const cx = bits.signed(count);
      const cy = bits.signed(count);
      path += `q${cx} ${cy} ${cx + bits.signed(count)} ${cy + bits.signed(count)}`;
    } else if (bits.unsigned(1)) {
      path += `l${bits.signed(count)} ${bits.signed(count)}`;
    } else {
      path += `${bits.unsigned(1) ? "v" : "h"}${bits.signed(count)}`;
    }
  }
}

function font(tag: Uint8Array): SwfFont {
  const view = new DataView(tag.buffer, tag.byteOffset, tag.byteLength);
  const flags = tag[2];
  // Without layout a font has no advances, and without wide codes its characters are bytes in some code page.
  if (!(flags & 0x80) || !(flags & 4)) throw new Error("a font lacks layout or wide character codes, which extraction needs");
  const nameLength = tag[4];
  const name = new TextDecoder("utf-8", { fatal: true }).decode(tag.subarray(5, 5 + nameLength)).replace(/\0+$/, "");
  const count = view.getUint16(5 + nameLength, true);
  const table = 5 + nameLength + 2;
  const wide = Boolean(flags & 8);
  const offset = (i: number) => (wide ? view.getUint32(table + i * 4, true) : view.getUint16(table + i * 2, true));
  const codes = table + offset(count);
  const advances = codes + 2 * count + 6;
  const glyphs: SwfFont["glyphs"] = {};
  for (let i = 0; i < count; i++) {
    glyphs[String.fromCharCode(view.getUint16(codes + i * 2, true))] = {
      advance: view.getInt16(advances + i * 2, true),
      path: glyphPath(tag.subarray(table + offset(i), table + offset(i + 1))),
    };
  }
  return {
    name,
    style: STYLES[flags & 3],
    em: 1024 * 20,
    ascent: view.getInt16(codes + 2 * count, true),
    descent: view.getInt16(codes + 2 * count + 2, true),
    glyphs,
  };
}

/** The fonts defined in a Scaleform font library (a .gfx file). */
export function swfFonts(file: Uint8Array): SwfFont[] {
  const signature = String.fromCharCode(...file.subarray(0, 3));
  const data = signature === "CFX" || signature === "CWS" ? inflateSync(file.subarray(8)) : file.subarray(8);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const fonts: SwfFont[] = [];
  // Tags follow the stage's bounds, whose length is in its first five bits, and the frame rate and count.
  let at = ((5 + 4 * (data[0] >> 3) + 7) >> 3) + 4;
  while (at < data.length) {
    const header = view.getUint16(at, true);
    at += 2;
    let length = header & 0x3f;
    if (length === 0x3f) {
      length = view.getUint32(at, true);
      at += 4;
    }
    if (header >> 6 === DEFINE_FONT_3) fonts.push(font(data.subarray(at, at + length)));
    at += length;
  }
  return fonts;
}
