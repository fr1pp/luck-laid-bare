import { expect, test } from "bun:test";
import { join } from "node:path";
import { type BlockFormat, blockBytes, decodeBlocks, decodeDds, encodeDds } from "../src/codecs/dds.ts";
import { decodePng, encodePng } from "../src/codecs/png.ts";
import { swfFonts } from "../src/codecs/swf.ts";
import { encodeAnimatedWebp } from "../src/codecs/webp.ts";
import { ZipReader, zip } from "../src/codecs/zip.ts";
import { Random } from "../src/core/random.ts";
import { type Bitmap, bitmap } from "../src/core/raster.ts";

function speckled(width: number, height: number, channels: number): Bitmap {
  const rng = new Random(3);
  const out = bitmap(width, height, channels);
  for (let i = 0; i < out.data.length; i++) out.data[i] = rng.below(256);
  return out;
}

test("PNG round-trips every channel count, and smooth images through every row filter", () => {
  for (const channels of [1, 2, 3, 4]) {
    const image = speckled(37, 21, channels);
    const back = decodePng(encodePng(image));
    expect([back.width, back.height, back.channels]).toEqual([37, 21, channels]);
    expect(Buffer.compare(back.data, image.data)).toBe(0);
  }
  const smooth = bitmap(64, 64, 3);
  for (let i = 0; i < smooth.data.length; i++) smooth.data[i] = ((i % 192) + Math.floor(i / 192) * 3) & 255;
  expect(Buffer.compare(decodePng(encodePng(smooth)).data, smooth.data)).toBe(0);
});

test("PNG encoding is the same every time, and rejects what it can't read", () => {
  const image = speckled(16, 16, 4);
  expect(Buffer.compare(encodePng(image), encodePng(image))).toBe(0);
  expect(() => decodePng(new Uint8Array(40))).toThrow("not a PNG");
  const interlaced = encodePng(image).slice();
  interlaced[28] = 1;
  expect(() => decodePng(interlaced)).toThrow("isn't read");
});

// Random blocks, with every BC7 mode in turn. The hashes are of output checked against another decoder.
function randomBlocks(format: BlockFormat): Uint8Array {
  const rng = new Random(7);
  const data = new Uint8Array(blockBytes(format, 256, 512));
  for (let i = 0; i < data.length; i++) data[i] = rng.below(256);
  if (format === "bc7") for (let b = 0; b * 16 < data.length; b++) data[b * 16] = (data[b * 16] & (0xff << ((b % 8) + 1))) | (1 << (b % 8));
  return data;
}

test("block-compressed textures decode exactly", () => {
  const hashes = { bc1: "e98d336996cf268f", bc3: "46e2f6107dc4f79b", bc7: "f8f2d88ee6624761" };
  for (const format of ["bc1", "bc3", "bc7"] as const) {
    expect(Bun.hash(decodeBlocks(format, randomBlocks(format), 256, 512).data).toString(16)).toBe(hashes[format]);
  }
});

test("a solid BC1 block and a BC3 alpha ramp decode as written", () => {
  // Pure red in both endpoints, every pixel the first colour.
  const red = Uint8Array.from([0x00, 0xf8, 0x00, 0xf8, 0, 0, 0, 0]);
  expect([...decodeBlocks("bc1", red, 4, 4).data.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
  const block = new Uint8Array(16);
  block.set([255, 0, 0b00001000], 0);
  block.set(red, 8);
  const out = decodeBlocks("bc3", block, 4, 4).data;
  expect([out[3], out[7], out[11]]).toEqual([255, 0, 255]);
  expect(() => decodeBlocks("bc7", new Uint8Array(8), 4, 4)).toThrow("too short");
});

test("DDS files are written uncompressed as BGRA, and unknown formats are refused", () => {
  const image = bitmap(
    3,
    2,
    4,
    Uint8Array.from({ length: 24 }, (_, i) => i),
  );
  const dds = encodeDds(image);
  const view = new DataView(dds.buffer);
  expect(dds.length).toBe(128 + 24);
  expect(new TextDecoder().decode(dds.subarray(0, 4))).toBe("DDS ");
  expect([view.getUint32(12, true), view.getUint32(16, true), view.getUint32(20, true)]).toEqual([2, 3, 12]);
  expect([view.getUint32(88, true), view.getUint32(92, true), view.getUint32(104, true)]).toEqual([32, 0xff0000, 0xff000000]);
  expect([...dds.subarray(128, 132)]).toEqual([2, 1, 0, 3]);
  expect(() => decodeDds(dds)).toThrow("isn't read");
  const dx10 = new Uint8Array(148 + 16);
  dx10.set(dds.subarray(0, 128));
  new DataView(dx10.buffer).setUint32(84, 0x30315844, true);
  new DataView(dx10.buffer).setUint32(128, 95, true);
  expect(() => decodeDds(dx10)).toThrow("DXGI format 95");
});

test("zip archives round-trip, the same every time", async () => {
  const files = {
    "folder/a.txt": "héllo ".repeat(500),
    "b.bin": Uint8Array.from({ length: 1000 }, (_, i) => (i * 7) & 255),
    "empty.txt": "",
  };
  const bytes = zip(files);
  expect(Buffer.compare(bytes, zip(files))).toBe(0);
  const path = join(import.meta.dir, "..", "dist", "test.zip");
  await Bun.write(path, bytes);
  const reader = await ZipReader.open(path);
  expect(reader.names()).toEqual(Object.keys(files));
  expect(new TextDecoder().decode(await reader.read("folder/a.txt"))).toBe(files["folder/a.txt"]);
  expect(Buffer.compare(await reader.read("b.bin"), files["b.bin"])).toBe(0);
  expect((await reader.read("empty.txt")).length).toBe(0);
  await expect(reader.read("missing")).rejects.toThrow("isn't in");
  // A flipped byte in a file's data fails its inflation or its checksum.
  const broken = bytes.slice();
  broken[30 + "folder/a.txt".length + 8] ^= 0xff;
  await Bun.write(path, broken);
  await expect((await ZipReader.open(path)).read("folder/a.txt")).rejects.toThrow();
  await Bun.file(path).delete();
});

// A font library holding one DefineFont3 tag: a font named "T" with one glyph, "A", a triangle with a curved side.
function fontLibrary(): Uint8Array {
  const bits: number[] = [];
  const put = (value: number, count: number) => {
    for (let i = count - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  put(1, 4); // fill bits
  put(0, 4); // line bits
  put(0, 1); // style change: move to (100, -200), fill style 1
  put(0b00011, 5);
  put(9, 5);
  put(100, 9);
  put(-200 & 0x1ff, 9);
  put(1, 1);
  put(1, 1); // straight edge, general: (+50, +60)
  put(1, 1);
  put(5, 4);
  put(1, 1);
  put(50, 7);
  put(60, 7);
  put(1, 1); // straight edge, vertical: -60
  put(1, 1);
  put(5, 4);
  put(0, 1);
  put(1, 1);
  put(-60 & 0x7f, 7);
  put(1, 1); // curved edge: control (-30, +10), anchor (-20, -10)
  put(0, 1);
  put(5, 4);
  put(-30 & 0x7f, 7);
  put(10, 7);
  put(-20 & 0x7f, 7);
  put(-10 & 0x7f, 7);
  put(0, 6); // end of shape
  while (bits.length % 8) bits.push(0);
  const shape = Uint8Array.from({ length: bits.length / 8 }, (_, i) =>
    bits.slice(i * 8, i * 8 + 8).reduce((byte, bit) => (byte << 1) | bit, 0),
  );
  // Font id, flags (layout, wide codes, bold), language, name, glyph count, offsets, shape, code, ascent, descent, leading, advance.
  const tag = [
    1,
    0,
    0x80 | 0x04 | 0x01,
    1,
    2,
    0x54,
    0,
    1,
    0,
    4,
    0,
    4 + shape.length,
    0,
    ...shape,
    0x41,
    0,
    0x20,
    0x03,
    0xc8,
    0,
    0,
    0,
    0x34,
    0x12,
  ];
  const header = [0x47, 0x46, 0x58, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const record = [((75 << 6) & 0xff) | 0x3f, (75 << 6) >> 8, tag.length, 0, 0, 0];
  return Uint8Array.from([...header, ...record, ...tag, 0, 0]);
}

test("Scaleform fonts come out as path data", () => {
  const [font, ...rest] = swfFonts(fontLibrary());
  expect(rest).toEqual([]);
  expect(font).toEqual({
    name: "T",
    style: "bold",
    em: 20480,
    ascent: 800,
    descent: 200,
    glyphs: { A: { advance: 0x1234, path: "M100 -200l50 60v-60q-30 10 -50 0z" } },
  });
});

test("an animated WebP holds every frame with its duration", async () => {
  const frames = [speckled(16, 12, 4), speckled(16, 12, 4)];
  frames[1].data.reverse();
  const webp = await encodeAnimatedWebp(frames, [148, 20], 80);
  const text = new TextDecoder("latin1").decode(webp);
  expect(text.slice(0, 4) + text.slice(8, 16)).toBe("RIFFWEBPVP8X");
  expect(new DataView(webp.buffer, webp.byteOffset).getUint32(4, true)).toBe(webp.length - 8);
  expect(text.split("ANMF").length - 1).toBe(2);
  const first = text.indexOf("ANMF") + 8;
  expect([webp[first + 6] + 1, webp[first + 9] + 1, webp[first + 12], webp[first + 15]]).toEqual([16, 12, 148, 2]);
  expect((await new Bun.Image(webp).metadata()).width).toBe(16);
});
