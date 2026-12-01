import io
import itertools
import json
import os
import re
import shutil
import struct
import xml.etree.ElementTree as ET
import zipfile
import zlib
from pathlib import Path

import numpy as np
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from PIL import Image

import faces
from faces import ASSETS

FONTS = "Libs/UI/gfxfontlib_glyphs.gfx"
DEFINE_FONT_3 = 75
EM, TTF_EM = 1024 * 20, 2048
# 1 January 1970 in font timestamps, so that extracting again gives identical files.
UNIX_EPOCH = 0x7C25B080
MODELS = "Objects/manmade/task_specific_props/entertainment/games/dice/"
ICON = "Libs/UI/Textures/Icons/Items/{}_icon.dds"
SIDES, SIDE_CELLS = "Libs/UI/Textures/dice_sides.dds", (4, 78, 151, 224, 297, 370, 443)
# Where each value's face points on every die model: (axis, direction).
VALUE_AXES = ((2, 1), (1, 1), (0, -1), (0, 1), (1, -1), (2, -1))
# DXGI formats of the dice textures (BC1 and BC3, sRGB): the code Pillow reads them by, and bytes per 4x4 block.
FORMATS = {72: (b"DXT1", 8), 78: (b"DXT5", 16)}
DX10_HEADER = 148


class Paks:
    def __init__(self, game: Path, pattern: str, folder: str = ""):
        self.files = {}
        for path in sorted((game / "Data").glob(pattern)):
            pak = zipfile.ZipFile(path)
            for name in pak.namelist():
                if not name.lower().startswith(folder.lower()):
                    continue
                if name.lower() in self.files:
                    raise ValueError(f"{name} is in both {self.files[name.lower()][0].filename} and {path}")
                self.files[name.lower()] = (pak, name)

    def read(self, name: str) -> bytes:
        pak, entry = self.files[name.lower()]
        return pak.read(entry)

    def __contains__(self, name: str) -> bool:
        return name.lower() in self.files


def read_dice(game: Path) -> list[dict]:
    dice = {}
    with zipfile.ZipFile(game / "Data" / "Tables.pak") as pak:
        for entry in sorted(pak.namelist()):
            # item__system.xml only holds a developer test die.
            if not re.fullmatch(r"Libs/Tables/item/item.*\.xml", entry, re.IGNORECASE) or entry.lower().endswith("__system.xml"):
                continue
            for el in ET.fromstring(pak.read(entry)).iter("Die"):
                values, weights = ([int(v) for v in el.get(key).split()] for key in ("SideValues", "SideWeights"))
                die = {
                    "name": el.get("Name"),
                    "icon": el.get("IconId"),
                    "ui_info": el.get("UIInfo"),
                    "ui_name": el.get("UIName"),
                    "values": values,
                    "weights": weights,
                    "model": Path(el.get("Model")).name.removesuffix(".cgf"),
                    "material": Path(el.get("Material", "")).name,
                }
                other = dice.setdefault(die["ui_info"], die)
                if (other["values"], other["weights"]) != (values, weights):
                    raise ValueError(f"{other['name']} and {die['name']} share {die['ui_info']} but roll differently")
    return list(dice.values())


def read_descriptions(pak_path: Path, keys: set[str]) -> dict[str, str]:
    strings = {}
    with zipfile.ZipFile(pak_path) as pak:
        for entry in pak.namelist():
            if not entry.startswith("text_ui_"):
                continue
            for row in ET.fromstring(pak.read(entry)).iter("Row"):
                cells = [c.text or "" for c in row.iter("Cell")]
                if cells and cells[0] in keys:
                    strings[cells[0]] = cells[-1].strip()
    return strings


def streamed_texture(paks: Paks, path: str) -> Image.Image:
    header = paks.read(path)
    height, width = struct.unpack_from("<II", header, 12)
    (code,) = struct.unpack_from("<I", header, 128)
    if code not in FORMATS:
        raise ValueError(f"{path} is in DXGI format {code}, which extraction doesn't read")
    fourcc, block = FORMATS[code]
    size = -(-width // 4) * -(-height // 4) * block
    # Larger textures keep their mips in numbered parts, the largest in the highest.
    part = 0
    while f"{path}.{part + 1}" in paks:
        part += 1
    pixels = (paks.read(f"{path}.{part}") if part else header[DX10_HEADER:])[:size]
    legacy = struct.pack("<4s7I44x2I4s20x5I", b"DDS ", 124, 0x81007, height, width, size, 0, 1, 32, 4, fourcc, 0x1000, 0, 0, 0, 0)
    return Image.open(io.BytesIO(legacy + pixels)).convert("RGBA")


def face_boxes(cgfm: bytes, model: str) -> dict[tuple[int, int], tuple[float, float, float, float]]:
    _, _, count, table = struct.unpack_from("<4sIII", cgfm)
    streams = {}
    for i in range(count):
        kind, _, _, _, offset = struct.unpack_from("<HHIII", cgfm, table + 16 * i)
        if kind == 0x1016:
            _, stream, items, size = struct.unpack_from("<4I", cgfm, offset)
            # The first mesh is the die itself; any later ones are its lower details.
            streams.setdefault(stream, np.frombuffer(cgfm, np.uint8, items * size, offset + 24).reshape(items, size))
    vertices, indices = streams[15], streams[5]
    position = np.ascontiguousarray(vertices[:, :6]).view("<f2").astype(float)
    uv = np.ascontiguousarray(vertices[:, 12:16]).view("<f2").astype(float)
    triangles = np.ascontiguousarray(indices).view(f"<u{indices.shape[1]}").reshape(-1, 3)

    corners = position[triangles]
    normal = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    normal /= np.maximum(np.linalg.norm(normal, axis=1), 1e-12)[:, None]
    boxes = {}
    for axis, sign in VALUE_AXES:
        facing = triangles[normal[:, axis] * sign >= 0.97]
        if not len(facing):
            raise ValueError(f"no side of {model} faces axis {axis} {'+' if sign > 0 else '-'}")
        depth = position[facing][:, :, axis].mean(axis=1) * sign
        facing = facing[depth > 0.7 * depth.max()]
        centres = uv[facing].mean(axis=1)
        middle = np.sort(centres, axis=0)[len(centres) // 2]
        points = uv[facing[(np.abs(centres - middle) < 0.2).all(axis=1)]].reshape(-1, 2)
        boxes[axis, sign] = (*points.min(axis=0), *points.max(axis=0))
    return boxes


def face_strip(paks: Paks, model: str, material: str) -> Image.Image:
    if not material:
        material = re.search(rb"objects/manmade/[\w/]+", paks.read(f"{MODELS}{model}.cgf")).group().decode().rsplit("/", 1)[-1]
    diffuse = re.search(r'File="\./(\w+)\.tif" Map="Diffuse"', paks.read(f"{MODELS}{material}.mtl").decode()).group(1)
    texture = streamed_texture(paks, f"{MODELS}{diffuse}.dds")
    boxes = face_boxes(paks.read(f"{MODELS}{model}.cgfm"), model)
    strip = Image.new("RGB", (6 * faces.SIZE, faces.SIZE))
    for value, side in enumerate(VALUE_AXES):
        left, top, right, bottom = boxes[side]
        # Hugo's skull reaches past the flat of its face.
        inset = -0.12 if (model, value) == faces.SKULL else 0.03
        dx, dy = (right - left) * inset, (bottom - top) * inset
        box = [
            round(v * size)
            for v, size in zip((left + dx, top + dy, right - dx, bottom - dy), texture.size * 2, strict=True)
        ]
        face = texture.crop(box).resize((faces.SIZE, faces.SIZE), Image.Resampling.LANCZOS)
        strip.paste(face.convert("RGB"), (value * faces.SIZE, 0))
    return strip


class Bits:
    def __init__(self, data: bytes):
        self.data, self.pos = data, 0

    def unsigned(self, n: int) -> int:
        value = 0
        for _ in range(n):
            value = value << 1 | self.data[self.pos >> 3] >> (7 - (self.pos & 7)) & 1
            self.pos += 1
        return value

    def signed(self, n: int) -> int:
        value = self.unsigned(n)
        return value - (1 << n) if n and value >> (n - 1) else value


def draw_glyph(shape: bytes, pen: TTGlyphPen) -> None:
    bits = Bits(shape)
    fill_bits, line_bits = bits.unsigned(4), bits.unsigned(4)
    x = y = 0
    drawing = False

    def point(px: int, py: int) -> tuple[int, int]:
        return round(px * TTF_EM / EM), round(-py * TTF_EM / EM)

    while True:
        if not bits.unsigned(1):
            flags = bits.unsigned(5)
            if flags & 1 or not flags:
                if drawing:
                    pen.closePath()
                if not flags:
                    return
                n = bits.unsigned(5)
                x, y = bits.signed(n), bits.signed(n)
                pen.moveTo(point(x, y))
                drawing = True
            bits.unsigned(fill_bits * (bool(flags & 2) + bool(flags & 4)) + line_bits * bool(flags & 8))
            continue
        straight, n = bits.unsigned(1), bits.unsigned(4) + 2
        if straight:
            if bits.unsigned(1):
                x, y = x + bits.signed(n), y + bits.signed(n)
            elif bits.unsigned(1):
                y += bits.signed(n)
            else:
                x += bits.signed(n)
            pen.lineTo(point(x, y))
            continue
        cx, cy = x + bits.signed(n), y + bits.signed(n)
        x, y = cx + bits.signed(n), cy + bits.signed(n)
        pen.qCurveTo(point(cx, cy), point(x, y))


# A DefineFont3 tag of a Scaleform font library.
class Font:
    def __init__(self, tag: bytes):
        flags, name_length = tag[2], tag[4]
        self.tag = tag
        self.style = ("normal", "bold", "italic", "bold italic")[flags & 3]
        self.name = tag[5 : 5 + name_length].rstrip(b"\0").decode()
        self.table = 5 + name_length + 2
        (self.count,) = struct.unpack_from("<H", tag, self.table - 2)
        offset = "I" if flags & 8 else "H"
        self.offsets = struct.unpack_from(f"<{self.count + 1}{offset}", tag, self.table)
        self.codes_at = self.table + self.offsets[self.count]
        self.ascent, self.descent = struct.unpack_from("<hh", tag, self.codes_at + 2 * self.count)

    def glyphs(self) -> dict[int, tuple[int, bytes]]:
        codes = struct.unpack_from(f"<{self.count}H", self.tag, self.codes_at)
        advances = struct.unpack_from(f"<{self.count}h", self.tag, self.codes_at + 2 * self.count + 6)
        shapes = [self.tag[self.table + a : self.table + b] for a, b in itertools.pairwise(self.offsets)]
        return {c: (a, s) for c, a, s in zip(codes, advances, shapes, strict=True)}


def swf_tags(data: bytes):
    data = zlib.decompress(data[8:]) if data[:3] in (b"CFX", b"CWS") else data[8:]
    pos = (5 + 4 * (data[0] >> 3) + 7) // 8 + 4
    while pos < len(data):
        (header,) = struct.unpack_from("<H", data, pos)
        code, length, pos = header >> 6, header & 0x3F, pos + 2
        if length == 0x3F:
            (length,) = struct.unpack_from("<I", data, pos)
            pos += 4
        yield code, data[pos : pos + length]
        pos += length


def write_ttf(font: Font) -> None:
    glyphs, advances, cmap = {".notdef": TTGlyphPen(None).glyph()}, {".notdef": (0, 0)}, {}
    for code, (advance, shape) in font.glyphs().items():
        name, pen = f"uni{code:04X}", TTGlyphPen(None)
        draw_glyph(shape, pen)
        glyphs[name], advances[name], cmap[code] = pen.glyph(), (round(advance * TTF_EM / EM), 0), name
    style = "" if font.style == "normal" else font.style.title()
    builder = FontBuilder(TTF_EM, isTTF=True)
    builder.setupGlyphOrder(list(glyphs))
    builder.setupCharacterMap(cmap)
    builder.setupGlyf(glyphs)
    builder.setupHorizontalMetrics({name: (width, getattr(glyphs[name], "xMin", 0)) for name, (width, _) in advances.items()})
    builder.setupHorizontalHeader(ascent=round(font.ascent * TTF_EM / EM), descent=-round(font.descent * TTF_EM / EM))
    builder.setupNameTable({"familyName": font.name, "styleName": style or "Regular"})
    builder.setupOS2()
    builder.setupPost()
    builder.font["head"].created = builder.font["head"].modified = UNIX_EPOCH
    builder.font.recalcTimestamp = False
    builder.save(ASSETS / "fonts" / f"{' '.join(filter(None, (font.name, style)))}.ttf")


def write_json(name: str, value: object) -> None:
    (ASSETS / name).write_text(json.dumps(value, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def main() -> None:
    game = Path(os.environ["KCD2"])
    ui, objects = Paks(game, "IPL_GameData.pak", "Libs/UI/"), Paks(game, "*Objects*.pak", MODELS)
    for folder in ("icons", "textures", "fonts"):
        shutil.rmtree(ASSETS / folder, ignore_errors=True)
        (ASSETS / folder).mkdir(parents=True)
    build = json.loads((game / "whdlversions.json").read_text(encoding="utf-8"))
    write_json("game_version.json", {"branch": build["Preset"]["Branch"]["Name"], "assembly": build["Assembly"]["Id"]})

    dice, looks = read_dice(game), {}
    for die in dice:
        icon, model, material = die["icon"], die.pop("model"), die.pop("material")
        look = faces.MODELS.get(icon, icon)
        if look not in faces.LOOKS:
            raise ValueError(f"{die['name']} has icon {icon}, which has no look in faces.py")
        source = (model, material if look == model else "")
        if looks.setdefault(look, source) != source:
            raise ValueError(f"dice that look like {look} have different textures: {looks[look]} and {source}")
        Image.open(io.BytesIO(ui.read(ICON.format(icon)))).convert("RGBA").save(ASSETS / "icons" / f"{icon}.png")
    for look, (_, material) in looks.items():
        face_strip(objects, look, material).save(ASSETS / "textures" / f"{look}.png")
    english = read_descriptions(game / "Localization" / "English_xml.pak", {die["ui_name"] for die in dice})
    for die in dice:
        die["title"] = english[die.pop("ui_name")]
    write_json("dice.json", dice)

    keys = {die["ui_info"] for die in dice}
    paks = sorted((game / "Localization").glob("*_xml.pak"))
    write_json("descriptions.json", {pak.name: read_descriptions(pak, keys) for pak in paks})

    sides, strip = Image.open(io.BytesIO(ui.read(SIDES))).convert("RGBA"), Image.new("RGBA", (7 * 64, 64))
    for i, left in enumerate(SIDE_CELLS):
        strip.paste(sides.crop((left, 0, left + 64, 64)), (i * 64, 0))
    strip.save(ASSETS / "dice_sides.png")
    for code, tag in swf_tags(ui.read(FONTS)):
        if code == DEFINE_FONT_3:
            write_ttf(Font(tag))
    print(f"{len(dice)} dice, {len(paks)} languages, from {build['Preset']['Branch']['Name']} assembly {build['Assembly']['Id']}")


if __name__ == "__main__":
    main()
