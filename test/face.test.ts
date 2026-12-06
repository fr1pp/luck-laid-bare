import { beforeAll, expect, test } from "bun:test";
import { Art, readDice } from "../src/assets.ts";
import { type Face, faceSeed, keepsGrain, materialPatch, renderFace, SIZE } from "../src/core/face.ts";
import { DEVIL, FINISHES, LOOKS, look, modelOf } from "../src/core/looks.ts";
import { goldenPath, UPDATING } from "./golden.ts";

const CELLS = 8;

interface Print {
  /** The mean colour of each cell of an 8x8 grid over the face, as R, G, B. */
  cells: number[];
  /** How much neighbouring pixels differ, on average: the face's texture and the crispness of its pips. */
  detail: number;
  /** How far the edge wears in or out, on average. */
  edge: number;
}

// What a face looks like, coarsely enough to survive changes no eye would catch.
function print(face: Face): Print {
  const cell = SIZE / CELLS;
  const cells = new Array(CELLS * CELLS * 3).fill(0);
  let detail = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 3;
      for (let k = 0; k < 3; k++)
        cells[(Math.floor(y / cell) * CELLS + Math.floor(x / cell)) * 3 + k] += face.surface[i + k] / (cell * cell);
      if (x > 0 && y > 0)
        detail +=
          (Math.abs(face.surface[i + 1] - face.surface[i - 2]) + Math.abs(face.surface[i + 1] - face.surface[i + 1 - SIZE * 3])) / 2;
    }
  }
  const edge = face.edgeNoise.reduce((sum, v) => sum + Math.abs(v), 0) / face.edgeNoise.length;
  const round = (v: number) => Math.round(v * 100) / 100;
  return { cells: cells.map(round), detail: round(detail / (SIZE - 1) ** 2), edge: round(edge * 100) / 100 };
}

const art = new Art();
let faces: Record<string, Face> = {};

beforeAll(async () => {
  const dice = await readDice();
  const pairs = [...new Set(dice.flatMap((die) => die.values.map((value) => `${die.icon}:${value}`)))].sort();
  faces = Object.fromEntries(
    await Promise.all(pairs.map(async (pair) => [pair, await art.face(pair.split(":")[0], Number(pair.split(":")[1]))])),
  );
});

test("every face of every die looks as it did", async () => {
  const prints = Object.fromEntries(Object.entries(faces).map(([pair, face]) => [pair, print(face)]));
  const file = Bun.file(goldenPath("faces.json"));
  if (UPDATING) await Bun.write(file, `${JSON.stringify(prints)}\n`);
  const golden: Record<string, Print> = await file.json();
  expect(Object.keys(prints)).toEqual(Object.keys(golden));
  const drifted: string[] = [];
  for (const [pair, { cells, detail, edge }] of Object.entries(prints)) {
    const want = golden[pair];
    const colour = Math.max(...cells.map((v, i) => Math.abs(v - want.cells[i])));
    if (colour > 0.75 || Math.abs(detail - want.detail) > 0.03 * want.detail + 0.02 || Math.abs(edge - want.edge) > 0.01) {
      drifted.push(
        `${pair}: colour off by ${colour.toFixed(2)} of 255, detail ${detail} for ${want.detail}, edge ${edge} for ${want.edge}`,
      );
    }
  }
  expect(drifted).toEqual([]);
});

test("every face is fully drawn", () => {
  for (const [pair, face] of Object.entries(faces)) {
    expect(face.surface.length).toBe(SIZE * SIZE * 3);
    expect(face.edgeNoise.length).toBe(SIZE * SIZE);
    const bad = face.surface.findIndex((v) => !(v >= 0 && v <= 255));
    expect(`${pair} ${bad}`).toBe(`${pair} -1`);
  }
});

test("every die has a look, and every look's material is there", async () => {
  for (const die of await readDice()) expect(LOOKS[modelOf(die.icon)]).toBeDefined();
  for (const each of Object.values(LOOKS)) expect((await art.material(each.material)).channels).toBe(3);
});

test("a look is its finish's values unless overridden", () => {
  const stone = look("stone", "Rock030", 1);
  expect(stone).toMatchObject({ ...FINISHES.stone, wear: 0.3, pipSize: 1.65, body: null, art: null });
  expect(look("stone", "Rock030", 1, { corner: 9 }).corner).toBe(9);
  expect(LOOKS.die_teeth.rings).toEqual({ inner: 0.64, dot: 0.4, cut: 1.0, dotCut: 1.0, point: 0.0 });
});

test("drawing is repeatable, and a face redrawn from a kept patch matches", async () => {
  const sources = await art.sources("die_a", 3);
  const again = renderFace(LOOKS.die_a, 3, sources);
  expect(Bun.hash(again.surface)).toBe(Bun.hash(faces["die_a:3"].surface));
  const material = await art.material(LOOKS.die_a.material);
  const patch = materialPatch(material, faceSeed(LOOKS.die_a, 3), keepsGrain(LOOKS.die_a));
  expect(Bun.hash(patch.pixels.data)).toBe(Bun.hash(sources.patch.pixels.data));
});

// Each case changes one value of a look and says where on the face that must and must not show.
test("a look's values each change what they name", async () => {
  const base = LOOKS.die_a;
  const sources = await art.sources("die_a", 0);
  const before = renderFace(base, 0, sources).surface;
  const changed = (other: Float64Array, x0: number, y0: number, x1: number, y1: number) => {
    let sum = 0;
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++)
        for (let k = 0; k < 3; k++) sum += Math.abs(other[(y * SIZE + x) * 3 + k] - before[(y * SIZE + x) * 3 + k]);
    return sum / ((x1 - x0) * (y1 - y0) * 3);
  };
  const corner = (surface: Float64Array) => changed(surface, 4, 4, 28, 28);
  const middle = (surface: Float64Array) => changed(surface, 52, 52, 76, 76);

  const bigger = renderFace({ ...base, pipSize: 2.4 }, 0, sources).surface;
  expect(changed(bigger, 40, 40, 88, 88)).toBeGreaterThan(2);
  expect(corner(bigger)).toBeLessThan(0.5);

  const darker = renderFace({ ...base, body: [0.4, 0, 0.024] }, 0, sources).surface;
  expect(corner(darker)).toBeGreaterThan(40);

  const deeper = renderFace({ ...base, engrave: 0.2 }, 0, sources).surface;
  expect(middle(deeper)).toBeGreaterThan(5);
  expect(corner(deeper)).toBe(0);

  const rougher = renderFace({ ...base, contrast: 1.5 }, 0, sources).surface;
  expect(corner(rougher)).toBeGreaterThan(0.5);

  const cleaner = renderFace({ ...base, grime: 0 }, 0, sources).surface;
  const dirtier = renderFace({ ...base, grime: 1 }, 0, sources).surface;
  expect(changed(cleaner, 0, 0, SIZE, SIZE)).toBeGreaterThan(0);
  expect(changed(dirtier, 0, 0, SIZE, SIZE)).toBeGreaterThan(changed(cleaner, 0, 0, SIZE, SIZE));

  expect(renderFace({ ...base, wear: 0.9 }, 0, sources).surface).toEqual(before);
  const seeded = renderFace({ ...base, seed: base.seed + 1 }, 0, sources);
  expect(seeded.edgeNoise).not.toEqual(renderFace(base, 0, sources).edgeNoise);
});

test("the devil's head and the art faces are drawn from the game's art", async () => {
  expect(LOOKS.die_jimbo.art).toEqual({ value: DEVIL, kind: "picture" });
  const devil = await art.devil();
  expect([devil.width, devil.height, devil.channels]).toEqual([SIZE, SIZE, 1]);
  const covered = devil.data.reduce((sum, v) => sum + v / 255, 0) / devil.data.length;
  expect(covered).toBeGreaterThan(0.05);
  expect(covered).toBeLessThan(0.5);
  // Jimbo's face has colours no blue body has: the reds of his hat.
  const jimbo = faces[`die_balatro:${DEVIL}`].surface;
  let red = 0;
  for (let i = 0; i < jimbo.length; i += 3) if (jimbo[i] > jimbo[i + 2] + 60) red++;
  expect(red).toBeGreaterThan(200);
});
