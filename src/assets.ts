import { join } from "node:path";
import { decodePng } from "./codecs/png.ts";
import {
  devilMask,
  type Face,
  type FaceSources,
  faceSeed,
  keepsGrain,
  type MaterialPatch,
  materialPatch,
  measurePalette,
  renderFace,
  SIZE,
} from "./core/face.ts";
import { LOOKS, type Look, modelOf } from "./core/looks.ts";
import { type Bitmap, crop, dropAlpha } from "./core/raster.ts";
import { type Font, labelGlyphs } from "./core/font.ts";
import { type Die, type Glyphs, type Preset, preset } from "./core/strip.ts";

export const ROOT = join(import.meta.dir, "..");
export const ASSETS = join(ROOT, "assets");

export async function readPng(path: string): Promise<Bitmap> {
  return decodePng(await Bun.file(path).bytes());
}

export async function readJpeg(path: string): Promise<Bitmap> {
  return dropAlpha(decodePng(await new Bun.Image(path).png({ compressionLevel: 0 }).bytes()));
}

export async function readDice(): Promise<Die[]> {
  return Bun.file(join(ASSETS, "dice.json")).json();
}

export async function readFont(name: string): Promise<Font> {
  return Bun.file(join(ASSETS, "fonts", `${name}.json`)).json();
}

// The fonts descriptions are drawn in, the item panel's first.
const LABEL_FONTS = ["Kingdom Light Regular", "Kingdom Come Regular"];

export async function readLabelGlyphs(): Promise<Glyphs> {
  return labelGlyphs(await Promise.all(LABEL_FONTS.map(readFont)));
}

/** The presets of presets.toml by name, in the file's order. A setting no preset has is an error. */
export async function readPresets(): Promise<Record<string, Preset>> {
  const tables = Bun.TOML.parse(await Bun.file(join(ROOT, "presets.toml")).text()) as Record<string, Record<string, unknown>>;
  const known = new Set(Object.keys(preset({ label: "none" })));
  const presets: Record<string, Preset> = {};
  for (const [name, table] of Object.entries(tables)) {
    const settings: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(table)) {
      const setting = key.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());
      if (!known.has(setting)) throw new Error(`preset ${name} has an unknown setting ${key}`);
      settings[setting] = value;
    }
    if (typeof settings.label !== "string") throw new Error(`preset ${name} has no label`);
    presets[name] = preset(settings as Partial<Preset> & Pick<Preset, "label">);
  }
  return presets;
}

/** Loads what faces are drawn from out of assets/, each file once. */
export class Art {
  private readonly cache = new Map<string, Promise<unknown>>();

  private once<T>(key: string, load: () => Promise<T>): Promise<T> {
    if (!this.cache.has(key)) this.cache.set(key, load());
    return this.cache.get(key) as Promise<T>;
  }

  material(name: string): Promise<Bitmap> {
    return this.once(`material ${name}`, () => readJpeg(join(ASSETS, "materials", `${name}.jpg`)));
  }

  icon(icon: string): Promise<Bitmap> {
    return this.once(`icon ${icon}`, () => readPng(join(ASSETS, "icons", `${icon}.png`)));
  }

  /** The six sides of a model's texture. */
  sides(model: string): Promise<Bitmap[]> {
    return this.once(`sides ${model}`, async () => {
      const strip = dropAlpha(await readPng(join(ASSETS, "textures", `${model}.png`)));
      return Array.from({ length: 6 }, (_, i) => crop(strip, i * SIZE, 0, SIZE, SIZE));
    });
  }

  devil(): Promise<Bitmap> {
    return this.once("devil", async () => devilMask(await readPng(join(ASSETS, "dice_sides.png"))));
  }

  patch(look: Look, value: number): Promise<MaterialPatch> {
    const grain = keepsGrain(look);
    const seed = faceSeed(look, value);
    return this.once(`patch ${look.material} ${seed} ${grain}`, async () => materialPatch(await this.material(look.material), seed, grain));
  }

  /** What one face of the die an icon shows is drawn from. */
  async sources(icon: string, value: number, look: Look = LOOKS[modelOf(icon)]): Promise<FaceSources> {
    const [patch, shown, sides, devil] = await Promise.all([
      this.patch(look, value),
      this.icon(icon),
      this.sides(modelOf(icon)),
      this.devil(),
    ]);
    const palette = await this.once(`palette ${icon}`, async () => measurePalette(shown));
    return { patch, palette, sides, devil };
  }

  face(icon: string, value: number): Promise<Face> {
    return this.once(`face ${icon} ${value}`, async () => renderFace(LOOKS[modelOf(icon)], value, await this.sources(icon, value)));
  }
}
