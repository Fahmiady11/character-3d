/**
 * CharacterConfig — the single serialisable description of a character.
 * Bump CONFIG_VERSION and extend migrate.ts whenever the shape changes.
 */
export const CONFIG_VERSION = 6 as const;

/** Sentinel preset id meaning "slot is empty" (optional slots only). */
export const NONE = 'none' as const;

/**
 * Editor slots (v3). The v2 body is ONE continuous skinned mesh (head, hands, feet included), so the
 * v1 body-part slots (torso/arms/legs/feet) are gone; `head` = head-shape morphs, `body` = the body
 * mesh + body-type morphs, `hands` = finger gestures, `pose` = static pose preset, `outer` = layer over `top`.
 */
export const SLOT_IDS = [
  'body', 'head', 'face', 'skin', 'proportions', 'hands', 'pose',
  'hair', 'hat', 'glasses', 'top', 'outer', 'bottom', 'shoes', 'back', 'handheld',
] as const;
export type SlotId = (typeof SLOT_IDS)[number];

export type SlotKind = 'body' | 'face' | 'accessory' | 'clothing';

export const SLOT_KIND: Record<SlotId, SlotKind> = {
  body: 'body', head: 'body', face: 'face', skin: 'body', proportions: 'body', hands: 'body', pose: 'body',
  hair: 'accessory', hat: 'accessory', glasses: 'accessory', back: 'accessory', handheld: 'accessory',
  top: 'clothing', outer: 'clothing', bottom: 'clothing', shoes: 'clothing',
};

/** Slots whose geometry comes from registered PartPresets, in build order. */
export const MESH_SLOTS = [
  'body', 'top', 'outer', 'bottom', 'shoes',
  'hair', 'hat', 'glasses', 'back', 'handheld',
] as const satisfies readonly SlotId[];
export type MeshSlotId = (typeof MESH_SLOTS)[number];

export const ACCESSORY_SLOTS = ['hair', 'hat', 'glasses', 'back', 'handheld'] as const satisfies readonly MeshSlotId[];
export type AccessorySlotId = (typeof ACCESSORY_SLOTS)[number];

export const OPTIONAL_SLOTS = ['top', 'outer', 'bottom', 'shoes', ...ACCESSORY_SLOTS] as const satisfies readonly MeshSlotId[];

/** Body-type morph targets (Q47). `neutral` = the basis shape (no morph). Glb morph name = `body_<id>`. */
export const BODY_TYPES = ['neutral', 'slender', 'muscular', 'chubby', 'toddler'] as const;
export type BodyTypeId = (typeof BODY_TYPES)[number];
/** Body frame (Q58): `male` = the basis shape, `female` = morph `frame_female`; combines with BODY_TYPES. */
export const BODY_FRAMES = ['male', 'female'] as const;
export type BodyFrameId = (typeof BODY_FRAMES)[number];
/** Head-shape morph targets (Q47). `round` = the basis shape. Glb morph name = `head_<id>`. */
export const HEAD_SHAPES = ['round', 'oval', 'chubby', 'square', 'heart', 'toddler'] as const;
export type HeadShapeId = (typeof HEAD_SHAPES)[number];

/** Finger gestures (Q45, data in src/hands, authored in tools/blender/v2/gestures.json). */
export const GESTURE_IDS = ['open', 'relaxed', 'fist', 'grip', 'point', 'thumbs_up', 'peace', 'clap'] as const;
export type GestureId = (typeof GESTURE_IDS)[number];
export const HAND_SIDES = ['L', 'R'] as const;
export type HandSide = (typeof HAND_SIDES)[number];

/** Static pose presets (Q46, data in src/pose). */
export const POSE_IDS = ['stand', 'wave', 'arms_crossed', 'hands_on_hips', 'sit', 'walk_step'] as const;
export type PoseId = (typeof POSE_IDS)[number];

/** IK effectors of the custom pose (Q68b): wrists and ankles. */
export const EFFECTOR_IDS = ['hand_L', 'hand_R', 'foot_L', 'foot_R'] as const;
export type EffectorId = (typeof EFFECTOR_IDS)[number];
/**
 * v6: custom pose = per-effector offset (metres, character space) from where the pose preset (+ foot planting)
 * puts that wrist / ankle; solved with two-bone IK. Offsets (not absolute targets) so they survive proportion
 * and body changes.
 */
export type PoseIk = Partial<Record<EffectorId, Vec3>>;
/** Max offset length kept by migrate (m). */
export const POSE_IK_MAX = 1;

/** Skin swatches from the body sheet (Q50); `skin.color` stays the source of truth (free picker allowed). */
export const SKIN_SWATCHES = [
  { id: 'porcelain', label: 'Porcelain', color: '#fbe3d3' },
  { id: 'peach-light', label: 'Peach Light', color: '#eeac84' },   // warmer default (ref colour pass, 2027-01-01)
  { id: 'warm-sand', label: 'Warm Sand', color: '#e8b48a' },
  { id: 'sun-kissed-tan', label: 'Sun-kissed Tan', color: '#d39a6c' },
  { id: 'olive', label: 'Olive', color: '#a8905e' },
  { id: 'warm-brown', label: 'Warm Brown', color: '#9a6644' },
  { id: 'deep-bronze', label: 'Deep Bronze', color: '#7a4b31' },
  { id: 'dark-espresso', label: 'Dark Espresso', color: '#4f3022' },
] as const;
export type SkinSwatchId = (typeof SKIN_SWATCHES)[number]['id'];

export const SOCKET_IDS = ['head-top', 'face', 'back', 'hand_L', 'hand_R'] as const;
export type SocketId = (typeof SOCKET_IDS)[number];

export type Vec3 = [number, number, number];
/** CSS hex colour, e.g. "#f2c9a0". */
export type Color = string;

export type ParamValue = number | string | boolean;

/** Selection for a mesh slot. `preset` = registered PartPreset id or NONE. */
export interface PartSelection {
  preset: string;
  /** Preset-defined colour list; index 0 = primary. */
  colors: Color[];
  /** Free-form preset parameters. */
  params?: Record<string, ParamValue>;
  /**
   * v5 (Q66): GGX roughness per colour region, index-aligned with `colors` (0 = main/hair, 1 = accent,
   * 2 = detail). Missing entries use the preset / material-kind default (see `regionRoughness`).
   */
  roughness?: number[];
  /** v5 (Q66): multiplier on the parts' baked tangent-space normal maps (normalScale). Default 1. */
  normalStrength?: number;
}

/** Accessory selection adds socket placement (editable via gizmo). */
export interface AccessorySelection extends PartSelection {
  socket: SocketId;
  offset: Vec3;
  /** Euler XYZ, radians. */
  rotation: Vec3;
  scale: number;
}

export interface FaceFeature {
  preset: string;
  color: Color;
}

export interface FaceConfig {
  eyes: FaceFeature;
  brows: FaceFeature;
  mouth: FaceFeature;
  cheeks: FaceFeature;
  /** Expression shown in the editor preview (atlas cell name). */
  expression: string;
  /**
   * Saved rig-view blendshape offsets (SPEC Q78): ARKit 52 / viseme name → weight in -1..1, added on top of the
   * expression (result clamped 0..1). Absent = none. Written by the rig view's "Save to expression".
   */
  weights?: Partial<Record<string, number>>;
}

/** Slider multipliers, 1 = default chibi template. */
export interface Proportions {
  height: number;
  bodyWidth: number;
  armLength: number;
  legLength: number;
  headSize: number;
}

/**
 * Slider ranges. Proportions act on BONES (rest offsets/segment lengths + per-bone scale) and the skinned
 * v2 meshes follow via linear-blend deformation (src/parts/glb/build.ts) — kept moderate so joints stay clean.
 */
export const PROPORTION_RANGE: Record<keyof Proportions, { min: number; max: number; step: number }> = {
  height: { min: 0.85, max: 1.2, step: 0.01 }, // uniform scale: no distortion
  bodyWidth: { min: 0.85, max: 1.2, step: 0.01 },
  armLength: { min: 0.85, max: 1.15, step: 0.01 },
  legLength: { min: 0.85, max: 1.2, step: 0.01 },
  headSize: { min: 0.9, max: 1.12, step: 0.01 },
};

/**
 * Morph blend (Q47): `preset` = one chip (the basis id = no morph); `custom` = free `weights` (0..1 per
 * non-basis morph, set by blend sliders). Use effectiveMorphWeights() to read it.
 */
export interface MorphMix<T extends string> {
  preset: T | 'custom';
  weights: Partial<Record<T, number>>;
}

/** Body mesh selection (`preset` = v2 body mesh id) + body-type morphs + male/female frame morph (Q58). */
export interface BodySelection extends PartSelection {
  type: MorphMix<BodyTypeId>;
  frame: MorphMix<BodyFrameId>;
}

export interface HandsConfig {
  L: { gesture: GestureId };
  R: { gesture: GestureId };
}

export interface CharacterConfig {
  version: typeof CONFIG_VERSION;
  name: string;
  /** `swatch` = id of the picked SKIN_SWATCHES chip (undefined after a free colour pick). */
  skin: { color: Color; swatch?: SkinSwatchId; /** v5: GGX roughness of every skin region (default SKIN_ROUGHNESS). */ roughness?: number };
  proportions: Proportions;
  face: FaceConfig;

  body: BodySelection;
  head: { shape: MorphMix<HeadShapeId> };
  hands: HandsConfig;
  pose: { preset: PoseId; ik?: PoseIk };

  top: PartSelection;
  /** Layer over `top` (vest, apron, jacket…, Q48). Registry empty for now. */
  outer: PartSelection;
  bottom: PartSelection;
  shoes: PartSelection;

  hair: AccessorySelection;
  hat: AccessorySelection;
  glasses: AccessorySelection;
  back: AccessorySelection;
  handheld: AccessorySelection;
}

/** Weights to apply for a morph mix: one-hot for a preset chip, clamped sliders for `custom`. Basis omitted. */
export function effectiveMorphWeights<T extends string>(mix: MorphMix<T>, ids: readonly T[]): Partial<Record<T, number>> {
  const basis = ids[0];
  if (mix.preset !== 'custom') return mix.preset === basis ? {} : ({ [mix.preset]: 1 } as Partial<Record<T, number>>);
  const out: Partial<Record<T, number>> = {};
  for (const id of ids.slice(1)) {
    const w = mix.weights[id];
    if (typeof w === 'number' && Number.isFinite(w) && w > 0) out[id] = Math.min(1, w);
  }
  return out;
}

/** Surface ranges (Q66). Roughness = GGX roughness factor (exported as glTF roughnessFactor). */
export const ROUGHNESS_RANGE = { min: 0.05, max: 1, step: 0.01 } as const;
export const NORMAL_STRENGTH_RANGE = { min: 0, max: 2, step: 0.05 } as const;
/** Default GGX roughness per material kind (clay look): skin, cloth (main/accent/detail), hair/other. */
export const SKIN_ROUGHNESS = 0.6;
export const CLOTH_ROUGHNESS = 0.8;
export const DEFAULT_ROUGHNESS = 0.7;

/** Colour-region name of colour index `i` in `slot` (hair slot: index 0 is `hair`). */
export function colorRegion(slot: SlotId, i: number): 'main' | 'hair' | 'accent' | 'detail' {
  if (i === 0) return slot === 'hair' ? 'hair' : 'main';
  return i === 1 ? 'accent' : 'detail';
}

/** Default roughness of colour index `i` in `slot` when the selection doesn't override it. */
export function defaultRoughness(slot: SlotId, i: number, presetDefaults?: readonly number[]): number {
  const p = presetDefaults?.[i];
  if (typeof p === 'number' && Number.isFinite(p)) return p;
  return colorRegion(slot, i) === 'hair' ? DEFAULT_ROUGHNESS : CLOTH_ROUGHNESS;
}

/** Effective roughness of colour index `i` of a selection (override → preset default → kind default). */
export function regionRoughness(slot: SlotId, sel: Pick<PartSelection, 'roughness'>, i: number, presetDefaults?: readonly number[]): number {
  const r = sel.roughness?.[i];
  return typeof r === 'number' && Number.isFinite(r) ? r : defaultRoughness(slot, i, presetDefaults);
}

/** What a PartPreset.build receives for its slot. */
export type SlotParams = PartSelection | AccessorySelection;

export function isAccessorySlot(slot: SlotId): slot is AccessorySlotId {
  return (ACCESSORY_SLOTS as readonly SlotId[]).includes(slot);
}
