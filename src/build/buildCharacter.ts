import * as THREE from 'three';
import { MESH_SLOTS, NONE, type CharacterConfig, type MeshSlotId } from '../config/schema';
import { buildSkeleton, type RigInfo } from '../rig/skeleton';
import { MaterialFactory, type MaterialMode } from '../parts/materials';
import { getPreset } from '../parts';
import { TRIANGLE_BUDGET, fitTriangleBudget, type BudgetReport, type SlotCost } from '../parts/budget';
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
   * Triangle budget (default TRIANGLE_BUDGET = 26.5k). Over it, parts switch to their lighter `lod1` variant
   * (never dropped; see src/parts/budget.ts). `null` = ignore the budget (full detail everywhere).
   */
  triangleBudget?: number | null;
}

export interface BuiltCharacter {
  root: THREE.Group;
  skeleton: THREE.Skeleton;
  clips: THREE.AnimationClip[];
  rig: RigInfo;
  meshes: THREE.SkinnedMesh[];
  /** Triangle budget outcome: total, slots shown at `lod1`, still over the limit + what lacks a lighter variant. */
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
  const buildSlot = (slot: MeshSlotId, c: PartContext) => {
    const sel = config[slot];
    if (sel.preset === NONE) return;
    const preset = getPreset(slot, sel.preset);
    if (!preset) {
      if (!c.detail) onMissing(slot, sel.preset);
      return;
    }
    const built = preset.build(c, sel);
    for (const mesh of built) {
      mesh.userData.slot = slot;
      mesh.userData.preset = preset.id;
      if (c.detail === 'lod1') mesh.userData.detail = 'lod1';
    }
    bySlot.set(slot, built);
  };
  for (const slot of MESH_SLOTS) buildSlot(slot, ctx);

  // Triangle budget: measure the full build, downgrade parts to their lighter variant if needed (never drop).
  const costs: Partial<Record<MeshSlotId, SlotCost>> = {};
  for (const [slot, ms] of bySlot) costs[slot] = { full: countTriangles(...ms) };
  const limit = opts.triangleBudget === undefined ? TRIANGLE_BUDGET : opts.triangleBudget;
  const total = Object.values(costs).reduce((n, c) => n + c!.full, 0);
  if (limit !== null && total > limit) {
    for (const slot of bySlot.keys()) {
      if (slot === 'body') continue;
      costs[slot]!.lod1 = getPreset(slot, config[slot].preset)?.lighterTriangles?.(ctx, config[slot]) ?? null;
    }
  }
  const budget = fitTriangleBudget(costs, limit);
  for (const slot of budget.lod1) {
    bySlot.get(slot)?.forEach((m) => m.geometry.dispose());
    buildSlot(slot, { ...ctx, detail: 'lod1' });
  }
  if (budget.lod1.length) budget.total = [...bySlot.values()].reduce((n, ms) => n + countTriangles(...ms), 0);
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
