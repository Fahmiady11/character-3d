/** Expression definitions + atlas cell math (pure, no three / DOM). */

export const ATLAS_COLS = 4;
export const ATLAS_ROWS = 4;

/** half = sleepy half-lid, droop = tired heavy lid with under-eye line. */
export type EyeState = 'open' | 'wide' | 'closed' | 'happy' | 'half' | 'droop' | 'squeeze' | 'round';
export type MouthMood =
  | 'neutral' | 'smile' | 'grin' | 'o' | 'sad' | 'angry' | 'smirk' | 'sleepy' | 'tired' | 'laugh' | 'cheeky' | 'curious';

export interface ExpressionSpec {
  name: string;
  /** Image-left / image-right eye (image-right = character's left, +X). */
  eyeL: EyeState;
  eyeR: EyeState;
  /** Brow lift in cell units (+ = up). */
  browRaise: number;
  /** Optional separate lift for the image-right brow (defaults to browRaise). */
  browRaiseR?: number;
  /** Brow rotation, radians; + = inner ends down (angry), - = inner ends up (sad). */
  browTilt: number;
  mouth: MouthMood;
  /** Cheek opacity multiplier. */
  cheek: number;
}

/** Order == atlas layout (row-major, row 0 = top of the image). */
export const EXPRESSIONS: readonly ExpressionSpec[] = [
  { name: 'neutral', eyeL: 'open', eyeR: 'open', browRaise: 0, browTilt: 0, mouth: 'neutral', cheek: 0.8 },
  { name: 'smile', eyeL: 'open', eyeR: 'open', browRaise: 0.01, browTilt: -0.05, mouth: 'smile', cheek: 1 },
  { name: 'blink', eyeL: 'closed', eyeR: 'closed', browRaise: 0, browTilt: 0, mouth: 'neutral', cheek: 0.8 },
  { name: 'happy', eyeL: 'happy', eyeR: 'happy', browRaise: 0.02, browTilt: -0.1, mouth: 'grin', cheek: 1.3 },
  { name: 'surprised', eyeL: 'wide', eyeR: 'wide', browRaise: 0.06, browTilt: 0, mouth: 'o', cheek: 0.5 },
  { name: 'sad', eyeL: 'open', eyeR: 'open', browRaise: 0, browTilt: -0.35, mouth: 'sad', cheek: 0.5 },
  { name: 'angry', eyeL: 'open', eyeR: 'open', browRaise: -0.015, browTilt: 0.45, mouth: 'angry', cheek: 0.4 },
  { name: 'wink', eyeL: 'open', eyeR: 'happy', browRaise: 0.01, browTilt: -0.05, mouth: 'smile', cheek: 1 },
  { name: 'sleepy', eyeL: 'half', eyeR: 'half', browRaise: -0.005, browTilt: -0.1, mouth: 'sleepy', cheek: 0.9 },
  { name: 'smirk', eyeL: 'open', eyeR: 'open', browRaise: 0, browRaiseR: 0.035, browTilt: 0.08, mouth: 'smirk', cheek: 0.7 },
  { name: 'tired', eyeL: 'droop', eyeR: 'droop', browRaise: -0.01, browTilt: -0.25, mouth: 'tired', cheek: 0.3 },
  { name: 'laugh', eyeL: 'happy', eyeR: 'happy', browRaise: 0.03, browTilt: -0.12, mouth: 'laugh', cheek: 1.4 },
  { name: 'cheeky', eyeL: 'squeeze', eyeR: 'squeeze', browRaise: 0.02, browTilt: -0.1, mouth: 'cheeky', cheek: 1.3 },
  { name: 'curious', eyeL: 'round', eyeR: 'round', browRaise: 0.055, browTilt: -0.04, mouth: 'curious', cheek: 0.7 },
];

export const EXPRESSION_NAMES: readonly string[] = EXPRESSIONS.map((e) => e.name);

/** Format stored in material.userData.faceAtlas (survives GLTF export as extras). */
export interface FaceAtlasInfo {
  cols: number;
  rows: number;
  /** name -> [col, row]; row 0 = top row of the image. */
  cells: Record<string, [number, number]>;
  /** Currently shown expression. */
  current: string;
  /**
   * Cell-math flipY to use instead of `texture.flipY`. Written at export time:
   * GLTFExporter bakes the preview texture's flipY into the image and GLTFLoader
   * loads with flipY=false, so the loaded texture needs the *original* flipY
   * formula. Absent in the editor preview (texture.flipY is authoritative there).
   */
  flipY?: boolean;
}

export function buildCellMap(
  names: readonly string[] = EXPRESSION_NAMES,
  cols = ATLAS_COLS,
): Record<string, [number, number]> {
  const cells: Record<string, [number, number]> = {};
  names.forEach((n, i) => { cells[n] = [i % cols, Math.floor(i / cols)]; });
  return cells;
}

export function createAtlasInfo(current = 'neutral'): FaceAtlasInfo {
  return { cols: ATLAS_COLS, rows: ATLAS_ROWS, cells: buildCellMap(), current };
}

/** flipY to use for cell math: the atlas' stored flag when present, else the texture's own. */
export function effectiveFlipY(info: Pick<FaceAtlasInfo, 'flipY'>, tex: { flipY: boolean }): boolean {
  return typeof info.flipY === 'boolean' ? info.flipY : tex.flipY;
}

/**
 * Texture repeat/offset selecting a cell. `flipY` = texture.flipY
 * (three canvas textures: true; GLTFLoader textures: false).
 */
export function cellTransform(
  cols: number, rows: number, col: number, row: number, flipY = true,
): { repeat: [number, number]; offset: [number, number] } {
  return {
    repeat: [1 / cols, 1 / rows],
    offset: [col / cols, flipY ? 1 - (row + 1) / rows : row / rows],
  };
}
