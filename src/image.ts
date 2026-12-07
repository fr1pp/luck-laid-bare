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
