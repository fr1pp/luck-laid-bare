/**
 * The renderer: everything that turns decoded pixels and a look into a die face, and faces into a
 * labelled strip. Nothing here touches files, the network or a runtime's own APIs, so it runs the
 * same in a browser as under Bun.
 */
export { type Lab, mix, type Rgb, toLab, toRgb } from "./colour.ts";
export {
  devilMask,
  type Face,
  type FaceSources,
  faceSeed,
  keepsGrain,
  type MaterialPatch,
  materialPatch,
  measurePalette,
  type Palette,
  renderFace,
  SIZE,
} from "./face.ts";
export { advance, type Font, labelGlyphs, outlines, polygons } from "./font.ts";
export { DEVIL, type FaceArt, FINISHES, type Finish, isPainted, LOOKS, type Look, look, modelOf, type Rings } from "./looks.ts";
export { type Bitmap, bitmap } from "./raster.ts";
export {
  type Contour,
  type Die,
  type Glyph,
  type Glyphs,
  IMG_WIDTH,
  imgHeight,
  type Layout,
  layout,
  odds,
  type Preset,
  percentages,
  preset,
  renderStrip,
  type Slot,
} from "./strip.ts";
