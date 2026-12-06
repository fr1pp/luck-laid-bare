/** Eight-bit pixels in rows, `channels` bytes each. */
export interface Bitmap {
  readonly width: number;
  readonly height: number;
  readonly channels: number;
  readonly data: Uint8Array;
}

export type Filter = "box" | "bicubic" | "lanczos";

export function bitmap(width: number, height: number, channels = 1, data?: Uint8Array): Bitmap {
  return { width, height, channels, data: data ?? new Uint8Array(width * height * channels) };
}

/** Rounds halves to the even neighbour. */
export function rint(v: number): number {
  const r = Math.round(v);
  return r - v === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

export function toByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : rint(v);
}

export function fromFloats(values: ArrayLike<number>, width: number, height: number, channels = 1, scale = 1): Bitmap {
  const out = bitmap(width, height, channels);
  for (let i = 0; i < out.data.length; i++) out.data[i] = toByte(values[i] * scale);
  return out;
}

/** The pixels as floats from 0 to 1. */
export function unit(image: Bitmap): Float64Array {
  const out = new Float64Array(image.data.length);
  for (let i = 0; i < out.length; i++) out[i] = image.data[i] / 255;
  return out;
}

export function map(image: Bitmap, f: (v: number) => number): Bitmap {
  const table = new Uint8Array(256);
  for (let v = 0; v < 256; v++) table[v] = f(v);
  const out = bitmap(image.width, image.height, image.channels);
  for (let i = 0; i < out.data.length; i++) out.data[i] = table[image.data[i]];
  return out;
}

export function zip(a: Bitmap, b: Bitmap, f: (a: number, b: number) => number): Bitmap {
  const out = bitmap(a.width, a.height, a.channels);
  for (let i = 0; i < out.data.length; i++) out.data[i] = f(a.data[i], b.data[i]);
  return out;
}

export function lighter(a: Bitmap, b: Bitmap): Bitmap {
  return zip(a, b, Math.max);
}

/** Where `a` exceeds `b`, by how much. */
export function subtract(a: Bitmap, b: Bitmap): Bitmap {
  return zip(a, b, (x, y) => Math.max(0, x - y));
}

export function channel(image: Bitmap, index: number): Bitmap {
  const out = bitmap(image.width, image.height);
  for (let i = 0; i < out.data.length; i++) out.data[i] = image.data[i * image.channels + index];
  return out;
}

export function dropAlpha(image: Bitmap): Bitmap {
  if (image.channels === 3) return image;
  const out = bitmap(image.width, image.height, 3);
  for (let i = 0, j = 0; i < out.data.length; i += 3, j += 4) {
    out.data[i] = image.data[j];
    out.data[i + 1] = image.data[j + 1];
    out.data[i + 2] = image.data[j + 2];
  }
  return out;
}

/** Luma by the ITU-R 601 weights. */
export function grey(image: Bitmap): Bitmap {
  const out = bitmap(image.width, image.height);
  const d = image.data;
  for (let i = 0, j = 0; i < out.data.length; i++, j += image.channels) {
    out.data[i] = (d[j] * 19595 + d[j + 1] * 38470 + d[j + 2] * 7471 + 0x8000) >> 16;
  }
  return out;
}

export function crop(image: Bitmap, left: number, top: number, width: number, height: number): Bitmap {
  const out = bitmap(width, height, image.channels);
  const row = width * image.channels;
  for (let y = 0; y < height; y++) {
    const start = ((top + y) * image.width + left) * image.channels;
    out.data.set(image.data.subarray(start, start + row), y * row);
  }
  return out;
}

export function paste(onto: Bitmap, image: Bitmap, left: number, top: number): void {
  const row = image.width * image.channels;
  for (let y = 0; y < image.height; y++) {
    onto.data.set(image.data.subarray(y * row, (y + 1) * row), ((top + y) * onto.width + left) * onto.channels);
  }
}

/** Turns a square image anticlockwise by quarter turns. */
export function turn(image: Bitmap, quarters: number): Bitmap {
  const n = image.width;
  const c = image.channels;
  const out = bitmap(n, n, c);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let sx = x;
      let sy = y;
      for (let q = quarters & 3; q > 0; q--) [sx, sy] = [n - 1 - sy, sx];
      for (let k = 0; k < c; k++) out.data[(y * n + x) * c + k] = image.data[(sy * n + sx) * c + k];
    }
  }
  return out;
}

/** Shifts the image right and down, wrapping around its edges. */
export function offset(image: Bitmap, dx: number, dy: number): Bitmap {
  const { width, height } = image;
  const out = bitmap(width, height);
  for (let y = 0; y < height; y++) {
    const sy = (((y - dy) % height) + height) % height;
    for (let x = 0; x < width; x++) {
      out.data[y * width + x] = image.data[sy * width + ((((x - dx) % width) + width) % width)];
    }
  }
  return out;
}

const KERNELS: Record<Filter, { support: number; weight: (x: number) => number }> = {
  box: { support: 0.5, weight: (x) => (x > -0.5 && x <= 0.5 ? 1 : 0) },
  bicubic: {
    support: 2,
    weight: (x) => {
      const t = Math.abs(x);
      if (t < 1) return (1.5 * t - 2.5) * t * t + 1;
      return t < 2 ? (((t - 5) * t + 8) * t - 4) * -0.5 : 0;
    },
  },
  lanczos: { support: 3, weight: (x) => (x >= -3 && x < 3 ? sinc(x) * sinc(x / 3) : 0) },
};

function sinc(x: number): number {
  return x === 0 ? 1 : Math.sin(x * Math.PI) / (x * Math.PI);
}

// Weights are fixed-point so that rows of equal pixels come out exactly equal.
const PRECISION = 1 << 22;

interface Taps {
  first: Int32Array;
  count: Int32Array;
  weights: Float64Array;
  most: number;
}

function taps(length: number, out: number, filter: Filter): Taps {
  const { support, weight } = KERNELS[filter];
  const scale = length / out;
  const spread = Math.max(1, scale);
  const reach = support * spread;
  const most = Math.ceil(reach) * 2 + 1;
  const first = new Int32Array(out);
  const count = new Int32Array(out);
  const weights = new Float64Array(out * most);
  for (let i = 0; i < out; i++) {
    const centre = (i + 0.5) * scale;
    first[i] = Math.max(0, Math.trunc(centre - reach + 0.5));
    count[i] = Math.min(length, Math.trunc(centre + reach + 0.5)) - first[i];
    const w = weights.subarray(i * most, i * most + count[i]);
    let total = 0;
    for (let k = 0; k < w.length; k++) total += w[k] = weight((k + first[i] - centre + 0.5) / spread);
    for (let k = 0; k < w.length; k++) {
      const share = total === 0 ? w[k] : w[k] / total;
      w[k] = Math.trunc(share * PRECISION + (share < 0 ? -0.5 : 0.5));
    }
  }
  return { first, count, weights, most };
}

function settle(sum: number): number {
  const v = Math.floor(sum / PRECISION);
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function across(image: Bitmap, width: number, filter: Filter): Bitmap {
  const { height, channels: c, data } = image;
  if (width === image.width) return image;
  const { first, count, weights, most } = taps(image.width, width, filter);
  const out = new Uint8Array(width * height * c);
  for (let x = 0; x < width; x++) {
    const n = count[x];
    const w = x * most;
    for (let y = 0; y < height; y++) {
      for (let k = 0; k < c; k++) {
        let sum = PRECISION / 2;
        let from = (y * image.width + first[x]) * c + k;
        for (let i = 0; i < n; i++, from += c) sum += data[from] * weights[w + i];
        out[(y * width + x) * c + k] = settle(sum);
      }
    }
  }
  return bitmap(width, height, c, out);
}

function down(image: Bitmap, height: number, filter: Filter): Bitmap {
  const { width, channels: c, data } = image;
  if (height === image.height) return image;
  const { first, count, weights, most } = taps(image.height, height, filter);
  const row = width * c;
  const out = new Uint8Array(row * height);
  const sums = new Float64Array(row);
  for (let y = 0; y < height; y++) {
    sums.fill(PRECISION / 2);
    for (let i = 0; i < count[y]; i++) {
      const weight = weights[y * most + i];
      const from = (first[y] + i) * row;
      for (let x = 0; x < row; x++) sums[x] += data[from + x] * weight;
    }
    for (let x = 0; x < row; x++) out[y * row + x] = settle(sums[x]);
  }
  return bitmap(width, height, c, out);
}

/**
 * Resamples to a new size in two passes, each rounded to bytes. Rows go first when the image loses
 * more than twice as many of them as it does columns, and columns first otherwise.
 */
export function resize(image: Bitmap, width: number, height: number, filter: Filter): Bitmap {
  const rows = image.height - height;
  if (rows > 0 && rows > 2 * (image.width - width)) return across(down(image, height, filter), width, filter);
  return down(across(image, width, filter), height, filter);
}

/** Resizes RGBA with colour weighted by alpha, so clear pixels don't bleed into solid ones. */
export function resizeRgba(image: Bitmap, width: number, height: number, filter: Filter): Bitmap {
  const pre = bitmap(image.width, image.height, 4, image.data.slice());
  for (let i = 0; i < pre.data.length; i += 4) {
    const a = pre.data[i + 3];
    for (let k = 0; k < 3; k++) {
      const t = pre.data[i + k] * a + 128;
      pre.data[i + k] = ((t >> 8) + t) >> 8;
    }
  }
  const out = resize(pre, width, height, filter);
  for (let i = 0; i < out.data.length; i += 4) {
    const a = out.data[i + 3];
    if (a === 0 || a === 255) continue;
    for (let k = 0; k < 3; k++) out.data[i + k] = Math.min(255, Math.trunc((255 * out.data[i + k]) / a));
  }
  return out;
}

// One box blur of a line of `n` pixels, in place. `line` is scratch with room for the line and `radius` + 1 pixels either side.
function boxLine(data: Uint8Array, start: number, step: number, n: number, radius: number, line: Float64Array): void {
  const whole = Math.trunc(radius);
  const inner = Math.trunc(Math.fround(16777216 / Math.fround(radius * 2 + 1)));
  const outer = Math.trunc((16777216 - (whole * 2 + 1) * inner) / 2);
  const pad = whole + 1;
  for (let i = 0; i < n; i++) line[pad + i] = data[start + i * step];
  line.fill(line[pad], 0, pad);
  line.fill(line[pad + n - 1], pad + n, pad + n + pad);
  let sum = 0;
  for (let i = 1; i < 2 * pad; i++) sum += line[i];
  for (let i = 0; i < n; i++) {
    data[start + i * step] = Math.floor((sum * inner + (line[i] + line[i + 2 * pad]) * outer + 8388608) / 16777216);
    sum += line[i + 2 * pad] - line[i + 1];
  }
}

function boxRadius(radius: number): number {
  const variance = (radius * radius) / 3;
  const whole = Math.floor((Math.sqrt(12 * variance + 1) - 1) / 2);
  const part = ((2 * whole + 1) * (whole * (whole + 1) - 3 * variance)) / (6 * (variance - (whole + 1) * (whole + 1)));
  return whole + part;
}

/**
 * A Gaussian blur as three box blurs of fractional width (Gwosdek et al., 2011), with edge pixels
 * repeated outwards and each pass rounded to bytes.
 */
export function blur(image: Bitmap, radius: number): Bitmap {
  const { width, height, channels: c } = image;
  const data = image.data.slice();
  const box = boxRadius(radius);
  const line = new Float64Array(Math.max(width, height) + 2 * (Math.trunc(box) + 1));
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < height; y++) for (let k = 0; k < c; k++) boxLine(data, y * width * c + k, c, width, box, line);
  }
  for (let pass = 0; pass < 3; pass++) {
    for (let x = 0; x < width * c; x++) boxLine(data, x, width * c, height, box, line);
  }
  return bitmap(width, height, c, data);
}

function extreme(image: Bitmap, size: number, pick: (a: number, b: number) => number): Bitmap {
  const { width, height, channels: c } = image;
  const r = size >> 1;
  const across = new Uint8Array(image.data.length);
  const out = new Uint8Array(image.data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < c; k++) {
        let v = image.data[(y * width + x) * c + k];
        for (let i = Math.max(0, x - r); i <= Math.min(width - 1, x + r); i++) v = pick(v, image.data[(y * width + i) * c + k]);
        across[(y * width + x) * c + k] = v;
      }
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width * c; x++) {
      let v = across[y * width * c + x];
      for (let i = Math.max(0, y - r); i <= Math.min(height - 1, y + r); i++) v = pick(v, across[i * width * c + x]);
      out[y * width * c + x] = v;
    }
  }
  return bitmap(width, height, c, out);
}

/** Each pixel's least neighbour in a `size` x `size` window. */
export function erode(image: Bitmap, size: number): Bitmap {
  return extreme(image, size, Math.min);
}

/** Each pixel's greatest neighbour in a `size` x `size` window. */
export function dilate(image: Bitmap, size: number): Bitmap {
  return extreme(image, size, Math.max);
}

/** Each channel's median over a `size` x `size` window, with edge pixels repeated outwards. */
export function median(image: Bitmap, size: number): Bitmap {
  const { width, height, channels: c } = image;
  const r = size >> 1;
  const half = (size * size) >> 1;
  const out = new Uint8Array(image.data.length);
  const counts = new Int32Array(256);
  const clampX = (x: number) => (x < 0 ? 0 : x >= width ? width - 1 : x);
  for (let k = 0; k < c; k++) {
    for (let y = 0; y < height; y++) {
      counts.fill(0);
      const rows: number[] = [];
      for (let dy = -r; dy <= r; dy++) rows.push(Math.min(height - 1, Math.max(0, y + dy)) * width);
      for (const row of rows) for (let dx = -r; dx <= r; dx++) counts[image.data[(row + clampX(dx)) * c + k]]++;
      // The running median and how many of the window's pixels lie below it.
      let middle = 0;
      let below = 0;
      for (let x = 0; x < width; x++) {
        if (x > 0) {
          const gone = clampX(x - r - 1);
          const come = clampX(x + r);
          for (const row of rows) {
            const a = image.data[(row + gone) * c + k];
            const b = image.data[(row + come) * c + k];
            counts[a]--;
            counts[b]++;
            below += (b < middle ? 1 : 0) - (a < middle ? 1 : 0);
          }
        }
        while (below > half) below -= counts[--middle];
        while (below + counts[middle] <= half) below += counts[middle++];
        out[(y * width + x) * c + k] = middle;
      }
    }
  }
  return bitmap(width, height, c, out);
}

/**
 * Fills a polygon into a one-channel image. Vertices snap to whole pixels, and a pixel is inside
 * when its centre is within half a pixel of the outline or enclosed by it an odd number of times.
 */
export function fillPolygon(image: Bitmap, points: ArrayLike<number>, value: number): void {
  const { width, height, data } = image;
  const n = points.length >> 1;
  const xs = new Int32Array(n);
  const ys = new Int32Array(n);
  let top = height - 1;
  let bottom = 0;
  for (let i = 0; i < n; i++) {
    xs[i] = Math.trunc(points[2 * i]);
    ys[i] = Math.trunc(points[2 * i + 1]);
    top = Math.min(top, ys[i]);
    bottom = Math.max(bottom, ys[i]);
  }
  const span = (y: number, from: number, to: number) => {
    const start = Math.max(0, from);
    const end = Math.min(width - 1, to);
    if (start <= end) data.fill(value, y * width + start, y * width + end + 1);
  };
  const crossings: number[] = [];
  for (let y = Math.max(0, top); y <= Math.min(height - 1, bottom); y++) {
    crossings.length = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [x0, y0, x1, y1] = ys[i] <= ys[j] ? [xs[i], ys[i], xs[j], ys[j]] : [xs[j], ys[j], xs[i], ys[i]];
      if (y < y0 || y > y1) continue;
      if (y0 === y1) {
        span(y, Math.min(x0, x1), Math.max(x0, x1));
      } else if (y === y1) {
        span(y, x1, x1);
      } else {
        crossings.push(Math.fround(x0 + Math.fround((y - y0) * Math.fround((x1 - x0) / (y1 - y0)))));
      }
    }
    crossings.sort((a, b) => a - b);
    for (let i = 1; i < crossings.length; i += 2) {
      span(y, Math.floor(crossings[i - 1] + 0.5), Math.ceil(crossings[i] - 0.5));
    }
  }
}

/** Replaces the four-connected region of equal pixels around a point. */
export function floodFill(image: Bitmap, x: number, y: number, value: number): void {
  const { width, height, data } = image;
  const from = data[y * width + x];
  if (from === value) return;
  const stack = [y * width + x];
  while (stack.length) {
    const i = stack.pop() as number;
    if (data[i] !== from) continue;
    data[i] = value;
    const column = i % width;
    if (column > 0) stack.push(i - 1);
    if (column < width - 1) stack.push(i + 1);
    if (i >= width) stack.push(i - width);
    if (i < (height - 1) * width) stack.push(i + width);
  }
}
