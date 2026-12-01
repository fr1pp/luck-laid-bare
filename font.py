import functools

from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont

from faces import ASSETS

# The fonts descriptions are drawn in, the item panel's first.
FONTS = ("Kingdom Light Regular", "Kingdom Come Regular")
CURVE_STEPS = 8

Contour = list[tuple[float, float]]


class Outline(BasePen):
    def __init__(self, glyphs):
        super().__init__(glyphs)
        self.contours: list[Contour] = []

    def _moveTo(self, p):
        self.contours.append([p])

    def _lineTo(self, p):
        self.contours[-1].append(p)

    def _qCurveToOne(self, c, p):
        (ax, ay), (cx, cy), (bx, by) = self._getCurrentPoint(), c, p
        for t in (i / CURVE_STEPS for i in range(1, CURVE_STEPS + 1)):
            near, mid, far = (1 - t) ** 2, 2 * (1 - t) * t, t * t
            self.contours[-1].append((near * ax + mid * cx + far * bx, near * ay + mid * cy + far * by))


@functools.cache
def fonts() -> list[TTFont]:
    return [TTFont(ASSETS / "fonts" / f"{name}.ttf") for name in FONTS]


@functools.cache
def advance(char: str) -> float:
    return sum(f["hmtx"][f.getBestCmap()[ord(char)]][0] / f["head"].unitsPerEm for f in fonts()) / len(FONTS)


@functools.cache
def contours(char: str) -> list[Contour]:
    font = fonts()[0]
    em, outline = font["head"].unitsPerEm, Outline(font.getGlyphSet())
    font.getGlyphSet()[font.getBestCmap()[ord(char)]].draw(outline)
    return [[(x / em, -y / em) for x, y in contour] for contour in outline.contours]
