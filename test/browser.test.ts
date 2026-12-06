import { expect, test } from "bun:test";
import { join } from "node:path";
import { Art, ROOT } from "../src/assets.ts";

// The renderer as a page would load it: bundled for browsers, given decoded pixels, asked to draw a look a visitor edited.
test("the renderer bundles for browsers and draws an edited look from a kept patch", async () => {
  const built = await Bun.build({ entrypoints: [join(ROOT, "src", "core", "index.ts")], target: "browser", format: "esm", minify: true });
  expect(built.success).toBe(true);
  expect(built.outputs.length).toBe(1);
  const code = await built.outputs[0].text();
  expect(code).not.toMatch(/\bBun\.|node:|\brequire\(|\bprocess\./);
  expect(code.length).toBeLessThan(60_000);

  const path = join(ROOT, "dist", "test-renderer.mjs");
  await Bun.write(path, code);
  const core: typeof import("../src/core/index.ts") = await import(path);
  await Bun.file(path).delete();

  const art = new Art();
  const look = core.LOOKS[core.modelOf("die_a")];
  const material = await art.material(look.material);
  const patch = core.materialPatch(material, core.faceSeed(look, 2), core.keepsGrain(look));
  const sources = {
    patch,
    palette: core.measurePalette(await art.icon("die_a")),
    sides: await art.sides("die_a"),
    devil: await art.devil(),
  };
  const face = core.renderFace(look, 2, sources);
  expect(Bun.hash(face.surface)).toBe(Bun.hash((await art.face("die_a", 2)).surface));

  const edited = core.renderFace({ ...look, pipSize: 1.2, wear: 0.6, grime: 0.9, body: [0.5, 0.05, 0.03] }, 2, sources);
  expect(edited.surface).not.toEqual(face.surface);
  expect(edited.look.wear).toBe(0.6);

  const die = {
    name: "edited",
    title: "Edited",
    icon: "die_a",
    ui_info: "ui_edited",
    values: [0, 1, 2, 3, 4, 5],
    weights: [1, 1, 1, 1, 1, 1],
  };
  const glyphs = core.labelGlyphs([await Bun.file(join(ROOT, "assets", "fonts", "Kingdom Light Regular.json")).json()]);
  const plain = core.preset({ label: "none", glow: false });
  const strip = core.renderStrip([{ die, side: 2, face: edited }], plain, core.layout([die], plain, glyphs), glyphs);
  expect(strip.channels).toBe(4);
  expect(strip.data.some((v) => v > 0)).toBe(true);
});
