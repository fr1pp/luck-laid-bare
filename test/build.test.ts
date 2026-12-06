import { expect, test } from "bun:test";
import { join } from "node:path";
import { ASSETS, ROOT, readDice } from "../src/assets.ts";
import { modZip } from "../src/build.ts";
import { ZipReader } from "../src/codecs/zip.ts";
import { bitmap } from "../src/core/raster.ts";
import type { Die } from "../src/core/strip.ts";

async function unzip(bytes: Uint8Array, name: string): Promise<Map<string, Uint8Array>> {
  const path = join(ROOT, "dist", name);
  await Bun.write(path, bytes);
  const reader = await ZipReader.open(path);
  const files = new Map<string, Uint8Array>();
  for (const entry of reader.names()) files.set(entry, await reader.read(entry));
  await Bun.file(path).delete();
  return files;
}

interface Node {
  name: string;
  children: (Node | string)[];
}

test("a mod is a manifest, a pak of textures and a pak of descriptions per language", async () => {
  const dice: Die[] = [
    { name: "a", title: "A", icon: "die_a", ui_info: "ui_in_a", values: [0, 1, 2, 3, 4, 5], weights: [1, 1, 1, 1, 1, 1] },
    { name: "b", title: "B", icon: "die_b", ui_info: "ui_in_b", values: [0, 1, 2, 3, 4, 5], weights: [1, 1, 1, 1, 1, 2] },
  ];
  const at = { width: 461, height: 86, left: 11, top: 11, pitch: 75, hang: 15 };
  const image = bitmap(461, 86, 4);
  image.data.set([10, 20, 30, 40]);
  const languages = { "English_xml.pak": { ui_in_a: "Fish & <b>chips</b>", ui_in_b: "Plain" }, "Czech_xml.pak": { ui_in_a: "Ryba" } };
  const manifest = new TextEncoder().encode("<kcd_mod/>");
  const mod = await unzip(modZip(dice, at, [image, image], languages, manifest), "test-mod.zip");
  expect([...mod.keys()]).toEqual([
    "luck_laid_bare/mod.manifest",
    "luck_laid_bare/Data/lucklaidbare_textures.pak",
    "luck_laid_bare/Localization/English_xml.pak",
    "luck_laid_bare/Localization/Czech_xml.pak",
  ]);
  expect(mod.get("luck_laid_bare/mod.manifest")).toEqual(manifest);

  const textures = await unzip(mod.get("luck_laid_bare/Data/lucklaidbare_textures.pak") as Uint8Array, "test-textures.zip");
  expect([...textures.keys()]).toEqual(["Libs/UI/Textures/LuckLaidBare/ui_in_a.dds", "Libs/UI/Textures/LuckLaidBare/ui_in_b.dds"]);
  const dds = textures.get("Libs/UI/Textures/LuckLaidBare/ui_in_a.dds") as Uint8Array;
  expect(dds.length).toBe(128 + 461 * 86 * 4);
  expect([...dds.subarray(128, 132)]).toEqual([30, 20, 10, 40]);

  const english = await unzip(mod.get("luck_laid_bare/Localization/English_xml.pak") as Uint8Array, "test-english.zip");
  expect([...english.keys()]).toEqual(["luck_laid_bare.xml"]);
  const xml = new TextDecoder().decode(english.get("luck_laid_bare.xml"));
  const image0 =
    "<p align='left'><img src='img://Libs/UI/Textures/LuckLaidBare/ui_in_a.dds' width='661' height='123'/></p><font size='38'><br/></font>";
  expect(xml).toStartWith("<Table><Row><Cell>ui_in_a</Cell><Cell>Fish &amp; &lt;b&gt;chips&lt;/b&gt;</Cell><Cell>&lt;p align='left'&gt;");
  const table = Bun.XML.parse(xml, { compact: false }) as Node;
  const rows = table.children.map((row) => (row as Node).children.map((cell) => (cell as Node).children.join("")));
  expect(rows).toEqual([
    ["ui_in_a", "Fish & <b>chips</b>", `${image0}Fish & <b>chips</b>`],
    ["ui_in_b", "Plain", `${image0.replace("ui_in_a", "ui_in_b")}Plain`],
  ]);

  // A language without a die's description leaves the die's row out.
  const czech = await unzip(mod.get("luck_laid_bare/Localization/Czech_xml.pak") as Uint8Array, "test-czech.zip");
  expect((new TextDecoder().decode(czech.get("luck_laid_bare.xml")).match(/<Row>/g) ?? []).length).toBe(1);
});

test("the mod's folder is named after the manifest's mod id", async () => {
  const manifest = await Bun.file(join(ROOT, "mod.manifest")).text();
  expect(/<modid>(.*)<\/modid>/.exec(manifest)?.[1]).toBe("luck_laid_bare");
});

test("the extracted dice are whole: six sides, a title, a description in every language", async () => {
  const dice = await readDice();
  const languages: Record<string, Record<string, string>> = await Bun.file(join(ASSETS, "descriptions.json")).json();
  expect(dice.length).toBeGreaterThan(40);
  expect(new Set(dice.map((die) => die.ui_info)).size).toBe(dice.length);
  for (const die of dice) {
    expect(die.values.length).toBe(6);
    expect(die.weights.length).toBe(6);
    expect(die.weights.reduce((sum, w) => sum + w, 0)).toBeGreaterThan(0);
    expect(die.values.every((v) => Number.isInteger(v) && v >= 0 && v <= 6)).toBe(true);
    expect(die.title).not.toBe("");
    expect(languages["English_xml.pak"][die.ui_info]).toBeTruthy();
  }
  expect(Object.keys(languages).length).toBe(16);
});
