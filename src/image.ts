/** Eight-bit pixels in rows, `channels` bytes each. */
export interface Bitmap {
  readonly width: number;
  readonly height: number;
  readonly channels: number;
  readonly data: Uint8Array;
}

export function bitmap(width: number, height: number, channels = 1, data?: Uint8Array): Bitmap {
  return { width, height, channels, data: data ?? new Uint8Array(width * height * channels) };
}

/** A part of an image, clear where it reaches past the image's edge. */
export function crop(image: Bitmap, left: number, top: number, width: number, height: number): Bitmap {
  const out = bitmap(width, height, image.channels);
  for (let y = Math.max(0, -top); y < Math.min(height, image.height - top); y++) {
    const from = ((y + top) * image.width + Math.max(0, left)) * image.channels;
    const count = Math.min(width, image.width - left) - Math.max(0, -left);
    if (count > 0)
      out.data.set(image.data.subarray(from, from + count * image.channels), (y * width + Math.max(0, -left)) * image.channels);
  }
  return out;
}

/** Copies an image into another of the same channels, replacing what was there. */
export function paste(onto: Bitmap, image: Bitmap, left: number, top: number): void {
  for (let y = 0; y < image.height; y++) {
    onto.data.set(
      image.data.subarray(y * image.width * image.channels, (y + 1) * image.width * image.channels),
      ((y + top) * onto.width + left) * onto.channels,
    );
  }
}

/** RGB from RGBA, ignoring how clear each pixel is. */
export function dropAlpha(image: Bitmap): Bitmap {
  const out = bitmap(image.width, image.height, 3);
  for (let i = 0, o = 0; i < image.data.length; i += 4, o += 3) out.data.set(image.data.subarray(i, i + 3), o);
  return out;
}

/** An image made smaller, each pixel the average of the pixels it covers. Colour is weighed by how solid it is. */
export function shrunk(image: Bitmap, width: number, height: number): Bitmap {
  const c = image.channels;
  const out = bitmap(width, height, c);
  const sum = new Float64Array(c);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      sum.fill(0);
      let weight = 0;
      let count = 0;
      const y1 = Math.max(Math.floor((y * image.height) / height) + 1, Math.floor(((y + 1) * image.height) / height));
      const x1 = Math.max(Math.floor((x * image.width) / width) + 1, Math.floor(((x + 1) * image.width) / width));
      for (let v = Math.floor((y * image.height) / height); v < y1; v++) {
        for (let u = Math.floor((x * image.width) / width); u < x1; u++) {
          const at = (v * image.width + u) * c;
          const solid = c === 4 ? image.data[at + 3] / 255 : 1;
          for (let k = 0; k < Math.min(c, 3); k++) sum[k] += image.data[at + k] * solid;
          weight += solid;
          count++;
        }
      }
      const to = (y * width + x) * c;
      for (let k = 0; k < Math.min(c, 3); k++) out.data[to + k] = weight ? Math.round(sum[k] / weight) : 0;
      if (c === 4) out.data[to + 3] = Math.round((255 * weight) / count);
    }
  }
  return out;
}
