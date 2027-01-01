import type { DetailLevel, QualityTier } from './budget';
import type * as THREE from 'three';
import type { CharacterConfig, MeshSlotId, SlotParams } from '../config/schema';
import type { RigInfo } from '../rig/skeleton';
import type { MaterialFactory } from './materials';

export type { SlotParams } from '../config/schema';
export type { RigInfo } from '../rig/skeleton';

/**
 * v1 body-part slots. Not config slots any more (v3 has one continuous `body`), but their procedural
 * presets stay registered (hidden) under these names: the hidden `body` preset `procedural` composes
 * them as the fallback rendered until the v2 body GLB has loaded.
 */
export const LEGACY_BODY_SLOTS = ['head', 'torso', 'arms', 'hands', 'legs', 'feet'] as const;
export type LegacyBodySlot = (typeof LEGACY_BODY_SLOTS)[number];
/** Registry namespace of a preset. */
export type PartSlot = MeshSlotId | LegacyBodySlot;

export interface PartContext {
  rig: RigInfo;
  config: CharacterConfig;
  materials: MaterialFactory;
  /**
   * Detail level: the quality tier's level (SPEC Q77: 'hi' | 'full' = STD | 'lod1' = LITE), possibly lowered by the
   * triangle budget fitter (src/parts/budget.ts). Default 'full'. Parts lacking that copy build STD.
   */
  detail?: DetailLevel;
}

/**
 * A selectable option for one slot. Every returned mesh must be a SkinnedMesh bound to
 * `ctx.rig.skeleton`: procedural presets rigid-bind (rigidBind()/socketBind() from parts/rigidBind.ts),
 * v2 GLB presets are smooth-skinned with the authored weights (parts/glb/build.ts).
 *
 * `source: 'glb'` = mesh data comes from a Blender-authored GLB (parts/glb/); such presets
 * render a procedural fallback until the GLB is loaded.
 */
export interface PartPreset {
  id: string;
  label: string;
  slot: PartSlot;
  source: 'procedural' | 'glb';
  /**
   * Legacy/internal preset: still registered (old configs and GLB fallbacks resolve to it) but
   * not offered in the UI, randomizer or preset characters — `listPresets` skips it by default.
   */
  hidden?: boolean;
  build(ctx: PartContext, params: SlotParams): THREE.SkinnedMesh[];
  /** Default GGX roughness per colour index (Q66); unset entries use the material-kind default. */
  roughness?: number[];
  /**
   * Triangles the part would have at `detail: 'lod1'` for this selection, or null when it ships no lighter
   * variant (the budget fitter then leaves it at full detail and reports it).
   */
  lighterTriangles?(ctx: PartContext, params: SlotParams): number | null;
  /**
   * Triangles of the part built at `tier` for this selection (before body culling), or null when it ships no copy
   * of that tier (SPEC Q77; GLB presets). Absent = procedural: STD only (+ `lighterTriangles` for LITE).
   */
  tierTriangles?(ctx: PartContext, params: SlotParams, tier: QualityTier): number | null;
  /** Tier the part actually builds at for `ctx.detail` (fallback STD). Absent = derived from `lighterTriangles`. */
  tierOf?(ctx: PartContext, params: SlotParams): QualityTier;
}
