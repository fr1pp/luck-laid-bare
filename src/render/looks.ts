import type { Lab, Look, Pips, Surface } from "./look.ts";

type Kind = Omit<Look, "surface"> & { surface: Omit<Surface, "colour"> };

/** A die of a kind, in its own colour. */
function die(kind: Kind, colour: Lab, more: Partial<Look> = {}): Look {
  return { ...kind, surface: { ...kind.surface, colour }, ...more };
}

/** A kind's edge, as worn as one die of the kind is. */
function worn(kind: Kind, wear: number): Pick<Look, "edge"> {
  return { edge: { ...kind.edge, wear } };
}

const stone: Kind = {
  surface: { material: "stone", photo: "Rock030", contrast: 0.45, tint: 0.2 },
  pips: { radius: 6.6, wobble: 0.4, style: { kind: "carved", depth: 2.8, roundness: 0.3 } },
  edge: { corner: 2.5, bevel: 1.5, wear: 0.3 },
  grime: 0.4,
};

const plaster: Kind = {
  surface: { material: "plaster", photo: "Plaster001", contrast: 1, tint: 0.5 },
  pips: { radius: 6.6, wobble: 0.5, style: { kind: "carved", depth: 1.96, roundness: 0.3 } },
  edge: { corner: 3, bevel: 2.5, wear: 0.175 },
  grime: 0.4,
};

const clay: Kind = {
  surface: { material: "clay", photo: "Concrete034", contrast: 1, tint: 0.5 },
  pips: { radius: 6.4, wobble: 0.3, style: { kind: "carved", depth: 2.24, roundness: 0.3 } },
  edge: { corner: 3, bevel: 2.5, wear: 0.3 },
  grime: 0.4,
};

const pinholed: Kind = {
  surface: { material: "clay", photo: "Concrete034", contrast: 1, tint: 0.5 },
  pips: { radius: 3.4, wobble: 1, style: { kind: "carved", depth: 3.5, roundness: 0.3 } },
  edge: { corner: 3, bevel: 2.5, wear: 0.2 },
  grime: 0,
};

const punched: Pips = { radius: 6.6, wobble: 0.2, style: { kind: "carved", depth: 1.6, roundness: 0 } };
// A metal die's corners are cut by a ball, only just.
const metalBall = { flat: 1.2, fall: 0.8, crease: 0.06 };
const metalEdge = { corner: 5, bevel: 2.5, wear: 0.125, ball: metalBall };
const brass: Kind = {
  surface: { material: "brass", photo: "Metal042A", contrast: 0.8, tint: 0.5 },
  pips: punched,
  edge: metalEdge,
  grime: 0,
};
const steel: Kind = {
  surface: { material: "steel", photo: "Metal009", contrast: 0.3, tint: 0.2 },
  pips: punched,
  edge: metalEdge,
  grime: 0,
};
const bronze: Kind = {
  surface: { material: "bronze", photo: "Metal047A", contrast: 0.3, tint: 0.2 },
  pips: punched,
  edge: metalEdge,
  grime: 0,
};

const wood: Kind = {
  surface: { material: "wood", photo: "Wood066", contrast: 1, tint: 0.5 },
  pips: { radius: 6.6, wobble: 0.5, style: { kind: "carved", depth: 3.85, roundness: 0.2 } },
  edge: { corner: 7, bevel: 5.25, wear: 0.175 },
  grime: 0,
};

const bone: Kind = {
  surface: { material: "bone", photo: "Ivory001B", contrast: 1, tint: 0.5, uneven: 0.5 },
  pips: { radius: 6.6, wobble: 1, style: { kind: "ringed", depth: 1.6, ring: 0.64, dot: 0.4 }, pigment: 0.9 },
  edge: { corner: 9, bevel: 6.3, wear: 0.3 },
  grime: 0.6,
};

const DEVIL = { 6: { image: "devil", as: "carving" } } as const;
const scuffed = { edges: 0, scuffs: 0.75 };

// Painted on the flat, with marks where the blue shows through.
const blue: Look = {
  surface: { material: "wood_painted", photo: "PaintedWood007A", colour: [0.549, -0.028, -0.051], contrast: 1, tint: 0.5 },
  pips: {
    radius: 6.6,
    wobble: 0.7,
    style: { kind: "carved", depth: 0, roundness: 0.2 },
    paint: { colour: [0.815, -0.01, 0.006], worn: scuffed },
  },
  edge: { corner: 5, bevel: 2.5, wear: 0.15 },
  grime: 0,
};

const glazed: Kind = {
  surface: { material: "marble", photo: "Marble021", contrast: 1, tint: 0.5 },
  pips: { radius: 5.445, wobble: 0.3, style: { kind: "carved", depth: 0, roundness: 0.6 }, paint: { colour: [0.187, 0, 0.005] } },
  edge: { corner: 13, bevel: 2, wear: 0.03, ball: { flat: 1.05, fall: 0.9, crease: 0.05 } },
  grime: 0,
};

/** Each die's look, by the name of its icon in the game. */
export const LOOKS: Record<string, Look> = {
  die_a: die(stone, [0.709, 0, 0.026]),
  die_b: die(stone, [0.624, -0.002, 0.021], worn(stone, 0.8)),
  die_d: die(stone, [0.698, -0.002, 0.011], { grime: 0.6, ...worn(stone, 0.9) }),
  die_o: die(plaster, [0.762, -0.005, -0.033]),
  die_p: die(plaster, [0.698, -0.008, -0.032], worn(plaster, 0.45)),
  die_l: die(clay, [0.613, 0.083, 0.073], worn(clay, 0.4)),
  die_m: die(clay, [0.656, 0.057, 0.069], worn(clay, 0.25)),
  die_e: die(pinholed, [0.762, 0.029, 0.077], worn(pinholed, 0.3)),
  die_f: die(pinholed, [0.847, 0.021, 0.062], worn(pinholed, 0.15)),
  die_i: die(brass, [0.885, -0.004, 0.079]),
  die_q: die(brass, [0.847, 0.023, 0.133]),
  die_q_devil: die(brass, [0.847, 0.023, 0.133], { art: DEVIL }),
  die_j: die(steel, [0.805, -0.004, -0.011]),
  die_k: die(bronze, [0.688, 0.045, 0.049]),
  die_g: die(wood, [0.443, 0.032, 0.034], worn(wood, 0.3)),
  die_h: die(wood, [0.549, 0.034, 0.053]),
  // The one die whose pips are cut and then painted.
  die_c: {
    surface: { material: "wood_painted", photo: "PaintedWood009A", colour: [0.496, -0.051, 0.066], contrast: 1, tint: 0.5 },
    pips: { radius: 6, wobble: 0.7, style: { kind: "carved", depth: 1.5, roundness: 0.3 }, paint: { colour: [0.805, -0.013, 0.159] } },
    edge: { corner: 5, bevel: 2.5, wear: 0.15 },
    grime: 0,
  },
  die_r: blue,
  die_r_devil: blue,
  die_balatro: {
    surface: {
      material: "wood_painted",
      photo: "PaintedWood008A",
      colour: [0.709, -0.029, -0.09],
      contrast: 0.6,
      tint: 0.4,
      worn: { edges: 1.5, scuffs: 0.6 },
    },
    pips: {
      radius: 6.6,
      wobble: 0.3,
      style: { kind: "carved", depth: 0, roundness: 0.6 },
      paint: { colour: [0.185, 0.012, 0.005], worn: scuffed },
    },
    edge: { corner: 5, bevel: 2.5, wear: 0.1 },
    grime: 0,
    art: { 6: { image: "joker", as: "picture" } },
  },
  die_kcd: die(glazed, [0.879, 0, 0.023]),
  problemovejParchant_pearlDice: die(
    { ...glazed, surface: { material: "marble", photo: "Marble021", contrast: 0.6, tint: 0.3, effect: "nacre" } },
    [0.728, 0.05, -0.032],
  ),
  dieSkull: die(bone, [0.748, -0.004, 0.015], { grime: 0.85, art: { 1: { image: "skull", as: "carving" } } }),
  dieTeeth_a: die(bone, [0.727, -0.003, 0.015], { art: DEVIL }),
  dieTeeth_b: die(bone, [0.704, 0.001, 0.039], { art: DEVIL, ...worn(bone, 0.45) }),
  dieTeeth_c: die(bone, [0.549, -0.002, 0.011], { art: DEVIL }),
  dieCursed: die(
    {
      surface: { material: "copper", photo: "Rock030", contrast: 0.9, tint: 0.6, effect: "patina" },
      pips: { radius: 6.6, wobble: 1, style: { kind: "ringed", depth: 1.2, ring: 0.46, dot: 0.32 }, pigment: 0.5 },
      edge: { ...metalEdge, wear: 0.5 },
      grime: 0,
    },
    [0.624, 0.064, 0.047],
  ),
};
