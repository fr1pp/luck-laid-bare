import type { Lab } from "./colour.ts";

/** The face value the devil's head (or Jimbo) stands on; pip faces are 0 to 5, one pip to six. */
export const DEVIL = 6;

export type Finish =
  "stone" | "plaster" | "clay" | "pinhole" | "metal" | "wood" | "painted" | "cartoon" | "porcelain" | "pearl" | "bone" | "copper";

/** Proportions of a ring-and-dot pip, as shares of its radius, and how deep each part is cut. */
export interface Rings {
  inner: number;
  dot: number;
  cut: number;
  dotCut: number;
  /** A point raised in the middle of the dot, three quarters of the ring's depth up. */
  point: number;
}

/** A face that shows the game's own art instead of pips: inked onto the surface, or set into it as a picture. */
export interface FaceArt {
  value: number;
  kind: "ink" | "picture";
}

export interface Look {
  finish: Finish;
  material: string;
  seed: number;
  /** Measured from the icon if null. */
  body: Lab | null;
  corner: number;
  wear: number;
  /** Of the material's lightness. */
  contrast: number;
  /** Of the material's colour. */
  chroma: number;
  /** 0 for perfectly round pips. */
  handmade: number;
  pipSize: number;
  /** Lightness of a pip's floor. */
  engrave: number;
  /** 0 for a flat-floored pip, 1 for a bowl. */
  dish: number;
  /** Dirt from the game's texture. */
  grime: number;
  grimeEverywhere: boolean;
  rings: Rings | null;
  paint: Lab | null;
  flatPaint: boolean;
  paintWear: number;
  art: FaceArt | null;
}

const DEFAULTS: Omit<Look, "finish" | "material" | "seed"> = {
  body: null,
  corner: 5,
  wear: 0.3,
  contrast: 1.0,
  chroma: 0.5,
  handmade: 1.0,
  pipSize: 1.65,
  engrave: 0.82,
  dish: 1.0,
  grime: 0.0,
  grimeEverywhere: false,
  rings: null,
  paint: null,
  flatPaint: false,
  paintWear: 0.0,
  art: null,
};

export const FINISHES: Record<Finish, Partial<Look>> = {
  stone: { handmade: 0.4, contrast: 0.45, chroma: 0.2, engrave: 0.6, corner: 2.5 },
  plaster: { handmade: 0.5, wear: 0.175, engrave: 0.72, dish: 0.2, grime: 0.4 },
  clay: { handmade: 0.3, engrave: 0.68, dish: 0.5, grime: 0.4, pipSize: 1.6 },
  pinhole: { wear: 0.2, engrave: 0.5, dish: 0.0, pipSize: 0.85 },
  metal: { handmade: 0.2, wear: 0.125, contrast: 0.8 },
  wood: { handmade: 0.5, wear: 0.175, corner: 7, engrave: 0.45, dish: 0.5 },
  painted: { handmade: 0.7, wear: 0.25 },
  cartoon: { handmade: 0.3, wear: 0.1, contrast: 0.6, chroma: 0.4 },
  porcelain: { handmade: 0.3, wear: 0.15, corner: 12 },
  pearl: { handmade: 0.3, wear: 0.15, corner: 12, contrast: 0.6, chroma: 0.3 },
  bone: { corner: 9, rings: { inner: 0.64, dot: 0.4, cut: 1.0, dotCut: 1.0, point: 0.0 } },
  copper: { contrast: 0.9, chroma: 0.6, rings: { inner: 0.46, dot: 0.32, cut: 0.75, dotCut: 0.6, point: 0.1 } },
};

const PAINTED: readonly Finish[] = ["painted", "cartoon", "porcelain", "pearl"];

/** Whether the pips are painted on rather than cut in. */
export function isPainted(look: Look): boolean {
  return PAINTED.includes(look.finish);
}

/** A finish's look, with any of its values overridden. */
export function look(finish: Finish, material: string, seed: number, overrides: Partial<Look> = {}): Look {
  return { ...DEFAULTS, ...FINISHES[finish], ...overrides, finish, material, seed };
}

/** How each of the game's die models looks, by model name. */
export const LOOKS: Record<string, Look> = {
  die_a: look("stone", "Rock030", 169083, { body: [0.67, 0.0, 0.024], grime: 0.4 }),
  die_b: look("stone", "Rock030", 169141, { body: [0.59, -0.002, 0.02], grime: 0.4 }),
  die_d: look("stone", "Rock030", 169257, { body: [0.66, -0.002, 0.01], grime: 1.0, grimeEverywhere: true }),
  die_o: look("plaster", "Plaster001", 169895, { body: [0.72, -0.005, -0.031] }),
  die_p: look("plaster", "Plaster001", 169953, { body: [0.66, -0.008, -0.03] }),
  die_l: look("clay", "Concrete034", 169721, { body: [0.58, 0.078, 0.069] }),
  die_m: look("clay", "Concrete034", 169779, { body: [0.62, 0.053, 0.065] }),
  die_e: look("pinhole", "Concrete034", 169315, { body: [0.72, 0.027, 0.072] }),
  die_f: look("pinhole", "Concrete034", 169373, { body: [0.8, 0.02, 0.058] }),
  die_i: look("metal", "Metal042A", 169547),
  die_j: look("metal", "Metal009", 169605, { body: [0.76, -0.004, -0.01], contrast: 0.3, chroma: 0.2, engrave: 0.75 }),
  die_k: look("metal", "Metal047A", 169663, { body: [0.65, 0.042, 0.046], contrast: 0.3, chroma: 0.2 }),
  die_q: look("metal", "Metal042A", 170011, { body: [0.8, 0.022, 0.125] }),
  die_q_devil: look("metal", "Metal042A", 208620, { body: [0.8, 0.022, 0.125] }),
  die_g: look("wood", "Wood066", 169431, { body: [0.42, 0.03, 0.032] }),
  die_h: look("wood", "Wood066", 169489, { body: [0.52, 0.032, 0.05] }),
  die_c: look("painted", "PaintedWood009A", 169199, { body: [0.47, -0.048, 0.062], paint: [0.76, -0.012, 0.15] }),
  die_r: look("painted", "PaintedWood007A", 170069, { body: [0.52, -0.026, -0.048] }),
  die_r_devil: look("painted", "PaintedWood007A", 208678, { body: [0.52, -0.026, -0.048] }),
  die_jimbo: look("cartoon", "PaintedWood008A", 195200, {
    body: [0.67, -0.027, -0.085],
    flatPaint: true,
    paintWear: 3.0,
    art: { value: DEVIL, kind: "picture" },
  }),
  die_kcd: look("porcelain", "Marble021", 181504, { body: [0.83, 0.0, 0.022] }),
  die_normal: look("pearl", "Marble021", 225704),
  die_teeth: look("bone", "Ivory001B", 218389, { grime: 0.6 }),
  dice_skull: look("bone", "Ivory001B", 226050, { grime: 0.85, art: { value: 1, kind: "ink" } }),
  die_cursed: look("copper", "Rock030", 202519, { body: [0.59, 0.06, 0.044] }),
};

/** Icons not named after the model they show. */
const MODELS: Record<string, string> = {
  dieSkull: "dice_skull",
  dieTeeth_a: "die_teeth",
  dieTeeth_b: "die_teeth",
  dieTeeth_c: "die_teeth",
  dieCursed: "die_cursed",
  die_balatro: "die_jimbo",
  problemovejParchant_pearlDice: "die_normal",
};

/** The model an icon shows. */
export function modelOf(icon: string): string {
  return MODELS[icon] ?? icon;
}
