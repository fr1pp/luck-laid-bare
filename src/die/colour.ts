// Björn Ottosson's OKLab: https://bottosson.github.io/posts/oklab/
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const STEPS = 4096;
const ENCODED = Float32Array.from({ length: STEPS + 1 }, (_, i) => {
  const v = i / STEPS;
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
});
const encoded = (v: number) => ENCODED[v <= 0 ? 0 : v >= 1 ? STEPS : Math.round(v * STEPS)];

/** OKLab from sRGB components of 0 to 1. */
export function toLab(r: number, g: number, b: number): [number, number, number] {
  const [x, y, z] = [linear(r), linear(g), linear(b)];
  const l = Math.cbrt(0.4122214708 * x + 0.5363325363 * y + 0.0514459929 * z);
  const m = Math.cbrt(0.2119034982 * x + 0.6806995451 * y + 0.1073969566 * z);
  const s = Math.cbrt(0.0883024619 * x + 0.2817188376 * y + 0.6299787005 * z);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** sRGB components of 0 to 1, clipped to the gamut, written into `out`. */
export function toRgb(l0: number, a: number, b: number, out: number[]): void {
  const l = (l0 + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (l0 - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (l0 - 0.0894841775 * a - 1.291485548 * b) ** 3;
  out[0] = encoded(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  out[1] = encoded(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  out[2] = encoded(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
}
