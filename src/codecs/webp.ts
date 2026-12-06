import type { Bitmap } from "../core/raster.ts";
import { encodePng } from "./png.ts";

function chunk(type: string, body: Uint8Array): Uint8Array {
  // Chunks are padded to an even length.
  const out = new Uint8Array(8 + body.length + (body.length & 1));
  out.set(new TextEncoder().encode(type));
  new DataView(out.buffer).setUint32(4, body.length, true);
  out.set(body, 8);
  return out;
}

function uint24(view: DataView, at: number, value: number): void {
  view.setUint16(at, value & 0xffff, true);
  view.setUint8(at + 2, value >> 16);
}

// The image data chunks of a still WebP: its alpha plane, if any, and its picture.
function imageChunks(webp: Uint8Array): Uint8Array[] {
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const chunks: Uint8Array[] = [];
  for (let at = 12; at + 8 <= webp.length;) {
    const type = String.fromCharCode(...webp.subarray(at, at + 4));
    const length = view.getUint32(at + 4, true);
    if (type === "ALPH" || type === "VP8 " || type === "VP8L") chunks.push(chunk(type, webp.subarray(at + 8, at + 8 + length)));
    at += 8 + length + (length & 1);
  }
  return chunks;
}

/**
 * Encodes RGBA frames of one size as a looping animated WebP, each frame shown for its duration in
 * milliseconds. Every frame is stored whole and replaces the one before it.
 */
export async function encodeAnimatedWebp(frames: Bitmap[], durations: number[], quality: number): Promise<Uint8Array> {
  const { width, height } = frames[0];
  const header = new Uint8Array(10);
  const headerView = new DataView(header.buffer);
  // Animated, with alpha.
  header[0] = 0x02 | 0x10;
  uint24(headerView, 4, width - 1);
  uint24(headerView, 7, height - 1);
  // No background colour, and loop forever.
  const chunks = [chunk("VP8X", header), chunk("ANIM", new Uint8Array(6))];
  const stills = await Promise.all(frames.map((frame) => new Bun.Image(encodePng(frame, 1)).webp({ quality }).bytes()));
  stills.forEach((still, i) => {
    const frame = new Uint8Array(16);
    const view = new DataView(frame.buffer);
    uint24(view, 6, width - 1);
    uint24(view, 9, height - 1);
    uint24(view, 12, durations[i]);
    // Don't blend over the previous frame.
    frame[15] = 0x02;
    chunks.push(chunk("ANMF", Buffer.concat([frame, ...imageChunks(still)])));
  });
  const body = Buffer.concat(chunks);
  const riff = new Uint8Array(12);
  riff.set(new TextEncoder().encode("RIFF"));
  new DataView(riff.buffer).setUint32(4, body.length + 4, true);
  riff.set(new TextEncoder().encode("WEBP"), 8);
  return Buffer.concat([riff, body]);
}
