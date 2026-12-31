/**
 * Thumbnail cache keys (pure). A key = kind + subject (slot/preset, clip, …) + preview mode +
 * a hash of exactly the config fields that can change what the thumbnail shows.
 */
import {
  NONE, type CharacterConfig, type GestureId, type HandSide, type MeshSlotId, type PoseId, type SlotId,
} from '../config/schema';
import { glbBodyHash, glbPartsVersion } from '../parts/glb/loader';
import { POSE_PRESETS } from '../pose';

/**
 * Asset generation of the loaded GLB parts: load counter + the published body hash (bodyHash of the body
 * manifest), so cards re-render when a new body revision (e.g. rev10 3D face) is loaded.
 */
export function assetKey(): string {
  return `g${glbPartsVersion()}.${glbBodyHash() ?? '-'}`;
}

export type Region = 'head' | 'torso' | 'back' | 'legs' | 'feet' | 'hand' | 'body';

/** Camera framing for each slot's preset cards. */
export const SLOT_REGION: Record<SlotId, Region> = {
  body: 'body', head: 'head', face: 'head', hair: 'head', hat: 'head', glasses: 'head',
  top: 'torso', outer: 'torso',
  back: 'back',
  bottom: 'legs',
  shoes: 'feet',
  hands: 'hand', handheld: 'hand',
  skin: 'body', proportions: 'body', pose: 'body',
};

type ConfigField = Exclude<keyof CharacterConfig, 'version' | 'name'>;

/**
 * Config fields whose meshes can be visible in a region's framing (generous on purpose:
 * a superfluous field only costs a cache miss, a missing one shows a stale thumbnail).
 * The v2 body is one mesh whose morphs/proportions/skin/layer culling affect every region.
 */
const ALL_PARTS: readonly ConfigField[] = [
  'skin', 'proportions', 'body', 'head', 'hands', 'pose',
  'top', 'outer', 'bottom', 'shoes', 'hair', 'hat', 'glasses', 'back', 'handheld',
];
const REGION_FIELDS: Record<Region, readonly ConfigField[]> = {
  head: [...ALL_PARTS, 'face'],
  torso: [...ALL_PARTS, 'face'],
  back: ALL_PARTS,
  legs: ['skin', 'proportions', 'body', 'hands', 'top', 'outer', 'bottom', 'shoes', 'back', 'handheld'],
  feet: ['skin', 'proportions', 'body', 'top', 'outer', 'bottom', 'shoes'],
  hand: ['skin', 'proportions', 'body', 'hands', 'top', 'outer', 'handheld'],
  body: [...ALL_PARTS, 'face'],
};

export function regionFields(region: Region): readonly ConfigField[] {
  return REGION_FIELDS[region];
}

/** JSON with sorted object keys, so equal configs hash equally regardless of key order. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

/** 32-bit FNV-1a, hex. */
export function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function hashFields(config: CharacterConfig, fields: readonly ConfigField[]): string {
  const pick: Record<string, unknown> = {};
  for (const f of fields) pick[f] = config[f];
  return hashString(stableStringify(pick));
}

/** `config` with `slot`'s preset replaced by `preset` (structural sharing; never mutates). */
export function withPreset(config: CharacterConfig, slot: MeshSlotId, preset: string): CharacterConfig {
  if (config[slot].preset === preset) return config;
  return { ...config, [slot]: { ...config[slot], preset } };
}

/** Which socket the hand framing should look at for this config. */
export function handSide(config: CharacterConfig): 'hand_L' | 'hand_R' {
  return config.handheld.preset !== NONE && config.handheld.socket === 'hand_L' ? 'hand_L' : 'hand_R';
}

export function partThumbKey(config: CharacterConfig, slot: MeshSlotId, preset: string, mode: string): string {
  const cand = withPreset(config, slot, preset);
  return `part|${slot}|${preset}|${mode}|${assetKey()}|${hashFields(cand, regionFields(SLOT_REGION[slot]))}`;
}

/** `config` with one hand's gesture replaced (structural sharing; never mutates). */
export function withGesture(config: CharacterConfig, side: HandSide, gesture: GestureId): CharacterConfig {
  if (config.hands[side].gesture === gesture) return config;
  return { ...config, hands: { ...config.hands, [side]: { gesture } } };
}

/** `config` with the pose preset replaced. */
export function withPose(config: CharacterConfig, pose: PoseId): CharacterConfig {
  return config.pose.preset === pose ? config : { ...config, pose: { preset: pose } };
}

/** Gesture card: the current character's `side` hand showing `gesture` (only the hand region's fields). */
export function gestureThumbKey(config: CharacterConfig, side: HandSide, gesture: GestureId, mode: string): string {
  const cand = withGesture(config, side, gesture);
  return `gesture|${side}|${gesture}|${mode}|${assetKey()}|${hashFields(cand, regionFields('hand'))}`;
}

/** Pose card: full body in pose `pose`. */
export function poseThumbKey(config: CharacterConfig, pose: PoseId, mode: string): string {
  // the pose data itself is part of the key: re-fitted pose values (src/pose) show up without a stale card
  const data = hashString(stableStringify({ b: POSE_PRESETS[pose]?.bones, f: POSE_PRESETS[pose]?.fit, h: POSE_PRESETS[pose]?.hips }));
  return `pose|${pose}|${mode}|${assetKey()}|${data}|${hashFields(withPose(config, pose), regionFields('body'))}`;
}

export function animThumbKey(config: CharacterConfig, clip: string, mode: string): string {
  return `anim|${clip}|${mode}|${assetKey()}|${hashFields(config, regionFields('body'))}`;
}

export function characterThumbKey(id: string, config: CharacterConfig, mode: string): string {
  return `char|${id}|${mode}|${assetKey()}|${hashFields(config, regionFields('body'))}`;
}

export function faceThumbKey(face: CharacterConfig['face'], skin: string, expression: string): string {
  return `face|${expression}|${hashString(stableStringify({ face: { ...face, expression: undefined }, skin }))}`;
}

/** 3D face card: the head region of the candidate config (incl. its face + expression). */
export function face3dThumbKey(config: CharacterConfig, mode: string): string {
  return `${mode}|${assetKey()}|${hashFields(config, regionFields('head'))}|${hashString(stableStringify(config.face))}`;
}
