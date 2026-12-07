/**
 * The renderer: turns a die's look and a few stored pixels into its faces and its strip. Nothing
 * here touches files or a runtime's own APIs, so it draws the same in a browser as under Bun.
 */
export { toLab } from "./colour.ts";
export { drawFace, FACE, type FaceInputs } from "./face.ts";
export { CARVING_REACH, faceInputs, type Pixels } from "./inputs.ts";
export type { Art, Lab, Look, Material } from "./look.ts";
export { LOOKS } from "./looks.ts";
export { stream } from "./noise.ts";
export type { Shape } from "./shape.ts";
export { type Die, drawStrip, faceSeed, geometry, odds, PRESETS, type Preset, type Slot, slotsOf } from "./strip.ts";
export { type Font, type Piece, setText, type Text } from "./text.ts";
