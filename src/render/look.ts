/** A colour in OKLab. */
export type Lab = readonly [number, number, number];

/** How a die looks. Lengths are in the game's pixels, where a face is 64 across. */
export interface Look {
  surface: Surface;
  pips: Pips;
  edge: Edge;
  /** 0 clean, 1 as dirty as the game's texture. */
  grime: number;
  /** Faces that show artwork in place of pips, by the game's value for the face. */
  art?: Readonly<Record<number, Art>>;
}

export interface Surface {
  material: Material;
  /** The photograph in `assets/materials/` the die's swatches of surface are cut from. */
  photo: string;
  colour: Lab;
  /** How much of the material's light and dark shows. */
  contrast: number;
  /** How much of the material's own colour shows. */
  tint: number;
  effect?: "nacre" | "patina";
  /** For a die whose colour is paint: how its paint has worn back to the bare material. */
  worn?: Wear;
}

/** How paint has worn away. */
export interface Wear {
  /** How far, in pixels, it has chipped back from its edge. */
  edges: number;
  /** How much shows through it in scuffs. */
  scuffs: number;
}

export type Material = "stone" | "marble" | "clay" | "plaster" | "steel" | "brass" | "bronze" | "copper" | "wood" | "painted wood" | "bone";

/** How the floor of a cut in a material comes out, from the tool that made it. */
export interface Tooling {
  /** How far the floor rises and falls, as a share of the cut's depth. */
  roughness: number;
  /** How many rises and falls there are across a face. */
  fineness: number;
  /** How much longer than wide they are, along the grain. */
  stretch: number;
  /** How far, in pixels, bits break away from the edge of a cut. */
  chipping: number;
  /** How steeply a cut's walls fall from its edge: 1 for 45 degrees. */
  slope: number;
}

/** What a material is like to light and to cut. */
export interface Substance extends Tooling {
  /** How much brighter than the flat a slope turned to the light is: high for polished metal, low for a matt surface. */
  shine: number;
  /** How much of a polished face's broad gleam the material has. */
  sheen: number;
  /** The colour of the bare material where paint has worn off it. */
  bare?: Lab;
}

const PUNCHED: Tooling = { roughness: 0.07, fineness: 22, stretch: 1, chipping: 0, slope: 1 };
const CHISELLED: Tooling = { roughness: 0.025, fineness: 48, stretch: 1, chipping: 0.6, slope: 1 };
const GOUGED: Tooling = { roughness: 0.05, fineness: 44, stretch: 6, chipping: 0.3, slope: 2 };
// A dimple cut to hold paint: shallower work than a bare pip, its marks mostly filled.
const DIMPLED: Tooling = { roughness: 0.02, fineness: 26, stretch: 2, chipping: 0, slope: 1 };
const PRESSED: Tooling = { roughness: 0.03, fineness: 12, stretch: 1, chipping: 0.3, slope: 1 };
const DRILLED: Tooling = { roughness: 0.015, fineness: 30, stretch: 1, chipping: 0.2, slope: 1 };

export const SUBSTANCES: Record<Material, Substance> = {
  steel: { ...PUNCHED, shine: 1.1, sheen: 1 },
  brass: { ...PUNCHED, shine: 1.1, sheen: 1 },
  bronze: { ...PUNCHED, shine: 1.1, sheen: 1 },
  copper: { ...PUNCHED, shine: 1.1, sheen: 0.85 },
  stone: { ...CHISELLED, shine: 0.9, sheen: 0 },
  marble: { ...CHISELLED, shine: 0.9, sheen: 0 },
  wood: { ...GOUGED, shine: 0.5, sheen: 0 },
  "painted wood": { ...DIMPLED, shine: 0.3, sheen: 0, bare: [0.741, 0.028, 0.066] },
  clay: { ...PRESSED, shine: 0.7, sheen: 0 },
  plaster: { ...PRESSED, shine: 0.7, sheen: 0 },
  bone: { ...DRILLED, shine: 0.8, sheen: 0 },
};

export interface Pips {
  radius: number;
  /** 0 round and on the grid, 1 hand-cut. */
  wobble: number;
  style: Carved | Ringed;
  /** Paint in the cuts; on the flat where a cut has no depth. */
  paint?: Paint;
  /** Dark pigment rubbed into the cuts, gathered where they are deepest and most enclosed: 0 none, 1 as dark as it gets. */
  pigment?: number;
}

export interface Carved {
  kind: "carved";
  depth: number;
  /** 0 flat floor, 1 bowl. */
  roundness: number;
}

export interface Paint {
  colour: Lab;
  worn?: Wear;
}

/** A ring cut around a dot. `ring` and `dot` are where the ring's inner edge and the dot's edge lie, as shares of the radius. */
export interface Ringed {
  kind: "ringed";
  depth: number;
  ring: number;
  dot: number;
}

export interface Edge {
  /** Radius of the rounded corners. */
  corner: number;
  /** Width of the lit rim. */
  bevel: number;
  /** How far chips and dents eat into the outline. */
  wear: number;
}

/** Artwork is cut into the surface, inked onto it, or laid over the whole face as a picture. */
export interface Art {
  image: "skull" | "devil" | "joker";
  as: "carving" | "ink" | "picture";
}
