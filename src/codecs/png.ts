import { deflateSync, inflateSync } from "node:zlib";
import { type Bitmap, bitmap } from "../core/raster.ts";

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
// Colour types by channel count: grey, grey with alpha, RGB, RGBA.
const COLOUR_TYPES = [0, 4, 2, 6];

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(body.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(body, 8);
  view.setUint32(body.length + 8, Bun.hash.crc32(out.subarray(4, body.length + 8)));
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Encodes eight-bit grey, grey-alpha, RGB or RGBA pixels. The same pixels always give the same bytes. */
export function encodePng(image: Bitmap, level = 9): Uint8Array {
  const { width, height, channels: c, data } = image;
  const row = width * c;
  const raw = new Uint8Array((row + 1) * height);
  const candidates = Array.from({ length: 5 }, () => new Uint8Array(row));
  for (let y = 0; y < height; y++) {
    const line = data.subarray(y * row, (y + 1) * row);
    let best = 0;
    let least = Infinity;
    for (let filter = 0; filter < 5; filter++) {
      const out = candidates[filter];
      let cost = 0;
      for (let x = 0; x < row; x++) {
        const left = x >= c ? line[x - c] : 0;
        const up = y > 0 ? data[(y - 1) * row + x] : 0;
        const corner = x >= c && y > 0 ? data[(y - 1) * row + x - c] : 0;
        const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter];
        const v = (line[x] - predicted) & 255;
        out[x] = v;
        cost += v < 128 ? v : 256 - v;
      }
      if (cost < least) [best, least] = [filter, cost];
    }
    raw[y * (row + 1)] = best;
    raw.set(candidates[best], y * (row + 1) + 1);
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, COLOUR_TYPES[c - 1]], 8);
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level })), chunk("IEND", new Uint8Array())]);
}

/** Decodes an eight-bit, non-interlaced PNG without a palette; anything else is an error. */
export function decodePng(bytes: Uint8Array): Bitmap {
  if (!SIGNATURE.every((v, i) => bytes[i] === v)) throw new Error("not a PNG");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const [depth, colourType, , , interlace] = bytes.subarray(24, 29);
  const c = COLOUR_TYPES.indexOf(colourType) + 1;
  if (depth !== 8 || c === 0 || interlace)
    throw new Error(`PNG of depth ${depth}, colour type ${colourType}, interlace ${interlace} isn't read`);
  const parts: Uint8Array[] = [];
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (type === "IDAT") parts.push(bytes.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const row = width * c;
  const out = bitmap(width, height, c);
  const data = out.data;
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)];
    const line = raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1));
    const to = y * row;
    for (let x = 0; x < row; x++) {
      const left = x >= c ? data[to + x - c] : 0;
      const up = y > 0 ? data[to - row + x] : 0;
      const corner = x >= c && y > 0 ? data[to - row + x - c] : 0;
      if (filter > 4) throw new Error(`PNG row filter ${filter}`);
      data[to + x] = line[x] + [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter];
    }
  }
  return out;
}
