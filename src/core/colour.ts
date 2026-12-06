export type Lab = readonly [number, number, number];
export type Rgb = readonly [number, number, number];

// Björn Ottosson's OKLab matrices: https://bottosson.github.io/posts/oklab/
const LMS = [0.4122214708, 0.5363325363, 0.0514459929, 0.2119034982, 0.6806995451, 0.1073969566, 0.0883024619, 0.2817188376, 0.6299787005];
const LAB = [0.2104542553, 0.793617785, -0.0040720468, 1.9779984951, -2.428592205, 0.4505937099, 0.0259040371, 0.7827717662, -0.808675766];
const LMS_INV = [1.0, 0.3963377774, 0.2158037573, 1.0, -0.1055613458, -0.0638541728, 1.0, -0.0894841775, -1.291485548];
const RGB = [
  4.0767416621, -3.3077115913, 0.2309699292, -1.2684380046, 2.6097574011, -0.3413193965, -0.0041960863, -0.7034186147, 1.707614701,
];

const LINEAR = Float64Array.from({ length: 256 }, (_, v) => linear(v));

function linear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function encoded(v: number): number {
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return c <= 0 ? 0 : c >= 1 ? 255 : c * 255;
}

/** OKLab triples from sRGB triples of 0 to 255, in a new array. */
export function toLab(rgb: ArrayLike<number>): Float64Array {
  const out = new Float64Array(rgb.length);
  const whole = rgb instanceof Uint8Array;
  for (let i = 0; i < rgb.length; i += 3) {
    const r = whole ? LINEAR[rgb[i]] : linear(rgb[i]);
    const g = whole ? LINEAR[rgb[i + 1]] : linear(rgb[i + 1]);
    const b = whole ? LINEAR[rgb[i + 2]] : linear(rgb[i + 2]);
    const l = Math.cbrt(LMS[0] * r + LMS[1] * g + LMS[2] * b);
    const m = Math.cbrt(LMS[3] * r + LMS[4] * g + LMS[5] * b);
    const s = Math.cbrt(LMS[6] * r + LMS[7] * g + LMS[8] * b);
    out[i] = LAB[0] * l + LAB[1] * m + LAB[2] * s;
    out[i + 1] = LAB[3] * l + LAB[4] * m + LAB[5] * s;
    out[i + 2] = LAB[6] * l + LAB[7] * m + LAB[8] * s;
  }
  return out;
}

/** sRGB triples of 0 to 255, clipped to the gamut, from OKLab triples, in a new array. */
export function toRgb(lab: ArrayLike<number>): Float64Array {
  const out = new Float64Array(lab.length);
  for (let i = 0; i < lab.length; i += 3) {
    const l = (lab[i] + LMS_INV[1] * lab[i + 1] + LMS_INV[2] * lab[i + 2]) ** 3;
    const m = (lab[i] + LMS_INV[4] * lab[i + 1] + LMS_INV[5] * lab[i + 2]) ** 3;
    const s = (lab[i] + LMS_INV[7] * lab[i + 1] + LMS_INV[8] * lab[i + 2]) ** 3;
    out[i] = encoded(RGB[0] * l + RGB[1] * m + RGB[2] * s);
    out[i + 1] = encoded(RGB[3] * l + RGB[4] * m + RGB[5] * s);
    out[i + 2] = encoded(RGB[6] * l + RGB[7] * m + RGB[8] * s);
  }
  return out;
}

export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  const from = toLab(a);
  const to = toLab(b);
  const [r, g, bl] = toRgb(from.map((v, i) => v * (1 - t) + to[i] * t));
  return [r, g, bl];
}
