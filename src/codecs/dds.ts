import { type Bitmap, bitmap } from "../image.ts";

const MAGIC = 0x20534444;
const HEADER = 128;
const DX10_HEADER = 148;
const FOURCC = { DXT1: 0x31545844, DXT5: 0x35545844, DX10: 0x30315844 };

export type BlockFormat = "bc1" | "bc3" | "bc7";

/** The block formats read, by DXGI format number: each in its linear and sRGB variants. */
export const DXGI_FORMATS: Record<number, BlockFormat> = { 71: "bc1", 72: "bc1", 77: "bc3", 78: "bc3", 98: "bc7", 99: "bc7" };

const BLOCK_BYTES: Record<BlockFormat, number> = { bc1: 8, bc3: 16, bc7: 16 };

/** How many bytes a `width` x `height` image takes in a block format. */
export function blockBytes(format: BlockFormat, width: number, height: number): number {
  return Math.ceil(width / 4) * Math.ceil(height / 4) * BLOCK_BYTES[format];
}

function colours(block: Uint8Array, at: number, out: Uint8Array, opaque: boolean): void {
  const c0 = block[at] | (block[at + 1] << 8);
  const c1 = block[at + 2] | (block[at + 3] << 8);
  const palette = new Uint8Array(16);
  [c0, c1].forEach((c, i) => {
    const r = (c >> 8) & 0xf8;
    const g = (c >> 3) & 0xfc;
    const b = (c << 3) & 0xf8;
    palette.set([r | (r >> 5), g | (g >> 6), b | (b >> 5), 255], i * 4);
  });
  for (let k = 0; k < 3; k++) {
    if (opaque || c0 > c1) {
      palette[8 + k] = Math.trunc((2 * palette[k] + palette[4 + k]) / 3);
      palette[12 + k] = Math.trunc((palette[k] + 2 * palette[4 + k]) / 3);
    } else {
      palette[8 + k] = (palette[k] + palette[4 + k]) >> 1;
    }
  }
  palette[11] = 255;
  palette[15] = opaque || c0 > c1 ? 255 : 0;
  for (let i = 0; i < 16; i++) {
    const index = (block[at + 4 + (i >> 2)] >> ((i & 3) * 2)) & 3;
    out.set(palette.subarray(index * 4, index * 4 + (opaque ? 3 : 4)), i * 4);
  }
}

function bc1(block: Uint8Array, at: number, out: Uint8Array): void {
  colours(block, at, out, false);
}

function bc3(block: Uint8Array, at: number, out: Uint8Array): void {
  colours(block, at + 8, out, true);
  const a0 = block[at];
  const a1 = block[at + 1];
  const levels = [a0, a1, 0, 0, 0, 0, 0, 255];
  const steps = a0 > a1 ? 7 : 5;
  for (let i = 1; i < steps; i++) levels[i + 1] = Math.trunc(((steps - i) * a0 + i * a1) / steps);
  for (let i = 0; i < 16; i++) {
    const bit = i * 3;
    const pair = block[at + 2 + (bit >> 3)] | ((block[at + 3 + (bit >> 3)] ?? 0) << 8);
    out[i * 4 + 3] = levels[(pair >> (bit & 7)) & 7];
  }
}

// BC7's partitions: for each of 64 shapes, the subset each of the 16 pixels belongs to, then the
// pixel anchoring each subset after the first.
const TWO_SUBSETS =
  "00110011001100110001000100010001011101110111011100010011001101110000000100010011001101110111111100010011011111110000000100110111" +
  "00000000000100110011011111111111000000010111111100000000000101110001011111111111000000001111111100001111111111110000000000001111" +
  "00001000111011110111000100000000000000001000111001110011000100000011000100000000000010001100111000000000100011000111001100110001" +
  "00110001000100000000100010001100011001100110011000110110011011000001011111101000000011111111000001110001100011100011100110011100" +
  "01010101010101010000111100001111010110100101101000110011110011000011110000111100010101011010101001101001011010010101101010100101" +
  "01110011110011100001001111001000001100100100110000111011110111000110100110010110001111001100001101100110100110010000011001100000" +
  "01001110010000000010011100100000000000100111001000000100111001000110110010010011001101101100100101100011100111000011100111000110" +
  "01101100110010010110001100111001011111101000000100011000111001110000111100110011001100111111000000100010111011100100010001110111";
const THREE_SUBSETS =
  "00110011022122220001001122112221000020012211221102220022001101110000000011221122001100110022002200220022111111110011001122112211" +
  "00000000111122220000111111112222000011112222222200120012001200120112011201120112012201220122012200110112112212220011200122002220" +
  "00010011011211220111001120012200000011221122112200220022002211110111011102220222000100012221222100000011012201220000110022102210" +
  "01220122001100000012001211222222011012211221011000000110122112210022110211020022011001102002222200110122012200110000200022112221" +
  "00000002112212220222002200120011001100120022022201200120012001200000111122220000012012012012012001202012120101200011220011220011" +
  "00111122220000110101010122222222000000002121212100221122002211220022001100220011022012210220122101012222222201010000212121212121" +
  "01010101010122220222011102220111000211120002111200002112211221120222011101110222000211121112000201100110011022220000000021122112" +
  "01100110222222220022001100110022002211221122002200000000000021120002000100020001022212220222122201012222222222220111201122012220";
// prettier-ignore
const TWO_ANCHORS = [
  15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 2, 8, 2, 2, 8, 8, 15, 2, 8, 2, 2, 8, 8, 2, 2,
  15, 15, 6, 8, 2, 8, 15, 15, 2, 8, 2, 2, 2, 15, 15, 6, 6, 2, 6, 8, 15, 15, 2, 2, 15, 15, 15, 15, 15, 2, 2, 15,
];
// prettier-ignore
const THREE_ANCHORS = [
  3, 15, 3, 8, 15, 8, 15, 3, 8, 15, 3, 15, 15, 3, 15, 8, 8, 15, 8, 15, 6, 15, 6, 15, 6, 15, 5, 15, 3, 15, 3, 8,
  3, 15, 3, 8, 8, 15, 15, 3, 3, 15, 3, 8, 6, 15, 10, 8, 5, 3, 8, 15, 8, 6, 6, 10, 8, 15, 5, 15, 15, 10, 15, 8,
  8, 15, 15, 3, 3, 15, 5, 10, 6, 10, 10, 8, 8, 9, 15, 10, 15, 6, 3, 15, 15, 8, 5, 15, 15, 3, 15, 6, 15, 6, 15, 8,
  3, 15, 15, 3, 5, 15, 5, 15, 5, 15, 8, 15, 5, 15, 10, 15, 5, 15, 10, 15, 8, 15, 13, 15, 15, 3, 12, 15, 3, 15, 3, 8,
];
const WEIGHTS = [[], [], [0, 21, 43, 64], [0, 9, 18, 27, 37, 46, 55, 64], [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64]];
// Per mode: subsets, partition bits, rotation bits, index selection bits, colour bits, alpha bits,
// endpoint P-bits (1) or P-bits shared by a subset (2), index bits, second index bits.
const MODES = [
  [3, 4, 0, 0, 4, 0, 1, 3, 0],
  [2, 6, 0, 0, 6, 0, 2, 3, 0],
  [3, 6, 0, 0, 5, 0, 0, 2, 0],
  [2, 6, 0, 0, 7, 0, 1, 2, 0],
  [1, 0, 2, 1, 5, 6, 0, 2, 3],
  [1, 0, 2, 0, 7, 8, 0, 2, 2],
  [1, 0, 0, 0, 7, 7, 1, 4, 0],
  [2, 6, 0, 0, 5, 5, 1, 2, 0],
];

function bc7(block: Uint8Array, at: number, out: Uint8Array): void {
  let bit = 0;
  const read = (count: number) => {
    let value = 0;
    for (let i = 0; i < count; i++, bit++) value |= ((block[at + (bit >> 3)] >> (bit & 7)) & 1) << i;
    return value;
  };
  let mode = 0;
  while (mode < 8 && !read(1)) mode++;
  if (mode === 8) {
    out.fill(0);
    return;
  }
  const [subsets, partitionBits, rotationBits, selectionBits, colourBits, alphaBits, pBits, indexBits, secondBits] = MODES[mode];
  const partition = read(partitionBits);
  const rotation = read(rotationBits);
  const swapIndices = read(selectionBits) === 1;
  const endpoints = Array.from({ length: subsets * 2 }, () => [0, 0, 0, 255]);
  for (let k = 0; k < 3; k++) for (const endpoint of endpoints) endpoint[k] = read(colourBits);
  if (alphaBits) for (const endpoint of endpoints) endpoint[3] = read(alphaBits);
  const shared = pBits === 2 ? [read(1), read(1)] : [];
  endpoints.forEach((endpoint, i) => {
    const p = pBits === 1 ? read(1) : shared[i >> 1];
    for (let k = 0; k < 4; k++) {
      const bits = (k < 3 ? colourBits : alphaBits) + (pBits ? 1 : 0);
      if (k === 3 && !alphaBits) continue;
      const value = (pBits ? (endpoint[k] << 1) | p : endpoint[k]) << (8 - bits);
      endpoint[k] = value | (value >> bits);
    }
  });
  const subsetOf = (i: number) => (subsets === 1 ? 0 : (subsets === 2 ? TWO_SUBSETS : THREE_SUBSETS).charCodeAt(partition * 16 + i) - 48);
  const anchors = [0];
  if (subsets === 2) anchors.push(TWO_ANCHORS[partition]);
  if (subsets === 3) anchors.push(THREE_ANCHORS[partition * 2], THREE_ANCHORS[partition * 2 + 1]);
  const first = Array.from({ length: 16 }, (_, i) => read(anchors[subsetOf(i)] === i ? indexBits - 1 : indexBits));
  const second = secondBits ? Array.from({ length: 16 }, (_, i) => read(i === 0 ? secondBits - 1 : secondBits)) : first;
  const mix = (a: number, b: number, bits: number, index: number) => (a * (64 - WEIGHTS[bits][index]) + b * WEIGHTS[bits][index] + 32) >> 6;
  for (let i = 0; i < 16; i++) {
    const low = endpoints[subsetOf(i) * 2];
    const high = endpoints[subsetOf(i) * 2 + 1];
    const [colourIndex, colourWidth] = swapIndices ? [second[i], secondBits] : [first[i], indexBits];
    const [alphaIndex, alphaWidth] = secondBits && !swapIndices ? [second[i], secondBits] : [first[i], indexBits];
    const pixel = [0, 1, 2].map((k) => mix(low[k], high[k], colourWidth, colourIndex));
    pixel.push(mix(low[3], high[3], alphaWidth, alphaIndex));
    if (rotation) [pixel[rotation - 1], pixel[3]] = [pixel[3], pixel[rotation - 1]];
    out.set(pixel, i * 4);
  }
}

const DECODERS = { bc1, bc3, bc7 };

/** Decodes 4x4 blocks to RGBA. */
export function decodeBlocks(format: BlockFormat, data: Uint8Array, width: number, height: number): Bitmap {
  if (data.length < blockBytes(format, width, height)) throw new Error(`${format} data is too short for ${width}x${height}`);
  const out = bitmap(width, height, 4);
  const pixels = new Uint8Array(64);
  let at = 0;
  for (let by = 0; by < height; by += 4) {
    for (let bx = 0; bx < width; bx += 4, at += BLOCK_BYTES[format]) {
      DECODERS[format](data, at, pixels);
      for (let y = 0; y < Math.min(4, height - by); y++) {
        const row = pixels.subarray(y * 16, y * 16 + Math.min(4, width - bx) * 4);
        out.data.set(row, ((by + y) * width + bx) * 4);
      }
    }
  }
  return out;
}

export interface DdsHeader {
  width: number;
  height: number;
  format: BlockFormat;
  /** Where the pixel data starts. */
  data: number;
}

/** Reads a DDS file's header; a pixel format other than BC1, BC3 or BC7 is an error. */
export function ddsHeader(bytes: Uint8Array): DdsHeader {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== MAGIC) throw new Error("not a DDS file");
  const height = view.getUint32(12, true);
  const width = view.getUint32(16, true);
  const fourcc = view.getUint32(84, true);
  if (fourcc === FOURCC.DXT1) return { width, height, format: "bc1", data: HEADER };
  if (fourcc === FOURCC.DXT5) return { width, height, format: "bc3", data: HEADER };
  if (fourcc !== FOURCC.DX10) throw new Error(`DDS pixel format ${fourcc.toString(16)} isn't read`);
  const dxgi = view.getUint32(128, true);
  const format = DXGI_FORMATS[dxgi];
  if (!format) throw new Error(`DXGI format ${dxgi} isn't read`);
  return { width, height, format, data: DX10_HEADER };
}

/** Decodes the largest image of a DDS file to RGBA. */
export function decodeDds(bytes: Uint8Array): Bitmap {
  const { width, height, format, data } = ddsHeader(bytes);
  return decodeBlocks(format, bytes.subarray(data), width, height);
}

// The block formats a colour texture is kept in, in sRGB.
const COLOUR_FORMATS = [72, 78];

/**
 * Decodes a colour texture as the game keeps one: a DDS header in sRGB BC1 or BC3, with the largest
 * image either after it or, for a big texture, in a part of its own.
 */
export function decodeTexture(header: Uint8Array, largest?: Uint8Array): Bitmap {
  const { width, height, format, data } = ddsHeader(header);
  const code = new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(128, true);
  if (data !== DX10_HEADER || !COLOUR_FORMATS.includes(code)) throw new Error(`a texture in DXGI format ${code} isn't read as colour`);
  return decodeBlocks(format, (largest ?? header.subarray(data)).subarray(0, blockBytes(format, width, height)), width, height);
}

/** Encodes RGBA as an uncompressed DDS file, one image, no mipmaps. */
export function encodeDds(image: Bitmap): Uint8Array {
  const { width, height, data } = image;
  const out = new Uint8Array(HEADER + data.length);
  const view = new DataView(out.buffer);
  const header = [MAGIC, 124, 0x100f, height, width, width * 4, 0, 1];
  // 32 bits per pixel, ordered blue, green, red, alpha.
  const pixelFormat = [32, 0x41, 0, 32, 0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000];
  header.forEach((v, i) => view.setUint32(i * 4, v, true));
  pixelFormat.forEach((v, i) => view.setUint32(76 + i * 4, v, true));
  view.setUint32(108, 0x1000, true);
  for (let i = 0; i < data.length; i += 4) {
    out[HEADER + i] = data[i + 2];
    out[HEADER + i + 1] = data[i + 1];
    out[HEADER + i + 2] = data[i];
    out[HEADER + i + 3] = data[i + 3];
  }
  return out;
}
