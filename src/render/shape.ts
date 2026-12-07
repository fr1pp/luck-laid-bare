/** How far inside a shape a point lies, in the game's pixels; negative outside. */
export type Shape = (x: number, y: number) => number;

/** A rectangle with fully rounded ends. */
export function capsule(left: number, top: number, width: number, height: number): Shape {
  const r = height / 2;
  return (x, y) => {
    const along = Math.min(Math.max(x, left + r), left + width - r);
    return r - Math.hypot(x - along, y - top - r);
  };
}

export function box(left: number, top: number, right: number, bottom: number): Shape {
  return (x, y) => Math.min(x - left, right - x, y - top, bottom - y);
}

export const both =
  (a: Shape, b: Shape): Shape =>
  (x, y) =>
    Math.min(a(x, y), b(x, y));
export const either =
  (shapes: Shape[]): Shape =>
  (x, y) =>
    shapes.reduce((d, shape) => Math.max(d, shape(x, y)), -Infinity);

/** A curved line from one point to another that bows sideways by `bow` and narrows from `width` to `width * (1 - taper)`. */
export function stroke(x0: number, y0: number, x1: number, y1: number, width: number, taper: number, bow: number): Shape {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const cx = (x0 + x1) / 2 + ((y0 - y1) / length) * bow * 2;
  const cy = (y0 + y1) / 2 + ((x1 - x0) / length) * bow * 2;
  const STEPS = 8;
  const points: number[] = [];
  for (let k = 0; k <= STEPS; k++) {
    const t = k / STEPS;
    points.push((1 - t) ** 2 * x0 + 2 * (1 - t) * t * cx + t * t * x1, (1 - t) ** 2 * y0 + 2 * (1 - t) * t * cy + t * t * y1);
  }
  return (x, y) => {
    let best = -Infinity;
    for (let k = 0; k < STEPS; k++) {
      const ax = points[2 * k];
      const ay = points[2 * k + 1];
      const bx = points[2 * k + 2] - ax;
      const by = points[2 * k + 3] - ay;
      const along = Math.min(1, Math.max(0, ((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by)));
      const half = (width / 2) * (1 - (taper * (k + along)) / STEPS);
      best = Math.max(best, half - Math.hypot(x - ax - bx * along, y - ay - by * along));
    }
    return best;
  };
}

/** Closed outlines as line segments: x0, y0, x1, y1 for each. */
export type Outline = Float32Array;

/**
 * The outlines of SVG path data, curves cut into straight steps. Reads the commands the fonts are
 * written in: an absolute M, then relative l, h, v, q and z.
 */
export function outline(path: string, scale: number, dx = 0, dy = 0): Outline {
  const segments: number[] = [];
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  const line = (toX: number, toY: number) => {
    segments.push(x * scale + dx, y * scale + dy, toX * scale + dx, toY * scale + dy);
    [x, y] = [toX, toY];
  };
  for (const [, command, rest] of path.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const n = rest.trim() ? rest.trim().split(/\s+/).map(Number) : [];
    if (command === "M") [x, y, startX, startY] = [n[0], n[1], n[0], n[1]];
    else if (command === "z") line(startX, startY);
    else if (command === "l") line(x + n[0], y + n[1]);
    else if (command === "h") line(x + n[0], y);
    else if (command === "v") line(x, y + n[0]);
    else if (command === "q") {
      const [fromX, fromY] = [x, y];
      for (let step = 1; step <= 8; step++) {
        const t = step / 8;
        line(fromX + 2 * (1 - t) * t * n[0] + t * t * n[2], fromY + 2 * (1 - t) * t * n[1] + t * t * n[3]);
      }
    } else throw new Error(`path command ${command} isn't read`);
  }
  return Float32Array.from(segments);
}

/** The shape outlines enclose, by the nonzero winding rule. */
export function filled(segments: Outline): Shape {
  return (x, y) => {
    let nearest = Infinity;
    let winding = 0;
    for (let i = 0; i < segments.length; i += 4) {
      const ax = segments[i];
      const ay = segments[i + 1];
      const bx = segments[i + 2] - ax;
      const by = segments[i + 3] - ay;
      const lengthSquared = bx * bx + by * by;
      if (lengthSquared === 0) continue;
      const along = Math.min(1, Math.max(0, ((x - ax) * bx + (y - ay) * by) / lengthSquared));
      nearest = Math.min(nearest, (x - ax - bx * along) ** 2 + (y - ay - by * along) ** 2);
      const side = bx * (y - ay) - by * (x - ax);
      if (ay <= y && ay + by > y && side > 0) winding++;
      else if (ay > y && ay + by <= y && side < 0) winding--;
    }
    return winding ? Math.sqrt(nearest) : -Math.sqrt(nearest);
  };
}
