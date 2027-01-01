import { isFaceShapeKey } from '../face/blendshapes';
import { createDefaultConfig } from './defaults';
import {
  ACCESSORY_SLOTS, BODY_FRAMES, BODY_TYPES, CONFIG_VERSION, GESTURE_IDS, HEAD_SHAPES, NONE, POSE_IDS, PROPORTION_RANGE,
  EFFECTOR_IDS, NORMAL_STRENGTH_RANGE, POSE_IK_MAX, ROUGHNESS_RANGE, SKIN_SWATCHES, SOCKET_IDS, type PoseIk,
  type AccessorySelection, type CharacterConfig, type HeadShapeId, type MeshSlotId, type MorphMix,
  type PartSelection, type Proportions, type SkinSwatchId,
} from './schema';

type Json = Record<string, unknown>;

/** Thrown by migrate() for configs saved by a newer app version (must not be silently dropped). */
export class ConfigVersionError extends Error {
  constructor(readonly version: number, readonly supported: number = CONFIG_VERSION) {
    super(`Config version ${version} is newer than supported ${supported}`);
    this.name = 'ConfigVersionError';
  }
}

/**
 * Legacy (v1 procedural / v1 clay) part id -> v2 id per mesh slot. Ids not listed map to LEGACY_DEFAULT
 * (single v2 style, Q40); NONE stays NONE. Slots without v2 parts (back/handheld) keep their ids.
 */
export const LEGACY_TO_V2: Partial<Record<MeshSlotId, Record<string, string>>> = {
  body: {}, top: {}, bottom: {}, shoes: {}, hair: {},
  hat: { cap: 'v2-cap' },
  glasses: { round: 'v2-round' },
};
export const LEGACY_DEFAULT: Partial<Record<MeshSlotId, string>> = {
  body: 'v2-chibi', top: 'v2-tshirt', bottom: 'v2-jeans', shoes: 'v2-sneakers', hair: 'v2-side-part',
  hat: 'v2-cap', glasses: 'v2-round',
};
/** v1 head preset (procedural or clay) -> v3 head shape. */
export const LEGACY_HEAD_SHAPE: Record<string, HeadShapeId> = {
  round: 'round', square: 'square', egg: 'oval', bean: 'chubby',
  'clay-round': 'round', 'clay-square': 'square', 'clay-egg': 'oval', 'clay-bean': 'chubby',
};

/** v2 equivalent of a legacy preset id (v2 ids / NONE / slots without v2 parts are returned as-is). */
export function legacyToV2(slot: MeshSlotId, id: string): string {
  if (id === NONE || id.startsWith('v2-')) return id;
  const def = LEGACY_DEFAULT[slot];
  if (!def) return id;
  return LEGACY_TO_V2[slot]?.[id] ?? def;
}
/** @deprecated v2 name; kept for callers of the clay-era API. */
export const legacyToClay = legacyToV2;

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

function mergePart(def: PartSelection, raw: unknown): PartSelection {
  if (!isObj(raw)) return def;
  const out: PartSelection = {
    preset: typeof raw.preset === 'string' ? raw.preset : def.preset,
    colors: Array.isArray(raw.colors) ? raw.colors.filter((c): c is string => typeof c === 'string') : def.colors,
  };
  if (isObj(raw.params)) out.params = raw.params as PartSelection['params'];
  // v5 (Q66) surface overrides; absent in older configs (= preset defaults)
  const rough = roughnessList(raw.roughness);
  if (rough) out.roughness = rough;
  const ns = clampNum(raw.normalStrength, NORMAL_STRENGTH_RANGE.min, NORMAL_STRENGTH_RANGE.max);
  if (ns !== undefined) out.normalStrength = ns;
  return out;
}

function clampNum(v: unknown, min: number, max: number): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined;
}

/** Roughness overrides: numbers clamped to ROUGHNESS_RANGE; non-numbers become holes (= default). */
function roughnessList(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined;
  const out: number[] = [];
  v.slice(0, 8).forEach((x, i) => {
    const r = clampNum(x, ROUGHNESS_RANGE.min, ROUGHNESS_RANGE.max);
    if (r !== undefined) out[i] = r;
  });
  return out.length ? out : undefined;
}

function vec3(raw: unknown, def: [number, number, number]): [number, number, number] {
  if (!Array.isArray(raw) || raw.length !== 3 || !raw.every((n) => typeof n === 'number' && Number.isFinite(n))) return def;
  const [x, y, z] = raw as [number, number, number];
  return [x, y, z];
}

function mergeAccessory(def: AccessorySelection, raw: unknown): AccessorySelection {
  const base = mergePart(def, raw);
  const r = isObj(raw) ? raw : {};
  return {
    ...base,
    socket: (SOCKET_IDS as readonly unknown[]).includes(r.socket) ? (r.socket as AccessorySelection['socket']) : def.socket,
    offset: vec3(r.offset, def.offset),
    rotation: vec3(r.rotation, def.rotation),
    scale: typeof r.scale === 'number' && r.scale > 0 ? r.scale : def.scale,
  };
}

function mergeMorph<T extends string>(def: MorphMix<T>, raw: unknown, ids: readonly T[]): MorphMix<T> {
  if (!isObj(raw)) return { preset: def.preset, weights: { ...def.weights } };
  const preset = raw.preset === 'custom' || (ids as readonly unknown[]).includes(raw.preset) ? (raw.preset as T | 'custom') : def.preset;
  const weights: Partial<Record<T, number>> = {};
  if (isObj(raw.weights)) {
    for (const id of ids.slice(1)) {
      const w = raw.weights[id];
      if (typeof w === 'number' && Number.isFinite(w)) weights[id] = Math.min(1, Math.max(0, w));
    }
  }
  return { preset, weights };
}

/** Pose preset + v6 custom IK offsets (finite vec3s, each ≤ POSE_IK_MAX long; others dropped). */
function poseOf(raw: unknown, defPreset: CharacterConfig['pose']['preset']): CharacterConfig['pose'] {
  const r = isObj(raw) ? raw : {};
  const out: CharacterConfig['pose'] = { preset: pickId(POSE_IDS, r.preset, defPreset) };
  if (isObj(r.ik)) {
    const ik: PoseIk = {};
    for (const id of EFFECTOR_IDS) {
      const v = vec3(r.ik[id], [NaN, NaN, NaN]);
      if (v.every(Number.isFinite) && Math.hypot(...v) <= POSE_IK_MAX) ik[id] = v;
    }
    if (Object.keys(ik).length) out.ik = ik;
  }
  return out;
}

const pickId = <T extends string>(ids: readonly T[], v: unknown, def: T): T => ((ids as readonly unknown[]).includes(v) ? (v as T) : def);

/**
 * Accepts any parsed JSON and returns a valid current-version CharacterConfig.
 * Unknown/missing fields fall back to defaults. v0/v1/v2 configs are upgraded (legacy part ids -> v2 ids,
 * v1 body-part slots dropped, head preset -> head shape).
 */
export function migrate(input: unknown): CharacterConfig {
  const def = createDefaultConfig();
  if (!isObj(input)) return def;
  const version = typeof input.version === 'number' ? input.version : 0;
  if (version > CONFIG_VERSION) {
    throw new ConfigVersionError(version);
  }
  const raw = input;

  const props: Proportions = { ...def.proportions };
  if (isObj(raw.proportions)) {
    for (const k of Object.keys(props) as (keyof Proportions)[]) {
      const v = raw.proportions[k];
      if (typeof v === 'number' && Number.isFinite(v)) {
        const { min, max } = PROPORTION_RANGE[k];
        props[k] = Math.min(max, Math.max(min, v));
      }
    }
  }

  const face = { ...def.face };
  if (isObj(raw.face)) {
    for (const k of ['eyes', 'brows', 'mouth', 'cheeks'] as const) {
      const f = raw.face[k];
      if (isObj(f)) {
        face[k] = {
          preset: typeof f.preset === 'string' ? f.preset : def.face[k].preset,
          color: typeof f.color === 'string' ? f.color : def.face[k].color,
        };
      }
    }
    if (typeof raw.face.expression === 'string') face.expression = raw.face.expression;
    if (isObj(raw.face.weights)) {
      const w: Record<string, number> = {};
      for (const [k, v] of Object.entries(raw.face.weights)) {
        if (isFaceShapeKey(k) && typeof v === 'number' && Number.isFinite(v) && v !== 0) w[k] = Math.max(-1, Math.min(1, v));
      }
      if (Object.keys(w).length) face.weights = w;
    }
  }

  const rawSkin = isObj(raw.skin) ? raw.skin : {};
  const skinColor = typeof rawSkin.color === 'string' ? rawSkin.color : def.skin.color;
  const swatchIds = SKIN_SWATCHES.map((s) => s.id);
  const skin: CharacterConfig['skin'] = { color: skinColor };
  if ((swatchIds as readonly unknown[]).includes(rawSkin.swatch)) skin.swatch = rawSkin.swatch as SkinSwatchId;
  else if (!isObj(raw.skin)) skin.swatch = def.skin.swatch;
  const skinRough = clampNum(rawSkin.roughness, ROUGHNESS_RANGE.min, ROUGHNESS_RANGE.max);
  if (skinRough !== undefined) skin.roughness = skinRough;

  const rawBody = isObj(raw.body) ? raw.body : {};
  const rawHead = isObj(raw.head) ? raw.head : {};
  const rawHands = version >= 3 && isObj(raw.hands) ? raw.hands : {};
  const hand = (side: 'L' | 'R') => ({
    gesture: pickId(GESTURE_IDS, isObj(rawHands[side]) ? rawHands[side].gesture : undefined, def.hands[side].gesture),
  });

  const out: CharacterConfig = {
    ...def,
    version: CONFIG_VERSION,
    name: typeof raw.name === 'string' ? raw.name : def.name,
    skin,
    proportions: props,
    face,
    // v4 (Q58): bodyFrame morph; older configs get the default (male) frame
    body: {
      ...mergePart(def.body, raw.body),
      type: mergeMorph(def.body.type, rawBody.type, BODY_TYPES),
      frame: mergeMorph(def.body.frame, version >= 4 ? rawBody.frame : undefined, BODY_FRAMES),
    },
    head: { shape: mergeMorph(def.head.shape, rawHead.shape, HEAD_SHAPES) },
    hands: { L: hand('L'), R: hand('R') },
    pose: poseOf(raw.pose, def.pose.preset),
    top: mergePart(def.top, raw.top),
    outer: mergePart(def.outer, raw.outer),
    bottom: mergePart(def.bottom, raw.bottom),
    shoes: mergePart(def.shoes, raw.shoes),
  };
  for (const s of ACCESSORY_SLOTS) out[s] = mergeAccessory(def[s], raw[s]);
  if (version < 3) {
    // v3: one continuous v2 body; v1 head preset becomes a head-shape morph; legacy part ids -> v2 ids.
    out.body = { ...def.body, colors: [] };
    const headId = isObj(raw.head) && typeof raw.head.preset === 'string' ? raw.head.preset : '';
    out.head = { shape: { preset: LEGACY_HEAD_SHAPE[headId] ?? def.head.shape.preset, weights: {} } };
    for (const slot of Object.keys(LEGACY_DEFAULT) as MeshSlotId[]) {
      const sel = out[slot];
      sel.preset = legacyToV2(slot, sel.preset);
    }
  }
  return out;
}
