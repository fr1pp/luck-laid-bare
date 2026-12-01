import dataclasses
import itertools
import re
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

import build
import strip
from colour import to_lab
from faces import ASSETS
from strip import Die, Layout, Preset

MEDIA, GALLERY = build.ROOT / "media", build.DIST / "gallery"
W, H = 1920, 1080
GOLD, WHITE, BRONZE, SHADE = (253, 234, 136), (255, 255, 255), (92, 62, 14), (12, 16, 24)
TITLE_FONT = str(ASSETS / "fonts" / "Kingdom Come Display Md Display.ttf")
ITALIC_FONT = str(ASSETS / "fonts" / "Kingdom Come Regular Italic.ttf")
REGULAR_FONT = str(ASSETS / "fonts" / "Kingdom Come Regular.ttf")
# Text the mod page description shows as images, in the game's fonts. Outlined so it reads on light pages too.
LETTERING = {
    "title": ("Luck Laid Bare", TITLE_FONT, 88, GOLD),
    "presets": ("Presets", TITLE_FONT, 36, GOLD),
    "installation": ("Installation", TITLE_FONT, 36, GOLD),
    "uninstallation": ("Uninstallation", TITLE_FONT, 36, GOLD),
    "compatibility": ("Compatibility", TITLE_FONT, 36, GOLD),
    "source": ("Source", TITLE_FONT, 36, GOLD),
    "percentages_name": ("Percentages", REGULAR_FONT, 26, WHITE),
    "bars_name": ("Bars", REGULAR_FONT, 26, WHITE),
    "tallies_name": ("Tallies", REGULAR_FONT, 26, WHITE),
    "sizes_name": ("Sizes", REGULAR_FONT, 26, WHITE),
    "sizes_glow_name": ("Sizes Glow", REGULAR_FONT, 26, WHITE),
}
# Page images are drawn larger than they're shown, so they stay sharp on scaled and high-density screens.
PREVIEW_ZOOM, FLIPBOOK_ZOOM = 2, 1.5
# Lettering is drawn larger still: its thin outline needs the extra pixels to stay crisp once the browser shrinks it.
LETTERING_ZOOM = 3
PREVIEW_DIE = "dieFavourable"
FLIPBOOK_SCALE, FLIPBOOK_HOLD, FLIPBOOK_FADE, FLIPBOOK_FADE_FRAMES = 1.8, 148, 20, 2
# Pip, art, pip, art, pip, art, running red to grey.
SHOWCASE = [("dieCursed", 1), ("dieDevil", 0), ("malir_die_g", 3), ("dieBalatro", 0), ("zachranaPtacka_die_sad_sergeant", 4), ("dieSkull", 1)]


def background(width: int = W, height: int = H, dither: bool = False) -> Image.Image:
    y, x = np.mgrid[0:height, 0:width]
    t = np.clip(np.hypot((x - width / 2) / (width / 2), (y - height * 0.55) / (height / 2)) / 1.2, 0, 1)[..., None]
    rgb = np.array([6, 15, 27]) * (1 - t) + np.array([0, 1, 4]) * t
    if dither:
        # Noise under a level's step, so the dark gradient doesn't band.
        rgb = rgb + np.random.default_rng(0).random(rgb.shape)
    return Image.fromarray(rgb.astype(np.uint8)).convert("RGBA")


def lettering(text: str, font: str, size: int, fill: tuple[int, int, int]) -> Image.Image:
    zoom = LETTERING_ZOOM
    face, pad, stroke = ImageFont.truetype(font, size * zoom), 4 * zoom, (2 if size > 60 else 1) * zoom
    left, top, right, bottom = ImageDraw.Draw(Image.new("RGBA", (1, 1))).textbbox((0, 0), text, font=face, anchor="ls", stroke_width=stroke)
    image = Image.new("RGBA", (right - left + 2 * pad, bottom - top + 2 * pad))
    ImageDraw.Draw(image).text((pad - left, pad - top), text, font=face, fill=fill, anchor="ls", stroke_width=stroke, stroke_fill=BRONZE)
    # Trimmed to the ink sideways so headings line up with the text's left edge.
    ink_left, _, ink_right, _ = image.getbbox()
    return image.crop((ink_left, 0, ink_right, image.height))


def page_preview(die: Die, preset: Preset, at: Layout) -> Image.Image:
    # The page's previews get a faint dark edge and halo, unseen on dark pages but enough to carry them on light ones.
    image = strip.render(die, dataclasses.replace(preset, outline=1.0, outline_opacity=0.45), at, PREVIEW_ZOOM)
    pad = 8 * PREVIEW_ZOOM
    padded = Image.new("RGBA", (image.width + 2 * pad, image.height + 2 * pad))
    padded.alpha_composite(image, (pad, pad))
    halo = padded.getchannel("A").filter(ImageFilter.MaxFilter(2 * PREVIEW_ZOOM + 1))
    shade = Image.new("RGBA", padded.size, SHADE + (0,))
    shade.putalpha(halo.filter(ImageFilter.GaussianBlur(2.5 * PREVIEW_ZOOM)).point(lambda a: round(a * 0.55)))
    shade.alpha_composite(padded)
    return shade


def main_image(slots: list[tuple[Die, int]], p: Preset, at: Layout) -> Image.Image:
    faces = strip.render_faces(slots, dataclasses.replace(p, glow=False), at, 3.0)
    faces = faces.crop(faces.getbbox())
    image, title = background(), ImageFont.truetype(TITLE_FONT, 175)
    draw = ImageDraw.Draw(image)
    ascent = -draw.textbbox((0, 0), "Luck Laid Bare", font=title, anchor="ls")[1]
    baseline = (H - (ascent + 130 + faces.height)) // 2 + ascent
    draw.text((W // 2, baseline), "Luck Laid Bare", font=title, fill=GOLD, anchor="ms")
    image.alpha_composite(faces, ((W - faces.width) // 2, baseline + 130))
    return image


def card(die: Die, p: Preset, at: Layout) -> Image.Image:
    # The whole strip, glow margins included, so every card lays out the same.
    scale = 3.6
    faces = strip.render(die, p, at, scale)
    margin = round(at.top * scale)
    icon = Image.open(ASSETS / "icons" / f"{die.icon}.png").resize((200, 200), Image.LANCZOS)
    image = background()
    left, top = (W - faces.width) // 2 + margin, (H - (230 + 120 + faces.height - margin)) // 2
    image.alpha_composite(icon, (left, top + 15))
    draw = ImageDraw.Draw(image)
    draw.text((left + 230, top + 105), die.title, font=ImageFont.truetype(TITLE_FONT, 100), fill=GOLD, anchor="ls")
    draw.text((left + 233, top + 200), "Dice", font=ImageFont.truetype(ITALIC_FONT, 70), fill=WHITE, anchor="ls")
    image.alpha_composite(faces, (left - margin, top + 350 - margin))
    return image


def colour_tour(images: list[Image.Image]) -> list[int]:
    lab = []
    for image in images:
        pixels = np.asarray(image, float)
        lab.append(to_lab(np.median(pixels[..., :3][pixels[..., 3] > 242], axis=0)))
    gap = np.linalg.norm(np.array(lab)[:, None] - np.array(lab)[None], axis=2)
    tour = [0]
    while len(tour) < len(images):
        tour.append(min((j for j in range(len(images)) if j not in tour), key=lambda j: gap[tour[-1], j]))
    shortened = True
    while shortened:
        shortened = False
        for i, j in itertools.combinations(range(1, len(tour)), 2):
            a, b, c, d = tour[i - 1], tour[i], tour[j], tour[(j + 1) % len(tour)]
            if gap[a, c] + gap[b, d] < gap[a, b] + gap[c, d] - 1e-9:
                tour[i : j + 1] = reversed(tour[i : j + 1])
                shortened = True
    # The loop restarts across its biggest colour jump.
    seam = int(np.argmax([gap[tour[k - 1], tour[k]] for k in range(len(tour))]))
    return tour[seam:] + tour[:seam]


def crossfade(a: Image.Image, b: Image.Image, t: float) -> Image.Image:
    a, b = (np.asarray(image, float) / 255 for image in (a, b))
    alpha = a[..., 3:] * (1 - t) + b[..., 3:] * t
    premultiplied = a[..., :3] * a[..., 3:] * (1 - t) + b[..., :3] * b[..., 3:] * t
    rgb = np.divide(premultiplied, alpha, out=np.zeros_like(premultiplied), where=alpha > 0)
    return Image.fromarray((np.dstack((rgb, alpha)) * 255).round().astype(np.uint8), "RGBA")


def flipbook(dice: list[Die]) -> None:
    p = Preset(label="none", glow=False, grey_zero=False)
    at = strip.layout(dice, p)
    looks = {}
    for die in dice:
        image = strip.render(die, p, at, FLIPBOOK_SCALE * FLIPBOOK_ZOOM)
        looks.setdefault(image.tobytes(), image)
    images = list(looks.values())
    pages = [images[i] for i in colour_tour(images)]
    frames, durations = [], []
    for page, following in zip(pages, pages[1:] + pages[:1], strict=True):
        frames.append(page)
        durations.append(FLIPBOOK_HOLD)
        for step in range(1, FLIPBOOK_FADE_FRAMES + 1):
            frames.append(crossfade(page, following, step / (FLIPBOOK_FADE_FRAMES + 1)))
            durations.append(FLIPBOOK_FADE)
    frames[0].save(MEDIA / "flipbook.webp", save_all=True, append_images=frames[1:], duration=durations, loop=0, quality=80, method=6)


def show_at_size(documents: list[Path]) -> None:
    # Each image is shown at its drawn size divided by the zoom it was drawn at.
    zooms = {name: LETTERING_ZOOM for name in LETTERING} | {name: PREVIEW_ZOOM for name in build.read_presets()} | {"flipbook": FLIPBOOK_ZOOM}

    def width(name: str) -> int:
        return round(Image.open(MEDIA / name).width / zooms[Path(name).stem])

    for document in documents:
        text = document.read_text(encoding="utf-8")
        text = re.sub(r'<img src="media/([^"]+)" width="\d+"', lambda m: f'<img src="media/{m[1]}" width="{width(m[1])}"', text)
        text = re.sub(r"\[img width=\d+\]([^\[]*/media/([^\[]+))\[/img\]", lambda m: f"[img width={width(m[2])}]{m[1]}[/img]", text)
        document.write_text(text, encoding="utf-8")


def main() -> None:
    dice = build.read_dice()
    by_name = {die.name: die for die in dice}
    presets = build.read_presets()
    MEDIA.mkdir(exist_ok=True)
    GALLERY.mkdir(parents=True, exist_ok=True)
    for name, preset in presets.items():
        page_preview(by_name[PREVIEW_DIE], preset, strip.layout(dice, preset)).save(MEDIA / f"{name}.png")
    flipbook(dice)
    for name, spec in LETTERING.items():
        lettering(*spec).save(MEDIA / f"{name}.png")
    show_at_size([build.ROOT / "README.md", build.ROOT / "description.bbcode"])
    background(1300, 372, dither=True).convert("RGB").save(build.DIST / "banner.png")
    p = presets["percentages"]
    at = strip.layout(dice, p)
    main_image([(by_name[name], i) for name, i in SHOWCASE], p, at).convert("RGB").save(GALLERY / "00_main.png")
    layouts = [(preset, strip.layout(dice, preset)) for preset in presets.values()]
    showcased = [by_name[name] for name, _ in SHOWCASE]
    turn = 0
    for n, die in enumerate(showcased + [die for die in dice if die not in showcased], 1):
        # A fair die drawn without labels shows six identical faces, so it takes the next preset that has them.
        while len(set(die.weights)) == 1 and layouts[turn % len(layouts)][0].label == "none":
            turn += 1
        card(die, *layouts[turn % len(layouts)]).convert("RGB").save(GALLERY / f"{n:02}_{die.name}.png")
        turn += 1


if __name__ == "__main__":
    main()
