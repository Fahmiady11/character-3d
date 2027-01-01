import * as THREE from 'three';
import { MESH_SLOTS, NONE, type CharacterConfig, type MeshSlotId } from '../config/schema';
import { buildSkeleton, type RigInfo } from '../rig/skeleton';
import { MaterialFactory, type MaterialMode } from '../parts/materials';
import { getPreset } from '../parts';
import {
  HI_BUDGET, TIER_DETAIL, TRIANGLE_BUDGET, fitTriangleBudget, type BudgetReport, type DetailLevel, type QualityTier, type SlotCost,
} from '../parts/budget';
import type { PartContext } from '../parts/types';
import { buildClips } from '../anim';
import { poseFitOf } from '../pose';
import { applyHands } from '../hands';

export interface BuildOptions {
  materialMode?: MaterialMode;
  /** Reuse a factory (e.g. across rebuilds in the editor). */
  materials?: MaterialFactory;
  /** Called for selections whose preset id is not registered. Default: console.warn. */
  onMissingPreset?: (slot: MeshSlotId, id: string) => void;
  /**
   * Quality tier (SPEC Q77, default 'std'): every part is built at its HI / STD / LITE copy (STD when it lacks that
   * copy). Thumbnails and tests use the default; the viewport defaults to 'hi'.
   */
  quality?: QualityTier;
  /**
   * Triangle budget (default TRIANGLE_BUDGET = 26.5k; HI_BUDGET = 120k for quality 'hi'). Over it, parts step down
   * one tier (STD → LITE, or HI → STD for quality 'hi'), least visible first, body never (never dropped; see
   * src/parts/budget.ts). `null` = ignore the budget (the tier's detail everywhere).
   */
  triangleBudget?: number | null;
}

export interface BuiltCharacter {
  root: THREE.Group;
  skeleton: THREE.Skeleton;
  clips: THREE.AnimationClip[];
  rig: RigInfo;
  meshes: THREE.SkinnedMesh[];
  /**
   * Triangle budget outcome: total, slots stepped down one tier (`lod1`), still over the limit + what lacks a lighter
   * variant; `tier` / `slotTier` = requested tier and the tier each slot was built at.
   */
  budget: BudgetReport;
}

/** CharacterConfig → scene graph (root Group containing Hips bone + SkinnedMeshes) + clips. */
export function buildCharacter(config: CharacterConfig, opts: BuildOptions = {}): BuiltCharacter {
  const rig = buildSkeleton(config.proportions);
  const materials = opts.materials ?? new MaterialFactory({ mode: opts.materialMode });
  const ctx = { rig, config, materials };
  const onMissing = opts.onMissingPreset
    ?? ((slot, id) => console.warn(`[buildCharacter] no preset "${id}" for slot "${slot}"`));

  const root = new THREE.Group();
  root.name = config.name || 'Character';
  root.add(rig.root);

  const meshes: THREE.SkinnedMesh[] = [];
  const bySlot = new Map<MeshSlotId, THREE.SkinnedMesh[]>();
  const slotTier: Partial<Record<MeshSlotId, QualityTier>> = {};
  const quality = opts.quality ?? 'std';
  const tierDetail = TIER_DETAIL[quality];
  const buildSlot = (slot: MeshSlotId, detail: DetailLevel, rebuild = false) => {
    const sel = config[slot];
    if (sel.preset === NONE) return;
    const preset = getPreset(slot, sel.preset);
    if (!preset) {
      if (!rebuild) onMissing(slot, sel.preset);
      return;
    }
    const c: PartContext = detail === 'full' ? ctx : { ...ctx, detail };
    const built = preset.build(c, sel);
    for (const mesh of built) {
      mesh.userData.slot = slot;
      mesh.userData.preset = preset.id;
      if (detail !== 'full') mesh.userData.detail = detail;
    }
    bySlot.set(slot, built);
    slotTier[slot] = preset.tierOf?.(c, sel)
      ?? (detail === 'lod1' && preset.lighterTriangles?.(ctx, sel) != null ? 'lite' : 'std');
  };
  for (const slot of MESH_SLOTS) buildSlot(slot, tierDetail);

  // One step down per slot when over budget: HI → STD (quality 'hi'), STD → LITE (quality 'std'); LITE has nothing lighter.
  const step: DetailLevel | null = quality === 'hi' ? 'full' : quality === 'std' ? 'lod1' : null;
  const costs: Partial<Record<MeshSlotId, SlotCost>> = {};
  for (const [slot, ms] of bySlot) costs[slot] = { full: countTriangles(...ms) };
  const limit = opts.triangleBudget === undefined ? (quality === 'hi' ? HI_BUDGET : TRIANGLE_BUDGET) : opts.triangleBudget;
  const total = Object.values(costs).reduce((n, c) => n + c!.full, 0);
  if (limit !== null && total > limit) {
    for (const slot of bySlot.keys()) {
      if (slot === 'body') continue;
      const sel = config[slot];
      const preset = getPreset(slot, sel.preset);
      if (quality === 'hi') {
        costs[slot]!.lod1 = slotTier[slot] === 'hi' ? (preset?.tierTriangles?.(ctx, sel, 'std') ?? null) : null;
      } else if (quality === 'std') {
        costs[slot]!.lod1 = preset?.lighterTriangles?.(ctx, sel) ?? null;
      } else {
        costs[slot]!.lod1 = null;
      }
    }
  }
  const budget = fitTriangleBudget(costs, limit);
  // On HI, parts without a HI copy are already STD: "no lighter variant" would be misleading there.
  if (quality === 'hi') budget.missingLod = [];
  for (const slot of step ? budget.lod1 : []) {
    bySlot.get(slot)?.forEach((m) => m.geometry.dispose());
    buildSlot(slot, step!, true);
  }
  if (budget.lod1.length) budget.total = [...bySlot.values()].reduce((n, ms) => n + countTriangles(...ms), 0);
  budget.tier = quality;
  budget.slotTier = slotTier;
  for (const slot of MESH_SLOTS) {
    for (const mesh of bySlot.get(slot) ?? []) {
      meshes.push(mesh);
      root.add(mesh);
    }
  }

  // Finger gestures: body clips never key finger bones, so the build-time pose persists under any clip
  // (the viewport re-applies it every frame after the mixer as well).
  applyHands(rig.skeleton, config.hands);

  return { root, skeleton: rig.skeleton, clips: buildClips(rig, undefined, { fit: poseFitOf(config.body) }), rig, meshes, budget };
}

export function countTriangles(...objects: THREE.Object3D[]): number {
  let n = 0;
  for (const object of objects) object.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      const g = (o as THREE.Mesh).geometry;
      n += g.index ? g.index.count / 3 : g.getAttribute('position').count / 3;
    }
  });
  return n;
}
