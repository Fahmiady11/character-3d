/**
 * 3D face blendshapes (SPEC Q67). Pure data + math (no three / DOM).
 *
 * The rev10 face (bead eyes, clay brows, sculpted mouth) is driven by morph targets with ARKit-compatible names.
 * The 14 expressions are weight sets over these keys (the cards UI is unchanged); the 2D feature presets (eye /
 * brow / mouth styles) become small parametric offsets on the same keys, so old configs keep their character
 * without a schema change. ARKit sides are the CHARACTER's: `…Left` = character's left (+X) = image-right.
 */

export const ARKIT_KEYS = [
  'eyeBlinkLeft', 'eyeBlinkRight', 'eyeWideLeft', 'eyeWideRight', 'eyeSquintLeft', 'eyeSquintRight',
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'jawOpen', 'mouthClose', 'mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight',
  'mouthPucker', 'mouthFunnel', 'mouthLeft', 'mouthRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight', 'tongueOut',
] as const;
export type ArkitKey = (typeof ARKIT_KEYS)[number];

/** The full Apple ARKit 52 blendshape set (exact names; SPEC Q78). ARKIT_KEYS above = the subset the presets use. */
export const ARKIT52_KEYS = [
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight',
  'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight',
  'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight',
  'eyeWideLeft', 'eyeWideRight',
  'jawForward', 'jawLeft', 'jawOpen', 'jawRight',
  'mouthClose', 'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel',
  'mouthLeft', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight', 'mouthPucker',
  'mouthRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper', 'mouthSmileLeft',
  'mouthSmileRight', 'mouthStretchLeft', 'mouthStretchRight', 'mouthUpperUpLeft', 'mouthUpperUpRight',
  'noseSneerLeft', 'noseSneerRight', 'tongueOut',
] as const;
export type Arkit52Key = (typeof ARKIT52_KEYS)[number];

/** The 15 Oculus / ReadyPlayerMe visemes (SPEC Q78; lip-sync later, the rig view previews them). */
export const VISEME_KEYS = [
  'viseme_sil', 'viseme_PP', 'viseme_FF', 'viseme_TH', 'viseme_DD', 'viseme_kk', 'viseme_CH', 'viseme_SS',
  'viseme_nn', 'viseme_RR', 'viseme_aa', 'viseme_E', 'viseme_I', 'viseme_O', 'viseme_U',
] as const;
export type VisemeKey = (typeof VISEME_KEYS)[number];

/** Every face morph the app drives by name: ARKit 52 + visemes. */
export const FACE_SHAPE_KEYS: readonly FaceShapeKey[] = [...ARKIT52_KEYS, ...VISEME_KEYS];
export type FaceShapeKey = Arkit52Key | VisemeKey;
const FACE_SHAPE_SET = new Set<string>(FACE_SHAPE_KEYS);
export const isFaceShapeKey = (k: string): k is FaceShapeKey => FACE_SHAPE_SET.has(k);

export type FaceWeights = Partial<Record<FaceShapeKey, number>>;

const both = (l: ArkitKey, r: ArkitKey, w: number): FaceWeights => ({ [l]: w, [r]: w });

/** Expression presets (same names / order as the atlas EXPRESSIONS). */
export const EXPRESSION_WEIGHTS: Record<string, FaceWeights> = {
  neutral: {},
  smile: { ...both('mouthSmileLeft', 'mouthSmileRight', 0.6), ...both('cheekSquintLeft', 'cheekSquintRight', 0.2), browInnerUp: 0.05 },
  blink: { ...both('eyeBlinkLeft', 'eyeBlinkRight', 1) },
  happy: {
    ...both('mouthSmileLeft', 'mouthSmileRight', 0.9), ...both('eyeSquintLeft', 'eyeSquintRight', 0.6),
    ...both('cheekSquintLeft', 'cheekSquintRight', 0.6), ...both('eyeBlinkLeft', 'eyeBlinkRight', 0.35), jawOpen: 0.15, browInnerUp: 0.15,
  },
  surprised: { ...both('eyeWideLeft', 'eyeWideRight', 0.9), browInnerUp: 0.8, ...both('browOuterUpLeft', 'browOuterUpRight', 0.7), jawOpen: 0.45, mouthFunnel: 0.4 },
  sad: { ...both('mouthFrownLeft', 'mouthFrownRight', 0.7), browInnerUp: 0.7, ...both('eyeSquintLeft', 'eyeSquintRight', 0.15), mouthClose: 0.1 },
  angry: { ...both('browDownLeft', 'browDownRight', 0.9), ...both('mouthFrownLeft', 'mouthFrownRight', 0.5), ...both('eyeSquintLeft', 'eyeSquintRight', 0.35), mouthPucker: 0.15 },
  // atlas wink closes the image-right eye = the character's LEFT
  wink: { eyeBlinkLeft: 0.95, cheekSquintLeft: 0.5, mouthSmileLeft: 0.7, mouthSmileRight: 0.4, browDownLeft: 0.2 },
  sleepy: { ...both('eyeBlinkLeft', 'eyeBlinkRight', 0.55), ...both('browDownLeft', 'browDownRight', 0.1), browInnerUp: 0.1, mouthClose: 0.2 },
  // atlas smirk raises the image-right brow = the character's LEFT
  smirk: { browOuterUpLeft: 0.6, mouthSmileLeft: 0.6, mouthLeft: 0.25, eyeSquintRight: 0.2 },
  tired: { ...both('eyeBlinkLeft', 'eyeBlinkRight', 0.45), browInnerUp: 0.4, ...both('mouthFrownLeft', 'mouthFrownRight', 0.3), cheekPuff: 0.05 },
  laugh: {
    ...both('mouthSmileLeft', 'mouthSmileRight', 1), jawOpen: 0.6, ...both('eyeBlinkLeft', 'eyeBlinkRight', 0.6),
    ...both('cheekSquintLeft', 'cheekSquintRight', 0.8), browInnerUp: 0.25,
  },
  cheeky: {
    ...both('eyeSquintLeft', 'eyeSquintRight', 0.8), ...both('eyeBlinkLeft', 'eyeBlinkRight', 0.3),
    ...both('mouthSmileLeft', 'mouthSmileRight', 0.6), tongueOut: 0.8, jawOpen: 0.2, cheekPuff: 0.3,
  },
  curious: { ...both('eyeWideLeft', 'eyeWideRight', 0.5), browOuterUpLeft: 0.7, browInnerUp: 0.3, mouthPucker: 0.4, mouthRight: 0.15 },
};

/**
 * 2D feature presets → parametric offsets on the 3D face (the "migration" of eyes / brows / mouth styles:
 * meaningful ones shape the face, the rest — iris styles — are ignored). `brows: none` hides the brow meshes.
 */
export const PRESET_OFFSETS: Record<'eyes' | 'brows' | 'mouth', Record<string, FaceWeights>> = {
  eyes: { dot: {}, round: both('eyeWideLeft', 'eyeWideRight', 0.2), oval: both('eyeSquintLeft', 'eyeSquintRight', 0.12), sparkle: both('eyeWideLeft', 'eyeWideRight', 0.1) },
  brows: { thick: {}, soft: { browInnerUp: 0.12 }, straight: both('browDownLeft', 'browDownRight', 0.15), none: {} },
  mouth: {
    smile: both('mouthSmileLeft', 'mouthSmileRight', 0.15), cat: { ...both('mouthSmileLeft', 'mouthSmileRight', 0.25), mouthPucker: 0.1 },
    flat: {}, open: { jawOpen: 0.12 }, tiny: { mouthPucker: 0.3 },
  },
};

export interface FaceLike {
  eyes: { preset: string };
  brows: { preset: string };
  mouth: { preset: string };
  expression: string;
  /** Saved rig-view offsets (Q78), added on top of the expression (any ARKit 52 / viseme key). */
  weights?: FaceWeights;
}

/** Feature-preset offsets of a face config. */
export function presetOffsets(face: FaceLike): FaceWeights {
  return addWeights(addWeights({}, PRESET_OFFSETS.eyes[face.eyes.preset]), addWeights(
    { ...PRESET_OFFSETS.brows[face.brows.preset] }, PRESET_OFFSETS.mouth[face.mouth.preset]));
}

/** a + b per key (unclamped). */
export function addWeights(a: FaceWeights, b: FaceWeights | undefined): FaceWeights {
  const out: FaceWeights = { ...a };
  for (const [k, v] of Object.entries(b ?? {}) as [FaceShapeKey, number][]) out[k] = (out[k] ?? 0) + v;
  return out;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Full weight set for a face config showing `expression` (+ `extra`, e.g. a blink): offsets + preset + saved rig
 * weights (`face.weights`), clamped 0..1.
 */
export function faceWeights(face: FaceLike, expression = face.expression, extra?: FaceWeights): FaceWeights {
  const w = addWeights(addWeights(addWeights(presetOffsets(face), EXPRESSION_WEIGHTS[expression] ?? {}), face.weights), extra);
  const out: FaceWeights = {};
  for (const k of FACE_SHAPE_KEYS) {
    const v = w[k];
    if (v) out[k] = clamp01(v);
  }
  return out;
}

/** Idle blink cycle (Q67): a quick blink every BLINK_PERIOD s (+ a double blink every third), 0..1. */
export const BLINK_PERIOD = 3.6;
export const BLINK_LENGTH = 0.18;
export function blinkWeight(t: number): number {
  const cycle = Math.floor(t / BLINK_PERIOD);
  const local = t - cycle * BLINK_PERIOD;
  const tri = (x: number) => (x >= 0 && x <= BLINK_LENGTH ? 1 - Math.abs((2 * x) / BLINK_LENGTH - 1) : 0);
  return Math.max(tri(local), cycle % 3 === 2 ? tri(local - BLINK_LENGTH * 1.6) : 0);
}
