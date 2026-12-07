/** A box on a texture, in shares of its width and height. */
export type Box = [left: number, top: number, right: number, bottom: number];

/**
 * Where the flat faces of a model sit on its texture, from its mesh: for each direction given as
 * an axis and a sign, the box of the texture coordinates of the face that points that way.
 */
export function faceBoxes(cgfm: Uint8Array, model: string, directions: readonly (readonly [axis: number, sign: number])[]): Box[] {
  const view = new DataView(cgfm.buffer, cgfm.byteOffset, cgfm.byteLength);
  const count = view.getUint32(8, true);
  const table = view.getUint32(12, true);
  const streams = new Map<number, { at: number; items: number; size: number }>();
  for (let i = 0; i < count; i++) {
    const kind = view.getUint16(table + 16 * i, true);
    const offset = view.getUint32(table + 16 * i + 12, true);
    if (kind !== 0x1016) continue;
    const stream = view.getUint32(offset + 4, true);
    // The first mesh is the die itself; any later ones are its lower details.
    if (!streams.has(stream))
      streams.set(stream, { at: offset + 24, items: view.getUint32(offset + 8, true), size: view.getUint32(offset + 12, true) });
  }
  const vertices = streams.get(15);
  const indices = streams.get(5);
  if (!vertices || !indices) throw new Error(`${model} has no mesh`);
  const half = (vertex: number, at: number) => view.getFloat16(vertices.at + vertex * vertices.size + at, true);
  const position = (vertex: number) => [half(vertex, 0), half(vertex, 2), half(vertex, 4)];
  const uv = (vertex: number) => [half(vertex, 12), half(vertex, 14)];
  const index = (i: number) => (indices.size === 2 ? view.getUint16(indices.at + i * 2, true) : view.getUint32(indices.at + i * 4, true));
  if (indices.size !== 2 && indices.size !== 4) throw new Error(`${model} has indices of ${indices.size} bytes`);

  const triangles: { corners: number[]; normal: number[] }[] = [];
  for (let i = 0; i + 2 < indices.items; i += 3) {
    const corners = [index(i), index(i + 1), index(i + 2)];
    const [a, b, c] = corners.map(position);
    const u = b.map((v, k) => v - a[k]);
    const v = c.map((w, k) => w - a[k]);
    const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.max(Math.hypot(...cross), 1e-12);
    triangles.push({ corners, normal: cross.map((w) => w / length) });
  }
  return directions.map(([axis, sign]) => {
    let facing = triangles.filter((t) => t.normal[axis] * sign >= 0.97);
    if (!facing.length) throw new Error(`no side of ${model} faces axis ${axis} ${sign > 0 ? "+" : "-"}`);
    const depth = (t: (typeof facing)[number]) => (t.corners.reduce((sum, c) => sum + position(c)[axis], 0) / 3) * sign;
    const deepest = Math.max(...facing.map(depth));
    facing = facing.filter((t) => depth(t) > 0.7 * deepest);
    const centres = facing.map((t) => [0, 1].map((k) => t.corners.reduce((sum, c) => sum + uv(c)[k], 0) / 3));
    const middle = [0, 1].map((k) => centres.map((c) => c[k]).sort((a, b) => a - b)[centres.length >> 1]);
    const points = facing
      .filter((_, i) => [0, 1].every((k) => Math.abs(centres[i][k] - middle[k]) < 0.2))
      .flatMap((t) => t.corners.map(uv));
    return [0, 1]
      .flatMap((k) => Math.min(...points.map((p) => p[k])))
      .concat([0, 1].map((k) => Math.max(...points.map((p) => p[k])))) as Box;
  });
}
