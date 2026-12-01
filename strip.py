import math
import random
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

import faces
import font
from colour import mix
from font import Contour

FACE = 64
IMG_WIDTH = 661  # of the description field, in the UI's units
SCREEN_WIDTH = 401  # of the strip on a 1440p screen, in pixels
EDGE_SAMPLES, LABEL_SAMPLES = 4, 8
BLUE, WHITE, CHALK, INK = (0x66, 0xBF, 0xFF), (255, 255, 255), (0xE9, 0xE2, 0xCF), (12, 16, 24)
BASELINE = 67
MARK_TOP = FACE - faces.EDGE[1] + 3

Part = tuple[tuple[int, int, int], float, list[Contour]]  # colour, opacity, outlines


@dataclass(frozen=True)
class Preset:
    label: str
    label_colour: str = "white_to_blue"
    knockout: float = 0.0  # screen pixels cut from the face around its label
    outline: float = 0.0  # pixels of dark edge under each label, so light labels read on white
    outline_opacity: float = 0.5
    track_backing: float = 0.3  # share of the outline's ink behind a bar's track
    glow: bool = True
    glow_radius: float = 5.5
    rim_tint: float = 0.35
    tint_width: float = 1.0
    tint_fade: float = 1.5
    shrink: float = 0.0  # share of its size a face would lose at 0%
    grey_zero: bool = True
    zero_desaturate: float = 0.8
    zero_darken: float = 0.45

    feather: float = 1.0
    shadow_opacity: float = 0.35
    shadow_reach: float = 1.5
    bevel_highlight: float = 0.8
    bevel_shade: float = 0.2
    bevel_per_corner: float = 0.5

    digit_size: int = 27
    percent_size: int = 16
    hang: float = 1 / 3  # share of the widest label that hangs past the face

    tally_down: float = 0.0
    tally_nudge: float = 0.0
    tally_step: float = 6.0  # percent per stroke
    tally_length: float = 13.0
    tally_width: float = 2.0
    tally_spacing: float = 5.0
    tally_group_gap: float = 4.0
    tally_lean: float = 6.0
    tally_angle_jitter: float = 5.0
    tally_length_jitter: float = 0.12
    tally_wobble: float = 0.5
    tally_taper: float = 0.5

    bar_down: float = 0.0
    bar_width: float = 0.7
    bar_height: float = 4.0
    bar_track: float = 0.15


@dataclass(frozen=True)
class Die:
    name: str
    title: str
    icon: str
    ui_info: str
    values: tuple[int, ...]
    weights: tuple[int, ...]

    @property
    def odds(self) -> list[float]:
        return [100 * w / sum(self.weights) for w in self.weights]

    @property
    def percentages(self) -> list[str]:
        return [str((Decimal(100 * w) / sum(self.weights)).quantize(Decimal(1), ROUND_HALF_UP)) for w in self.weights]


def leads(die: Die) -> list[float]:
    fair, most = 100 / 6, max(die.odds)
    return [(x - fair) / (most - fair) if x > fair else 0.0 for x in die.odds]


def text_width(text: str, p: Preset) -> float:
    return sum(font.advance(c) * size for c, size in sized(text, p))


def sized(text: str, p: Preset) -> list[tuple[str, int]]:
    return [(c, p.digit_size) for c in text] + [("%", p.percent_size)]


def percent_label(text: str, p: Preset, hang: int) -> list[Contour]:
    contours, x = [], FACE + hang - text_width(text, p)
    for c, size in sized(text, p):
        contours += [[(x + u * size, BASELINE + v * size) for u, v in contour] for contour in font.contours(c)]
        x += font.advance(c) * size
    return contours


def stroke(x0: float, y0: float, x1: float, y1: float, p: Preset, bow: float) -> Contour:
    length = math.hypot(x1 - x0, y1 - y0)
    nx, ny = (y0 - y1) / length, (x1 - x0) / length
    cx, cy = (x0 + x1) / 2 + nx * bow * 2, (y0 + y1) / 2 + ny * bow * 2
    angle = math.atan2(ny, nx)

    def half(t: float) -> float:
        return p.tally_width / 2 * (1 - p.tally_taper * t)

    def side(t: float, sign: int) -> tuple[float, float]:
        x = (1 - t) ** 2 * x0 + 2 * (1 - t) * t * cx + t * t * x1
        y = (1 - t) ** 2 * y0 + 2 * (1 - t) * t * cy + t * t * y1
        return x + sign * nx * half(t), y + sign * ny * half(t)

    def cap(x: float, y: float, r: float, start: float) -> Contour:
        return [(x + r * math.cos(start - math.pi * k / 6), y + r * math.sin(start - math.pi * k / 6)) for k in range(7)]

    steps = [k / 8 for k in range(9)]
    left, right = [side(t, 1) for t in steps], [side(t, -1) for t in reversed(steps)]
    return left + cap(x1, y1, half(1), angle) + right + cap(x0, y0, half(0), angle - math.pi)


def tally_label(die: Die, i: int, p: Preset) -> list[Contour]:
    rng = random.Random(f"{die.name}:{i}")
    count = round(die.odds[i] / p.tally_step)
    top, lean, contours = MARK_TOP + p.tally_down, math.radians(p.tally_lean), []
    x = start = faces.EDGE[0] + p.tally_nudge

    def jitter(amount: float) -> float:
        return rng.uniform(-amount, amount)

    for n in range(count):
        if n % 5 == 4:
            x0, x1 = start - p.tally_spacing * 0.6, x - p.tally_spacing * 0.4 + math.sin(lean) * p.tally_length
            y0, y1 = (top + p.tally_length * (share + jitter(0.08)) for share in (0.8, 0.2))
            contours.append(stroke(x0, y0, x1, y1, p, jitter(p.tally_wobble)))
            x += p.tally_group_gap
            start = x
            continue
        angle = lean + jitter(math.radians(p.tally_angle_jitter))
        length = p.tally_length * (1 + jitter(p.tally_length_jitter))
        x0, y0 = x + jitter(0.3), top + jitter(0.4)
        contours.append(stroke(x0, y0, x0 + math.sin(angle) * length, y0 + math.cos(angle) * length, p, jitter(p.tally_wobble)))
        x += p.tally_spacing
    return contours


def bar_label(odds: float, p: Preset, ink: tuple[int, int, int]) -> list[Part]:
    width, height = FACE * p.bar_width, p.bar_height
    x, y, r = (FACE - width) / 2, MARK_TOP + p.bar_down, height / 2
    turns = [(x + width - r, -90), (x + width - r, 0), (x + r, 90), (x + r, 180)]
    track = [
        (cx + r * math.cos(math.radians(start + 22.5 * k)), y + r + r * math.sin(math.radians(start + 22.5 * k)))
        for cx, start in turns
        for k in range(5)
    ]
    end, fair = x + width * odds / 100, x + width / 6
    # Outlined bars keep the tick inside the track, where the outline would otherwise frame its overhang.
    over = 0 if p.outline else 1
    notch = [(fair - 0.5, y - over), (fair + 0.5, y - over), (fair + 0.5, y + height + over), (fair - 0.5, y + height + over)]
    fill = [(min(u, end), v) for u, v in track]
    return [(WHITE, p.bar_track, [track]), *([(ink, 1.0, [fill])] if odds else []), ((0, 0, 0), 0.7, [notch])]


def label(die: Die, i: int, p: Preset, hang: int) -> list[Part]:
    match p.label_colour:
        case "chalk":
            ink = CHALK
        case "white_to_blue":
            ink = tuple(mix(WHITE, BLUE, leads(die)[i]))
        case _:
            raise ValueError(f"unknown label_colour {p.label_colour!r}")
    match p.label:
        case "percent":
            return [(ink, 1.0, percent_label(die.percentages[i], p, hang))]
        case "tally":
            return [(ink, 1.0, tally_label(die, i, p))]
        case "bars":
            return bar_label(die.odds[i], p, ink)
        case "none":
            return []
    raise ValueError(f"unknown label {p.label!r}")


@dataclass(frozen=True)
class Layout:
    width: int
    height: int
    left: int
    top: int
    pitch: int
    hang: int

    @property
    def img_height(self) -> int:
        return round(IMG_WIDTH * self.height / self.width)


def layout(dice: list[Die], p: Preset) -> Layout:
    glow = math.ceil(2 * p.glow_radius)
    hang = round(p.hang * max(text_width(t, p) for d in dice for t in d.percentages))
    parts = [part for d in dice for i in range(6) for part in label(d, i, p, hang)]
    points = [(FACE, FACE)] + [point for _, _, contours in parts for contour in contours for point in contour]
    right, bottom = (max(c) for c in zip(*points, strict=True))
    gap = max(glow, math.ceil(right - FACE) + 1)
    height = glow + max(FACE + glow, math.ceil(bottom) + 1)
    return Layout(glow + 6 * (FACE + gap), height, glow, glow, FACE + gap, hang)


def coverage(contours: list[Contour], dx: float, dy: float, size: tuple[int, int], grow: float = 0, zoom: float = 1) -> np.ndarray:
    big, k = (size[0] * LABEL_SAMPLES, size[1] * LABEL_SAMPLES), zoom * LABEL_SAMPLES
    winding, r = np.zeros(big[::-1], np.int8), grow * k
    stroked = Image.new("1", big)
    draw = ImageDraw.Draw(stroked)
    for contour in contours:
        points = [((x + dx) * k - 0.5, (y + dy) * k - 0.5) for x, y in contour]
        area = sum(ax * by - bx * ay for (ax, ay), (bx, by) in zip(points, points[1:] + points[:1], strict=True))
        filled = Image.new("1", big)
        ImageDraw.Draw(filled).polygon(points, fill=1)
        winding += np.asarray(filled).astype(np.int8) * (1 if area > 0 else -1)
        if r:
            draw.line([*points, points[0]], fill=1, width=round(2 * r))
            for x, y in points:
                draw.ellipse((x - r, y - r, x + r, y + r), fill=1)
    mask = (winding != 0) | np.asarray(stroked)
    return mask.reshape(size[1], LABEL_SAMPLES, size[0], LABEL_SAMPLES).mean(axis=(1, 3))


def face_layer(face: faces.Face, p: Preset, at: Layout, i: int, scale: float, glowing: bool, zoom: float = 1) -> np.ndarray:
    n, height, columns_out = EDGE_SAMPLES, round(at.height * zoom), round(at.width * zoom)
    start, span = math.floor((at.left + i * at.pitch - (at.pitch - FACE) // 2) * zoom), math.ceil(at.pitch * zoom)
    rows, columns = (np.mgrid[0 : height * n, 0 : span * n] + 0.5) / n
    x = ((columns + start) / zoom - (at.left + i * at.pitch) - FACE / 2) / scale + FACE / 2
    y = (rows / zoom - at.top - FACE / 2) / scale + FACE / 2
    corner = face.look.corner

    def sample(values: np.ndarray) -> np.ndarray:
        if zoom == 1:
            return values[np.clip(2 * y, 0, 127).astype(int), np.clip(2 * x, 0, 127).astype(int)]
        # Drawn larger than the game draws it, the art is interpolated rather than stepped.
        u, v = np.clip(2 * x - 0.5, 0, 127), np.clip(2 * y - 0.5, 0, 127)
        u0, v0 = np.minimum(u.astype(int), 126), np.minimum(v.astype(int), 126)
        fu, fv = u - u0, v - v0
        if values.ndim == 3:
            fu, fv = fu[..., None], fv[..., None]
        top = values[v0, u0] * (1 - fu) + values[v0, u0 + 1] * fu
        bottom = values[v0 + 1, u0] * (1 - fu) + values[v0 + 1, u0 + 1] * fu
        return top * (1 - fv) + bottom * fv

    depth = faces.inside(x, y, corner)
    worn = depth + face.look.wear * sample(face.edge_noise)
    cover = np.clip(worn / p.feather + 0.5, 0, 1)
    shadow = p.shadow_opacity * np.clip(1 + np.minimum(worn, 0) / p.shadow_reach, 0, 1) ** 1.5

    width = max(1.5, corner * p.bevel_per_corner)
    gx = faces.inside(x + 0.5, y, corner) - faces.inside(x - 0.5, y, corner)
    gy = faces.inside(x, y + 0.5, corner) - faces.inside(x, y - 0.5, corner)
    steep = np.maximum(np.hypot(gx, gy), 1e-9)
    tilt = np.sqrt(np.maximum(0, 1 - (depth / width) ** 2))
    lx, ly, lz = faces.LIGHT
    shade = np.maximum(0, -(gx * lx + gy * ly) / steep * tilt + np.sqrt(1 - tilt**2) * lz) / lz
    bevel = 1 + (shade - 1) * np.where(shade > 1, p.bevel_highlight, p.bevel_shade)
    bevel = np.where((depth > 0) & (depth < width), bevel, 1)

    colour = np.minimum(1, sample(face.surface) / 255 * (bevel * faces.BRIGHTNESS)[..., None])
    if glowing:
        tint = p.rim_tint * (1 - np.clip((np.maximum(0, worn) - p.tint_width) / p.tint_fade, 0, 1))
        colour = faces.blend(colour, np.array(BLUE) / 255, tint)
    samples = np.dstack((colour * cover[..., None], cover + (1 - cover) * shadow))
    cell = samples.reshape(height, n, span, n, 4).mean(axis=(1, 3))
    out = np.zeros((height, columns_out + 2 * span, 4))
    out[:, start + span : start + 2 * span] = cell
    return out[:, span:-span]


def grey_out(layer: np.ndarray, p: Preset) -> np.ndarray:
    luma = (layer[..., :3] @ (0.2126, 0.7152, 0.0722))[..., None]
    rgb = (luma * p.zero_desaturate + layer[..., :3] * (1 - p.zero_desaturate)) * (1 - p.zero_darken)
    return np.dstack((rgb, layer[..., 3]))


def over(under: np.ndarray, top: np.ndarray) -> np.ndarray:
    return top + under * (1 - top[..., 3:])


def solid(colour: tuple[float, float, float], alpha: np.ndarray) -> np.ndarray:
    return np.dstack([alpha * c / 255 for c in colour] + [alpha])


def glow(layers: list[np.ndarray], p: Preset, zoom: float = 1) -> np.ndarray:
    alpha = np.zeros(layers[0].shape[:2])
    for layer in layers:
        alpha = alpha + layer[..., 3] * (1 - alpha)
    radius = p.glow_radius * zoom
    room = math.ceil(3 * radius)
    soft = faces.image(np.pad(alpha, room) * 255).filter(ImageFilter.GaussianBlur(radius))
    return solid(BLUE, np.asarray(soft, float)[room:-room, room:-room] / 255)


def render(die: Die, p: Preset, at: Layout, zoom: float = 1) -> Image.Image:
    return render_faces([(die, i) for i in range(6)], p, at, zoom)


# zoom draws the same strip at a higher resolution: the layout stays in the game's pixels, only the output grows.
def render_faces(slots: list[tuple[Die, int]], p: Preset, at: Layout, zoom: float = 1) -> Image.Image:
    size = (round(at.width * zoom), round(at.height * zoom))
    knockout = p.knockout * at.width / SCREEN_WIDTH
    layers, labels, likeliest = [], [], []
    for slot, (die, i) in enumerate(slots):
        most, odds = max(die.odds), die.odds[i]
        likeliest.append(p.glow and odds == most and most > 100 / 6)
        layer = face_layer(faces.face(die.icon, die.values[i]), p, at, slot, 1 - p.shrink * (most - odds) / most, likeliest[-1], zoom)
        layers.append(grey_out(layer, p) if p.grey_zero and odds == 0 else layer)
        dx = at.left + slot * at.pitch
        parts = label(die, i, p, at.hang)
        cut = np.zeros(size[::-1])
        for _, _, contours in parts:
            cut = np.maximum(cut, coverage(contours, dx, at.top, size, knockout, zoom))
        inks = [solid(c, a * coverage(contours, dx, at.top, size, zoom=zoom)) for c, a, contours in parts]
        if p.outline and parts:
            # A ring outside the light parts, and a faint ink behind translucent ones so a white bar fill still shows on white.
            shape, grown, backing = (np.zeros(size[::-1]) for _ in range(3))
            for colour, opacity, contours in parts:
                if sum(colour) < 3 * 128:
                    continue
                inside = coverage(contours, dx, at.top, size, zoom=zoom)
                shape = np.maximum(shape, inside)
                grown = np.maximum(grown, coverage(contours, dx, at.top, size, p.outline, zoom))
                if opacity < 1:
                    backing = np.maximum(backing, inside)
            edge = np.clip(grown - shape, 0, 1) + backing * p.track_backing
            inks.insert(0, solid(INK, p.outline_opacity * np.clip(edge, 0, 1)))
        labels.append((cut, inks))

    strip = np.zeros((size[1], size[0], 4))
    if any(likeliest):
        strip = glow([layer for layer, lit in zip(layers, likeliest, strict=True) if lit], p, zoom)
        for cut, _ in labels:
            strip = strip * (1 - cut)[..., None]
    for layer, (cut, _) in zip(layers, labels, strict=True):
        strip = over(strip, layer * (1 - cut)[..., None])
    for _, inks in labels:
        for ink in inks:
            strip = over(strip, ink)
    alpha = strip[..., 3:]
    straight = np.divide(strip[..., :3], alpha, out=np.zeros_like(strip[..., :3]), where=alpha > 0)
    return faces.image(np.dstack((straight, alpha)) * 255)
