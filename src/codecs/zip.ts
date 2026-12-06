import { deflateRawSync, inflateRawSync } from "node:zlib";

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END64 = 0x06064b50;
const END64_LOCATOR = 0x07064b50;
const STORED = 0;
const DEFLATED = 8;

interface Entry {
  name: string;
  method: number;
  crc: number;
  packed: number;
  size: number;
  offset: number;
}

/** Reads entries out of a zip archive on disk, such as the game's pak files, without loading it whole. */
export class ZipReader {
  private constructor(
    readonly path: string,
    private readonly entries: Map<string, Entry>,
  ) {}

  static async open(path: string): Promise<ZipReader> {
    const file = Bun.file(path);
    const tail = await file.slice(Math.max(0, file.size - 65557)).bytes();
    const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
    let end = tail.length - 22;
    while (end >= 0 && tailView.getUint32(end, true) !== END) end--;
    if (end < 0) throw new Error(`${path} isn't a zip archive`);
    let count = tailView.getUint16(end + 10, true);
    let size = tailView.getUint32(end + 12, true);
    let start = tailView.getUint32(end + 16, true);
    if (count === 0xffff || size === 0xffffffff || start === 0xffffffff) {
      if (end < 20 || tailView.getUint32(end - 20, true) !== END64_LOCATOR) throw new Error(`${path} has no zip64 directory`);
      const at = Number(tailView.getBigUint64(end - 12, true));
      const record = await file.slice(at, at + 56).bytes();
      const view = new DataView(record.buffer, record.byteOffset, record.byteLength);
      if (view.getUint32(0, true) !== END64) throw new Error(`${path} has a broken zip64 directory`);
      count = Number(view.getBigUint64(32, true));
      size = Number(view.getBigUint64(40, true));
      start = Number(view.getBigUint64(48, true));
    }
    const directory = await file.slice(start, start + size).bytes();
    const view = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
    const entries = new Map<string, Entry>();
    const latin = new TextDecoder("latin1");
    const utf8 = new TextDecoder("utf-8", { fatal: true });
    let at = 0;
    for (let i = 0; i < count; i++) {
      if (view.getUint32(at, true) !== CENTRAL) throw new Error(`${path} has a broken directory`);
      const flags = view.getUint16(at + 8, true);
      const nameLength = view.getUint16(at + 28, true);
      const extraLength = view.getUint16(at + 30, true);
      const name = (flags & 0x800 ? utf8 : latin).decode(directory.subarray(at + 46, at + 46 + nameLength));
      const entry = {
        name,
        method: view.getUint16(at + 10, true),
        crc: view.getUint32(at + 16, true),
        packed: view.getUint32(at + 20, true),
        size: view.getUint32(at + 24, true),
        offset: view.getUint32(at + 42, true),
      };
      if (flags & 1) throw new Error(`${name} in ${path} is encrypted`);
      // Sizes and offsets past 4 GB move to an extra field, in this order.
      let extra = at + 46 + nameLength;
      const extraEnd = extra + extraLength;
      while (extra + 4 <= extraEnd) {
        const id = view.getUint16(extra, true);
        const length = view.getUint16(extra + 2, true);
        if (id === 1) {
          let field = extra + 4;
          for (const key of ["size", "packed", "offset"] as const) {
            if (entry[key] !== 0xffffffff) continue;
            entry[key] = Number(view.getBigUint64(field, true));
            field += 8;
          }
        }
        extra += 4 + length;
      }
      entries.set(name, entry);
      at = extraEnd + view.getUint16(at + 32, true);
    }
    return new ZipReader(path, entries);
  }

  names(): string[] {
    return [...this.entries.keys()];
  }

  async read(name: string): Promise<Uint8Array> {
    const entry = this.entries.get(name);
    if (!entry) throw new Error(`${name} isn't in ${this.path}`);
    const file = Bun.file(this.path);
    const header = await file.slice(entry.offset, entry.offset + 30).bytes();
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    if (view.getUint32(0, true) !== LOCAL) throw new Error(`${name} in ${this.path} has a broken header`);
    const data = entry.offset + 30 + view.getUint16(26, true) + view.getUint16(28, true);
    const packed = await file.slice(data, data + entry.packed).bytes();
    let bytes: Uint8Array;
    if (entry.method === STORED) bytes = packed;
    else if (entry.method === DEFLATED) bytes = inflateRawSync(packed);
    else throw new Error(`${name} in ${this.path} is compressed by method ${entry.method}, which isn't read`);
    if (bytes.length !== entry.size || Bun.hash.crc32(bytes) !== entry.crc) throw new Error(`${name} in ${this.path} is corrupt`);
    return bytes;
  }
}

// Midnight on 1 January 1980, the earliest a zip can say, so the same files always give the same archive.
const DOS_TIME = 0;
const DOS_DATE = 0x21;
const VERSION = 20;
const UNIX = 3;

/** Packs files into a zip archive, deflated, in the order given. */
export function zip(files: Record<string, Uint8Array | string>): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const [path, content] of Object.entries(files)) {
    const name = encoder.encode(path);
    const data = typeof content === "string" ? encoder.encode(content) : content;
    const packed = deflateRawSync(data);
    // Names outside ASCII are marked as UTF-8.
    const flags = name.length === path.length ? 0 : 0x800;
    const shared = new Uint8Array(26);
    const view = new DataView(shared.buffer);
    [VERSION, flags, DEFLATED, DOS_TIME, DOS_DATE].forEach((v, i) => view.setUint16(i * 2, v, true));
    [Bun.hash.crc32(data), packed.length, data.length].forEach((v, i) => view.setUint32(10 + i * 4, v, true));
    view.setUint16(22, name.length, true);

    const local = new Uint8Array(30 + name.length);
    new DataView(local.buffer).setUint32(0, LOCAL, true);
    local.set(shared, 4);
    local.set(name, 30);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, CENTRAL, true);
    centralView.setUint16(4, (UNIX << 8) | VERSION, true);
    central.set(shared, 6);
    // Owner read and write, as Unix permissions.
    centralView.setUint32(38, 0o600 << 16, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);

    parts.push(local, packed);
    directory.push(central);
    offset += local.length + packed.length;
  }
  const size = directory.reduce((sum, entry) => sum + entry.length, 0);
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, END, true);
  view.setUint16(8, directory.length, true);
  view.setUint16(10, directory.length, true);
  view.setUint32(12, size, true);
  view.setUint32(16, offset, true);
  return Buffer.concat([...parts, ...directory, end]);
}
