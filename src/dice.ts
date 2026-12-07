import { loadInputs } from "./assets.ts";
import type { Bitmap } from "./image.ts";
import { LOOKS } from "./render/looks.ts";
import { type Die, drawStrip, type Preset } from "./render/strip.ts";
import type { Font } from "./render/text.ts";

/** A die as extraction lists it. */
export interface ListedDie extends Die {
  title: string;
  ui_info: string;
}

/** Sides of dice in a row, each with the odds it has on its own die. `font` sets the labels. */
export async function renderSides(picks: { die: Die; side: number }[], preset: Preset, font: Font, scale = 1): Promise<Bitmap> {
  const slots = await Promise.all(
    picks.map(async ({ die, side }) => {
      const look = LOOKS[die.icon];
      if (!look) throw new Error(`${die.name} has icon ${die.icon}, which has no look in looks.ts`);
      return { die, side, look, inputs: await loadInputs(die.icon, die.values[side]) };
    }),
  );
  return drawStrip(slots, preset, font, scale);
}

/** A die's six faces with their labels. */
export function renderDie(die: Die, preset: Preset, font: Font, scale = 1): Promise<Bitmap> {
  return renderSides(
    die.values.map((_, side) => ({ die, side })),
    preset,
    font,
    scale,
  );
}
