import io
import json
import struct
import tomllib
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

from PIL import Image

import strip
from faces import ASSETS
from strip import Die, Layout, Preset

ROOT = Path(__file__).parent
DIST, PREVIEWS = ROOT / "dist", ROOT / "previews"
MOD_ID = "LuckLaidBare"
# Must equal the modid in mod.manifest: mod_order.txt lists mods by id, and some mod managers write folder names into it.
FOLDER = "luck_laid_bare"
TEXTURES = f"Libs/UI/Textures/{MOD_ID}"
DESCRIPTION_SIZE = 38


def read_dice() -> list[Die]:
    dice = json.loads((ASSETS / "dice.json").read_text(encoding="utf-8"))
    return [Die(d["name"], d["title"], d["icon"], d["ui_info"], tuple(d["values"]), tuple(d["weights"])) for d in dice]


def read_presets() -> dict[str, Preset]:
    return {name: Preset(**settings) for name, settings in tomllib.loads((ROOT / "presets.toml").read_text(encoding="utf-8")).items()}


def dds(image: Image.Image) -> bytes:
    width, height = image.size
    masks = (0x00FF0000, 0x0000FF00, 0x000000FF, 0xFF000000)
    pixel_format = (32, 0x41, 0, 32, *masks)
    header = struct.pack("<4s7I44x8I5I", b"DDS ", 124, 0x100F, height, width, width * 4, 0, 1, *pixel_format, 0x1000, 0, 0, 0, 0)
    return header + image.tobytes("raw", "BGRA")


def description(die: Die, layout: Layout, text: str) -> str:
    img = f"<img src='img://{TEXTURES}/{die.ui_info}.dds' width='{strip.IMG_WIDTH}' height='{layout.img_height}'/>"
    return f"<p align='left'>{img}</p><font size='{DESCRIPTION_SIZE}'><br/></font>{text}"


def localization_xml(rows: list[tuple[str, str, str]]) -> str:
    table = ET.Element("Table")
    for cells in rows:
        row = ET.SubElement(table, "Row")
        for value in cells:
            ET.SubElement(row, "Cell").text = value
    return ET.tostring(table, encoding="unicode")


def zip_bytes(files: dict[str, bytes | str]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in files.items():
            z.writestr(name, data)
    return buffer.getvalue()


def build_mod(name: str, dice: list[Die], layout: Layout, images: list[Image.Image], languages: dict[str, dict[str, str]]) -> None:
    textures = {f"{TEXTURES}/{die.ui_info}.dds": dds(image) for die, image in zip(dice, images, strict=True)}
    files = {
        "mod.manifest": (ROOT / "mod.manifest").read_bytes(),
        "Data/lucklaidbare_textures.pak": zip_bytes(textures),
    }
    for pak, texts in languages.items():
        rows = [(d.ui_info, texts[d.ui_info], description(d, layout, texts[d.ui_info])) for d in dice if texts.get(d.ui_info)]
        files[f"Localization/{pak}"] = zip_bytes({"luck_laid_bare.xml": localization_xml(rows)})
    out = DIST / f"{MOD_ID}_{name}.zip"
    out.write_bytes(zip_bytes({f"{FOLDER}/{path}": data for path, data in files.items()}))
    print(f"{out.name}: {len(dice)} dice, {len(languages)} languages, {layout.width}x{layout.height} textures")


def save_preview(name: str, images: list[Image.Image], layout: Layout) -> None:
    sheet = Image.new("RGBA", (layout.width * 2, layout.height * -(-len(images) // 2)))
    for i, image in enumerate(images):
        sheet.paste(image, (i % 2 * layout.width, i // 2 * layout.height))
    sheet.save(PREVIEWS / f"{name}.png")


def main() -> None:
    dice = read_dice()
    languages = json.loads((ASSETS / "descriptions.json").read_text(encoding="utf-8"))
    DIST.mkdir(exist_ok=True)
    PREVIEWS.mkdir(exist_ok=True)
    for name, preset in read_presets().items():
        layout = strip.layout(dice, preset)
        images = [strip.render(die, preset, layout) for die in dice]
        build_mod(name, dice, layout, images, languages)
        save_preview(name, images, layout)


if __name__ == "__main__":
    main()
