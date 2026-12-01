import functools
import math
import random
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

from colour import to_lab, to_rgb

ASSETS = Path(__file__).parent / "assets"
SIZE = 128
SUPERSAMPLE = 4
DEVIL = 6
LIGHT = np.array((-0.45, -0.55, 0.70)) / math.hypot(0.45, 0.55, 0.70)
BRIGHTNESS = 1.08

# Where the face's edge runs, in the 64-pixel face: the same as on the game's own faces.
EDGE = (2.5, 4.5, 61.5, 59.5)

PIP_PITCH, PIP_RADIUS = 29.5, 8.1
PIP_GRID = (
    ((0, 0),),
    ((-1, -1), (1, 1)),
    ((-1, -1), (0, 0), (1, 1)),
    ((-1, -1), (1, -1), (-1, 1), (1, 1)),
    ((-1, -1), (1, -1), (0, 0), (-1, 1), (1, 1)),
    ((-1, -1), (1, -1), (-1, 0), (1, 0), (-1, 1), (1, 1)),
)
PIP_JITTER = 0.03

# Most the material's texture may lighten or darken the surface, in OKLab, so its specks never read as pips.
TEXTURE_CLIP = 0.06
MATERIAL_CROP = 320
PATINA = (0.52, -0.045, -0.010)
NACRE = ((0.071, 0.001), (0.007, -0.067))
BARE_WOOD = (0.70, 0.026, 0.062)

Lab = tuple[float, float, float]


# Proportions of a ring-and-dot pip, as shares of its radius, and how deep each part is cut.
@dataclass(frozen=True)
class Rings:
    inner: float = 0.64
    dot: float = 0.4
    cut: float = 1.0
    dot_cut: float = 1.0
    point: float = 0.0


@dataclass(frozen=True)
class Look:
    finish: str
    material: str
    seed: int
    body: Lab | None = None  # measured from the icon if None
    corner: float = 5
    wear: float = 0.3
    contrast: float = 1.0  # of the material's lightness
    chroma: float = 0.5  # of the material's colour
    handmade: float = 1.0  # 0 for perfectly round pips
    pip_size: float = 1.65
    engrave: float = 0.82  # lightness of a pip's floor
    dish: float = 1.0  # 0 for a flat-floored pip, 1 for a bowl
    grime: float = 0.0  # dirt from the game's texture
    grime_everywhere: bool = False
    rings: Rings | None = None
    paint: Lab | None = None
    flat_paint: bool = False
    paint_wear: float = 0.0

    @property
    def painted(self) -> bool:
        return self.finish in ("painted", "cartoon", "porcelain", "pearl")


def look(finish: str, material: str, seed: int, **kw) -> Look:
    return Look(finish, material, seed, **{**FINISHES[finish], **kw})


FINISHES = {
    "stone": {"handmade": 0.4, "contrast": 0.45, "chroma": 0.2, "engrave": 0.6, "corner": 2.5},
    "plaster": {"handmade": 0.5, "wear": 0.175, "engrave": 0.72, "dish": 0.2, "grime": 0.4},
    "clay": {"handmade": 0.3, "engrave": 0.68, "dish": 0.5, "grime": 0.4, "pip_size": 1.6},
    "pinhole": {"wear": 0.2, "engrave": 0.5, "dish": 0.0, "pip_size": 0.85},
    "metal": {"handmade": 0.2, "wear": 0.125, "contrast": 0.8},
    "wood": {"handmade": 0.5, "wear": 0.175, "corner": 7, "engrave": 0.45, "dish": 0.5},
    "painted": {"handmade": 0.7, "wear": 0.25},
    "cartoon": {"handmade": 0.3, "wear": 0.1, "contrast": 0.6, "chroma": 0.4},
    "porcelain": {"handmade": 0.3, "wear": 0.15, "corner": 12},
    "pearl": {"handmade": 0.3, "wear": 0.15, "corner": 12, "contrast": 0.6, "chroma": 0.3},
    "bone": {"corner": 9, "rings": Rings()},
    "copper": {"contrast": 0.9, "chroma": 0.6, "rings": Rings(0.46, 0.32, 0.75, 0.6, 0.1)},
}

LOOKS = {
    "die_a": look("stone", "Rock030", 169083, body=(0.67, 0.000, 0.024), grime=0.4),
    "die_b": look("stone", "Rock030", 169141, body=(0.59, -0.002, 0.020), grime=0.4),
    "die_d": look("stone", "Rock030", 169257, body=(0.66, -0.002, 0.010), grime=1.0, grime_everywhere=True),
    "die_o": look("plaster", "Plaster001", 169895, body=(0.72, -0.005, -0.031)),
    "die_p": look("plaster", "Plaster001", 169953, body=(0.66, -0.008, -0.030)),
    "die_l": look("clay", "Concrete034", 169721, body=(0.58, 0.078, 0.069)),
    "die_m": look("clay", "Concrete034", 169779, body=(0.62, 0.053, 0.065)),
    "die_e": look("pinhole", "Concrete034", 169315, body=(0.72, 0.027, 0.072)),
    "die_f": look("pinhole", "Concrete034", 169373, body=(0.80, 0.020, 0.058)),
    "die_i": look("metal", "Metal042A", 169547),
    "die_j": look("metal", "Metal009", 169605, body=(0.76, -0.004, -0.010), contrast=0.3, chroma=0.2, engrave=0.75),
    "die_k": look("metal", "Metal047A", 169663, body=(0.65, 0.042, 0.046), contrast=0.3, chroma=0.2),
    "die_q": look("metal", "Metal042A", 170011, body=(0.80, 0.022, 0.125)),
    "die_q_devil": look("metal", "Metal042A", 208620, body=(0.80, 0.022, 0.125)),
    "die_g": look("wood", "Wood066", 169431, body=(0.42, 0.030, 0.032)),
    "die_h": look("wood", "Wood066", 169489, body=(0.52, 0.032, 0.050)),
    "die_c": look("painted", "PaintedWood009A", 169199, body=(0.47, -0.048, 0.062), paint=(0.76, -0.012, 0.150)),
    "die_r": look("painted", "PaintedWood007A", 170069, body=(0.52, -0.026, -0.048)),
    "die_r_devil": look("painted", "PaintedWood007A", 208678, body=(0.52, -0.026, -0.048)),
    "die_jimbo": look("cartoon", "PaintedWood008A", 195200, body=(0.67, -0.027, -0.085), flat_paint=True, paint_wear=3.0),
    "die_kcd": look("porcelain", "Marble021", 181504, body=(0.83, 0.000, 0.022)),
    "die_normal": look("pearl", "Marble021", 225704),
    "die_teeth": look("bone", "Ivory001B", 218389, grime=0.6),
    "dice_skull": look("bone", "Ivory001B", 226050, grime=0.85),
    "die_cursed": look("copper", "Rock030", 202519, body=(0.59, 0.060, 0.044)),
}
# Icons not named after the model they show.
MODELS = {
    "dieSkull": "dice_skull",
    "dieTeeth_a": "die_teeth",
    "dieTeeth_b": "die_teeth",
    "dieTeeth_c": "die_teeth",
    "dieCursed": "die_cursed",
    "die_balatro": "die_jimbo",
    "problemovejParchant_pearlDice": "die_normal",
}
SKULL, JIMBO = ("dice_skull", 1), ("die_jimbo", DEVIL)


@dataclass(frozen=True)
class Face:
    surface: np.ndarray  # SIZE x SIZE x 3, 0-255
    edge_noise: np.ndarray  # SIZE x SIZE, how far the edge wears in (negative) or out, per unit of wear
    look: Look


def image(values: np.ndarray) -> Image.Image:
    return Image.fromarray(np.clip(np.rint(values), 0, 255).astype(np.uint8))


def unit(mask: Image.Image) -> np.ndarray:
    return np.asarray(mask, float) / 255


def blend(under: np.ndarray, over, alpha: np.ndarray) -> np.ndarray:
    alpha = alpha[..., None]
    return under * (1 - alpha) + over * alpha


def blur(mask: Image.Image, radius: float) -> Image.Image:
    return mask.filter(ImageFilter.GaussianBlur(radius))


def noise(rng: random.Random, grid: int) -> np.ndarray:
    small = Image.frombytes("L", (grid, grid), bytes(rng.randrange(256) for _ in range(grid * grid)))
    v = np.asarray(small.resize((SIZE, SIZE), Image.Resampling.BICUBIC), float)
    return (v - v.mean()) / v.std()


ROWS, COLUMNS = np.mgrid[0:SIZE, 0:SIZE]


def glow_at(centre: float, spread: float) -> np.ndarray:
    return np.exp(-((COLUMNS - SIZE * centre) ** 2 + (ROWS - SIZE * centre) ** 2) / (2 * (SIZE * spread) ** 2))


def metal_sheen() -> np.ndarray:
    x, y = COLUMNS / SIZE, ROWS / SIZE
    return 0.86 + 0.22 * (1 - (x + y) / 2) + 0.12 * np.exp(-((x - 0.32) ** 2 + (y - 0.3) ** 2) / 0.035)


def inside(x: np.ndarray, y: np.ndarray, corner: float) -> np.ndarray:
    x0, y0, x1, y1 = EDGE
    qx = np.abs(x - (x0 + x1) / 2) - ((x1 - x0) / 2 - corner)
    qy = np.abs(y - (y0 + y1) / 2) - ((y1 - y0) / 2 - corner)
    return corner - np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) - np.minimum(np.maximum(qx, qy), 0)


@functools.cache
def material(name: str) -> Image.Image:
    return Image.open(ASSETS / "materials" / f"{name}.jpg").convert("RGB")


@functools.cache
def texture(model: str, value: int) -> Image.Image:
    strip = Image.open(ASSETS / "textures" / f"{model}.png").convert("RGB")
    return strip.crop((value * SIZE, 0, (value + 1) * SIZE, SIZE))


def palette(icon: Image.Image) -> tuple[Lab, Lab]:
    rgb = icon.convert("RGB")
    solid = np.asarray(icon.getchannel("A").filter(ImageFilter.MinFilter(5))) >= 250
    labs = to_lab(rgb)[solid]
    local = to_lab(rgb.filter(ImageFilter.MedianFilter(9)))[solid]
    apart = np.linalg.norm(labs - local, axis=1)
    body, pips = labs[apart <= 0.06], apart > 0.06
    body = body[np.argsort(body[:, 0])]
    light = body[int(len(body) * 0.6) : int(len(body) * 0.9)].mean(axis=0)
    top = np.flatnonzero(pips)[np.argsort(-apart[pips])][: max(1, pips.sum() // 4)]
    rise = labs[top, 0] - local[top, 0]
    lighter = rise.sum() > 0
    pip = labs[top][(rise > 0) == lighter].mean(axis=0)
    if abs(pip[0] - light[0]) < 0.3:
        pip[0] = min(0.98, light[0] + 0.3) if lighter else max(0.05, light[0] - 0.3)
    return tuple(light), tuple(pip)


@functools.cache
def devil_mask() -> Image.Image:
    strip = Image.open(ASSETS / "dice_sides.png")
    one, devil = strip.crop((0, 0, 64, 64)), strip.crop((DEVIL * 64, 0, (DEVIL + 1) * 64, 64))
    bordered = Image.new("L", (66, 66), 0)
    bordered.paste(one.getchannel("A").point(lambda v: 255 if v >= 250 else 0), (1, 1))
    ImageDraw.floodfill(bordered, (0, 0), 128)
    alpha = np.asarray(one.getchannel("A"))
    outside = np.asarray(bordered)[1:65, 1:65] == 128
    silhouette = image(np.where(outside, alpha, 255)).filter(ImageFilter.MinFilter(11))
    alpha = np.asarray(devil.getchannel("A"), float)
    lightness = to_lab(devil.convert("RGB"))[..., 0]
    body = np.sort(lightness[alpha == 255])
    ink = np.where(alpha > 0, np.clip((body[len(body) // 2] - 0.12 - lightness) / 0.2, 0, 1), 0)
    mask = np.maximum(1 - alpha / 255, ink) * np.asarray(silhouette)
    return image(mask).resize((SIZE, SIZE), Image.Resampling.LANCZOS)


def despeckle(img: Image.Image, keep_grain: bool) -> Image.Image:
    median = img.filter(ImageFilter.MedianFilter(17))
    far = ImageChops.difference(img, median).convert("L").point(lambda v: 255 if v > 12 else 0)
    if keep_grain:
        far = blur(far, 3).point(lambda v: 255 if v > 100 else 0).filter(ImageFilter.MaxFilter(9))
    else:
        far = far.filter(ImageFilter.MaxFilter(3))
    return Image.composite(median, img, blur(far, 1.5))


def body_surface(style: Look, body: Lab, seed: int) -> np.ndarray:
    rng = random.Random(seed)
    source = material(style.material)
    x, y = rng.randrange(source.width - MATERIAL_CROP), rng.randrange(source.height - MATERIAL_CROP)
    patch = source.crop((x, y, x + MATERIAL_CROP, y + MATERIAL_CROP)).resize((SIZE, SIZE), Image.Resampling.LANCZOS)
    lab = to_lab(despeckle(patch, style.finish == "wood"))
    detail = lab - lab.mean(axis=(0, 1))
    if style.finish == "copper":
        return tarnished_copper(rng, body, detail[..., 0])
    lightness = body[0] + TEXTURE_CLIP * np.tanh(detail[..., 0] * style.contrast / TEXTURE_CLIP)
    tint = np.broadcast_to(np.array(body[1:]), (SIZE, SIZE, 2))
    if style.finish == "pearl":
        across = ((COLUMNS + ROWS) / (2 * SIZE))[..., None]
        tint = np.array(NACRE[0]) * (1 - across) + np.array(NACRE[1]) * across
        lightness = lightness + 0.08 * glow_at(0.3, 0.3)
    if style.finish == "metal":
        lightness = lightness * metal_sheen()
    return to_rgb(np.dstack((np.clip(lightness, 0, 1), tint + detail[..., 1:] * style.chroma)))


def tarnished_copper(rng: random.Random, body: Lab, detail: np.ndarray) -> np.ndarray:
    tarnish, patches, specks, spatter, crust, hue = (noise(rng, grid) for grid in (10, 12, 48, 80, 24, 14))
    copper = body[0] + 0.035 * np.tanh(detail * 1.2 / 0.035) - 0.035 * np.maximum(0, tarnish) - 0.03 * np.maximum(0, -specks - 1.6)
    copper = copper * (1 + (metal_sheen() - 1) * 0.85) + 0.06 * glow_at(0.3, 0.28)
    rim = np.minimum(np.minimum(COLUMNS, ROWS), SIZE - 1 - np.maximum(COLUMNS, ROWS)) / SIZE
    growth = patches * 0.9 + spatter * 0.2 + specks * 0.25 + np.maximum(0, 1 - rim * 8) * 1.3
    cover = np.clip((growth - 0.5) * 0.65, 0, 1) * (0.8 + 0.2 * np.clip(crust, -1, 1))
    patina = np.dstack((
        PATINA[0] + 0.07 * crust - 0.04 * np.maximum(0, tarnish),
        PATINA[1] * (0.75 + 0.35 * np.clip(hue, -1, 1)),
        PATINA[2] + 0.02 * hue,
    ))
    metal = np.dstack((copper, np.full_like(copper, body[1]), np.full_like(copper, body[2])))
    lab = blend(metal, patina, cover)
    lab[..., 0] = np.clip(lab[..., 0], 0, 1)
    return to_rgb(lab)


def clean_level(lightness: Image.Image) -> int:
    return int(np.sort(np.asarray(lightness), axis=None)[SIZE * SIZE * 3 // 4])


def dirt(albedo: Image.Image) -> Image.Image:
    grey = albedo.convert("L")
    clean = clean_level(grey)
    blotches = blur(grey, 4).point(lambda v: 255 if v < clean * 0.8 else 0)
    lines = grey.point(lambda v: 255 if v < clean * 0.6 else 0).filter(ImageFilter.MaxFilter(3))
    lines = blur(lines, 6).point(lambda v: 255 if v > 40 else 0)
    pips = blur(ImageChops.lighter(blotches, lines).filter(ImageFilter.MaxFilter(13)), 3)
    marks = grey.point(lambda v: max(0, min(255, (clean - v - 8) * 4)))
    return ImageChops.multiply(marks, ImageChops.invert(pips))


def grime(model: str, style: Look, value: int) -> np.ndarray:
    marks = dirt(texture(model, value % DEVIL))
    if style.grime_everywhere:
        marks = ImageChops.lighter(marks, dirt(texture(model, 0)).rotate(90 * value))
    return unit(marks) * style.grime


def painted_marks(albedo: Image.Image) -> np.ndarray:
    grey = albedo.convert("L")
    clean = clean_level(grey)
    return unit(blur(grey.point(lambda v: max(0, min(255, (clean - v - 30) * 4))), 0.7))


def pip_mask(value: int, style: Look, size: float, seed: int | None = None, rings: Rings | None = None) -> Image.Image:
    rng = random.Random(seed)
    big = Image.new("L", (SIZE * SUPERSAMPLE, SIZE * SUPERSAMPLE))
    draw = ImageDraw.Draw(big)
    t = np.arange(64) * 2 * math.pi / 64
    for gx, gy in PIP_GRID[value]:
        cx, cy, radius = SIZE / 2 + gx * PIP_PITCH, SIZE / 2 + gy * PIP_PITCH, PIP_RADIUS * size
        outline = np.ones(64)
        if seed is not None:
            radius *= 1 + rng.uniform(-PIP_JITTER, PIP_JITTER) * style.handmade
            cx += rng.uniform(-0.7, 0.7) * style.handmade
            cy += rng.uniform(-0.7, 0.7) * style.handmade
            for k in (2, 3, 5):
                amount = rng.uniform(0, 0.02 if rings else 0.035) * style.handmade
                outline = outline + amount * np.sin(k * t + rng.uniform(0, 2 * math.pi))

        discs = [(1, 1)]
        if rings:
            discs = [(1, rings.cut), (rings.inner, 0), (rings.dot, rings.dot_cut)]
            # A point raised in the middle of the dot, three quarters of the ring's depth up.
            discs += [(rings.point, rings.cut * 0.25)] if rings.point else []
        for share, depth in discs:
            r = radius * share * outline
            points = np.stack((cx + r * np.cos(t), cy + r * np.sin(t)), axis=1) * SUPERSAMPLE
            draw.polygon([tuple(p) for p in points], fill=round(255 * depth))
    return big.resize((SIZE, SIZE), Image.Resampling.BOX)


def roughen(rgb: np.ndarray, mask: np.ndarray, seed: int, amount: float, speck: float = 0.0) -> np.ndarray:
    rng = random.Random(seed)
    lab = to_lab(rgb)
    lab[..., 0] += noise(rng, 24) * amount
    if speck:
        lab[..., 0] += speck * (noise(rng, 64) > 2.1)
    lab[..., 0] = np.clip(lab[..., 0], 0, 1)
    return np.where((mask > 0)[..., None], to_rgb(lab), rgb)


def bowl(rgb: np.ndarray, mask: Image.Image, floor: float, seed: int, soft: float = 5) -> np.ndarray:
    rng = random.Random(seed)
    lean, grit = noise(rng, 4), noise(rng, 40)
    rim = unit(blur(mask, 0.8))
    rim = np.clip(rim + 0.35 * grit * rim * (1 - rim) * 4, 0, 1)
    depth = np.maximum(0, unit(blur(mask, soft)) - 0.5) * 2 * (1 + 0.25 * lean)
    padded = np.pad(depth, 1, mode="edge")
    gx, gy = (padded[1:-1, 2:] - padded[1:-1, :-2]) * 1.75, (padded[2:, 1:-1] - padded[:-2, 1:-1]) * 1.75
    shade = np.maximum(0, (gx * LIGHT[0] + gy * LIGHT[1] + LIGHT[2]) / np.sqrt(gx**2 + gy**2 + 1) / LIGHT[2])
    factor = shade * (1 - (1 - floor) * np.sqrt(np.clip(depth, 0, 1)))
    return np.minimum(255, rgb * (1 + (factor - 1) * np.where(rim < 0.01, 0, rim))[..., None])


def relief(rgb: np.ndarray, mask: Image.Image, depth: int = 2, strength: float = 0.65) -> np.ndarray:
    big = mask.resize((SIZE * SUPERSAMPLE, SIZE * SUPERSAMPLE), Image.Resampling.BICUBIC)
    step = depth * SUPERSAMPLE
    shadow, lit = (
        unit(ImageChops.subtract(big, ImageChops.offset(big, k * step, k * step)).resize(mask.size, Image.Resampling.BOX)) for k in (1, -1)
    )
    rgb = blend(rgb, np.minimum(255, rgb * (1 + strength)), lit)
    return blend(rgb, rgb * (1 - strength), shadow)


def wear_paint(rgb: np.ndarray, style: Look, seed: int) -> np.ndarray:
    if not style.paint_wear:
        return rgb
    rng = random.Random(seed)
    rough, grit, blob, fleck = (noise(rng, grid) for grid in (12, 40, 8, 28))
    t = inside((COLUMNS + 0.5) / 2, (ROWS + 0.5) / 2, style.corner)
    reach = style.paint_wear * np.maximum(0.3, 1 + 0.5 * rough)
    edge = np.clip(1.6 * (1 - np.maximum(0, t) / reach) + 0.4 * grit, 0, 1)
    splotch = np.clip((blob + 0.6 * fleck - 2.1) * 1.4, 0, 1)
    return blend(rgb, to_rgb(BARE_WOOD), unit(blur(image(255 * 0.85 * np.maximum(edge, splotch)), 0.6)))


def jimbo(surface: np.ndarray, style: Look, seed: int) -> np.ndarray:
    side = round((EDGE[3] - EDGE[1]) * 2 - 12)
    left = (SIZE - side) // 2
    lab = to_lab(texture("die_jimbo", 0).rotate(270).resize((side, side), Image.Resampling.LANCZOS))
    rows, columns = np.mgrid[0:side, 0:side]
    border = np.minimum(np.minimum(columns, rows), side - 1 - np.maximum(columns, rows)) < side * 0.12
    lightness, chroma = lab[..., 0], np.hypot(lab[..., 1], lab[..., 2])
    blue = lab[(lab[..., 2] < -0.04) & border].mean(axis=0)
    streak = (chroma < 0.04) & (lightness < 0.72)

    ground = (lightness > 0.4) & ((np.linalg.norm(lab - blue, axis=2) < 0.08) | streak)
    weight = unit(blur(image(ground * 255.0), 5))
    centre = lab[ground].mean(axis=0)
    low, span = lab.min(axis=(0, 1)), np.ptp(lab, axis=(0, 1)) + 1e-6
    slow = np.empty_like(lab)
    for k in range(3):
        blurred = unit(blur(image((lab[..., k] - low[k]) / span[k] * 255 * ground), 5))
        slow[..., k] = np.where(weight > 0, low[k] + blurred / np.maximum(weight, 1e-6) * span[k], centre[k])
    lab = np.where(ground[..., None], centre + (lab - slow) * 0.5, lab)

    worn = (np.hypot(lab[..., 1], lab[..., 2]) < 0.04) & (lab[..., 0] > 0.4) & (lab[..., 0] < 0.72)
    lab = np.where(worn[..., None], np.dstack((lab[..., 0] + (BARE_WOOD[0] - 0.56) * 0.6, *np.full((2, side, side), 0.0))), lab)
    lab[worn, 1:] = BARE_WOOD[1:]
    lab_ground = (to_lab(to_rgb(lab))[..., 0] > 0.4) & (
        (np.linalg.norm(lab - blue, axis=2) < 0.08) | ((np.hypot(lab[..., 1], lab[..., 2]) < 0.04) & (lab[..., 0] < 0.72))
    )

    frame = Image.new("L", (side, side))
    ImageDraw.Draw(frame).rounded_rectangle((2, 2, side - 3, side - 3), radius=12, fill=255)
    frame = unit(blur(frame, 3))
    start, end = left / 2, (left + side) / 2
    y, x = np.mgrid[0:64, 0:64]
    within = np.minimum(np.minimum(x - start, y - start), end - np.maximum(x, y))
    ring = (x >= math.ceil(start) + 1) & (x < int(end) - 1) & (y >= math.ceil(start) + 2) & (y < int(end) - 2) & (within < side / 2 * 0.2)

    def background(rgb: np.ndarray) -> np.ndarray:
        small = image(wear_paint(rgb, style, seed)).resize((64, 64), Image.Resampling.BOX)
        seen = to_lab(np.minimum(255, np.rint(np.asarray(small, float) * BRIGHTNESS)))[ring]
        blueish = (seen[:, 0] > 0.4) & ((seen[:, 2] < -0.04) | ((np.hypot(seen[:, 1], seen[:, 2]) < 0.04) & (seen[:, 0] < 0.72)))
        return seen[blueish].mean(axis=0)

    wanted, shift = background(surface), np.zeros(3)
    for _ in range(5):
        moved = lab + np.dstack((np.full((side, side), shift[0]), lab_ground * shift[1], lab_ground * shift[2]))
        moved[..., 0] = np.clip(moved[..., 0], 0, 1)
        out = surface.copy()
        window = out[left : left + side, left : left + side]
        window[:] = blend(window, to_rgb(moved), frame)
        shift = shift + wanted - background(out)
    return out


def paint_pips(rgb: np.ndarray, layer: Image.Image, style: Look, body: Lab, pip: Lab, seed: int) -> np.ndarray:
    if style.paint:
        colour = style.paint
    elif pip[0] < body[0]:
        colour = (0.18, pip[1] * 0.25, pip[2] * 0.25)
    else:
        colour = (min(max(pip[0], body[0] + 0.15), body[0] + 0.25), pip[1], pip[2])
    coat = np.broadcast_to(to_rgb(colour), rgb.shape)
    paint = layer
    if not style.flat_paint:
        paint = blur(layer.filter(ImageFilter.MinFilter(5)), 0.7)
        rgb = bowl(rgb, layer, 0.85, seed)
        cast = blur(ImageChops.subtract(paint, ImageChops.offset(paint, 3, 3)), 1.2)
        coat = blend(coat, coat * 0.72, unit(cast))
    cover = unit(paint)
    return roughen(blend(rgb, coat, cover * (1 - 0.05 * cover)), cover, seed, 0.02, (body[0] - colour[0]) * 0.6)


def engrave_pips(rgb: np.ndarray, layer: Image.Image, style: Look, body: Lab, pip: Lab, value: int, seed: int) -> np.ndarray:
    cover = unit(layer)
    if style.rings:
        muted = (body[0] * 0.55, body[1] * 0.6 + pip[1] * 0.4, body[2] * 0.6 + pip[2] * 0.4)
        return relief(roughen(blend(rgb, to_rgb(muted), cover), cover, seed, 0.035, 0.18), layer)
    stamped = style.finish == "metal" or value == DEVIL
    if stamped:
        rgb = blend(rgb, to_rgb(to_lab(rgb) * (style.engrave, 1, 1)), cover)
    rgb = roughen(rgb, cover, seed, 0.025)
    if stamped:
        return relief(rgb, layer)
    return bowl(rgb, layer, style.engrave, seed, (1 + 4 * style.dish) * min(1.0, style.pip_size / 1.65))


def surface(model: str, value: int, body: Lab, pip: Lab) -> np.ndarray:
    style = LOOKS[model]
    seed = style.seed * 10 + value
    ink = pip if pip[0] < body[0] - 0.4 else (max(0.06, body[0] - 0.45), body[1] * 0.5, body[2] * 0.5)
    rgb = body_surface(style, body, seed)
    if (model, value) == JIMBO:
        return wear_paint(jimbo(rgb, style, seed), style, seed)
    if (model, value) == SKULL:
        return blend(rgb, to_rgb(ink), painted_marks(texture(model, value)))
    if style.grime:
        rgb = blend(rgb, to_rgb(ink), grime(model, style, value))
    if value == DEVIL:
        layer = devil_mask()
    else:
        layer = pip_mask(value, style, style.pip_size, seed, style.rings)
        small = np.asarray(image(rgb).resize((32, 32), Image.Resampling.BOX), float).reshape(-1, 3)
        small = small[np.argsort(small.sum(axis=1), kind="stable")]
        half = small[: len(small) // 2] if style.painted and pip[0] > body[0] else small[len(small) // 2 :]
        around = unit(blur(pip_mask(value, style, style.pip_size * 1.2), 1.5))
        rgb = blend(rgb, half.mean(axis=0), around * 0.75)
    if style.painted:
        rgb = paint_pips(rgb, layer, style, body, pip, seed)
    else:
        rgb = engrave_pips(rgb, layer, style, body, pip, value, seed)
    return wear_paint(rgb, style, seed)


@functools.cache
def face(icon: str, value: int) -> Face:
    model = MODELS.get(icon, icon)
    style = LOOKS[model]
    light, pip = palette(Image.open(ASSETS / "icons" / f"{icon}.png"))
    body = style.body or (max(0.52, min(0.86, light[0])), light[1], light[2])
    rng = random.Random(style.seed * 10 + value)
    broad, fine, chips = (noise(rng, grid) for grid in (8, 16, 12))
    edge = 0.55 * broad + 0.2 * fine - np.maximum(0, chips - 1.4)
    return Face(surface(model, value, body, pip), edge, style)
