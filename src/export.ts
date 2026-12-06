import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { Art, ASSETS, readDice, readLabelGlyphs } from "./assets.ts";
import { DIST } from "./build.ts";
import { encodePng } from "./codecs/png.ts";
import { SIZE } from "./core/face.ts";
import { DEVIL, LOOKS, modelOf } from "./core/looks.ts";
import { bitmap, paste } from "./core/raster.ts";

const WEB = join(DIST, "web");

// Writes dist/web/: the renderer bundled for browsers, and what it draws from, with each face's
// material patch already cut and cleaned so a page needs neither the materials nor that work.
async function main(): Promise<void> {
  const [dice, glyphs] = await Promise.all([readDice(), readLabelGlyphs()]);
  const art = new Art();
  await rm(WEB, { recursive: true, force: true });
  await mkdir(join(WEB, "patches"), { recursive: true });
  await mkdir(join(WEB, "sides"), { recursive: true });

  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "core", "index.ts")],
    target: "browser",
    format: "esm",
    minify: true,
  });
  if (!built.success) throw new AggregateError(built.logs, "the renderer doesn't bundle for browsers");
  await Bun.write(join(WEB, "luck-laid-bare.js"), built.outputs[0]);

  const models: Record<string, unknown> = {};
  const palettes: Record<string, unknown> = {};
  for (const die of dice) {
    const model = modelOf(die.icon);
    const look = LOOKS[model];
    palettes[die.icon] = (await art.sources(die.icon, die.values[0])).palette;
    // A model's faces: one pip to six, and the devil's head if any die shows it.
    const known = models[model] as { values: number[] } | undefined;
    const values = [...new Set([...(known?.values ?? [0, 1, 2, 3, 4, 5]), ...die.values])].sort((a, b) => a - b);
    if (known && known.values.length === values.length) continue;
    const material = await art.material(look.material);
    const patches = bitmap(values.length * SIZE, SIZE, 3);
    for (const [i, value] of values.entries()) paste(patches, (await art.patch(look, value)).pixels, i * SIZE, 0);
    await Bun.write(join(WEB, "patches", `${model}.png`), encodePng(patches));
    await Bun.write(join(WEB, "sides", `${model}.png`), Bun.file(join(ASSETS, "textures", `${model}.png`)));
    models[model] = {
      look,
      values,
      material: { width: material.width, height: material.height },
      patches: `patches/${model}.png`,
      sides: `sides/${model}.png`,
    };
  }
  await Bun.write(join(WEB, "devil.png"), encodePng(await art.devil()));
  const manifest = {
    size: SIZE,
    devil: { value: DEVIL, mask: "devil.png" },
    dice: dice.map((die) => ({ ...die, model: modelOf(die.icon) })),
    models,
    palettes,
    glyphs,
  };
  await Bun.write(join(WEB, "manifest.json"), JSON.stringify(manifest));

  const size = async (path: string) => `${(Bun.file(join(WEB, path)).size / 1024).toFixed(0)} KB`;
  const gzipped = `${(Bun.gzipSync(await Bun.file(join(WEB, "luck-laid-bare.js")).bytes()).length / 1024).toFixed(0)} KB`;
  console.log(
    `dist/web: renderer ${await size("luck-laid-bare.js")} (${gzipped} gzipped), manifest ${await size("manifest.json")}, ${Object.keys(models).length} models`,
  );
}

await main();
