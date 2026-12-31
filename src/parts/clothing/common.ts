import * as THREE from 'three';
import type { BoneId } from '../../rig/bones';
import { cylinder } from '../geometry';
import { rigidBind } from '../rigidBind';
import type { PartContext, SlotParams } from '../types';

/**
 * Shared helpers for clothing shells. Shells are slightly larger than the body
 * parts they cover and rigid-bound to the same bone. Geometry is authored in
 * bone-local space (see body/torso.ts, arms.ts, legs.ts, feet.ts for the bodies).
 */

/** Shell thickness above the skin, per layer (metres at height=1). */
export const GROW = { under: 0.008, top: 0.012, outer: 0.018, bib: 0.026 } as const;

/** Cloth material from colour slot `i`, falling back to `fallback`. */
export function cloth(ctx: PartContext, params: SlotParams, i: number, fallback: string): THREE.Material {
  return ctx.materials.get(params.colors[i] ?? fallback, { kind: 'cloth' });
}

export function bind(ctx: PartContext, g: THREE.BufferGeometry, bone: BoneId, mat: THREE.Material, name: string): THREE.SkinnedMesh {
  return rigidBind(g, ctx.rig.boneIndex[bone], ctx.rig.skeleton, mat, name);
}

/** Torso segment height (Hips→Spine→Spine1→Spine2→Neck are one `seg` apart). */
export const seg = (ctx: PartContext) => ctx.rig.dims.torsoHeight / 4;

/**
 * Chest shell in Spine1-local space between y0..y1 (the body chest spans -1.2seg..+2seg,
 * radius tapering 0.5tw → 0.42tw). `grow` is added to the radius.
 */
export function chestShell(ctx: PartContext, y0: number, y1: number, grow: number, flare = 0): THREE.BufferGeometry {
  const d = ctx.rig.dims;
  const s = seg(ctx);
  const ds = d.torsoDepth / d.torsoWidth;
  const t = (y: number) => Math.min(1, Math.max(0, (y + 1.2 * s) / (3.2 * s)));
  const r = (y: number) => d.torsoWidth * (0.5 - 0.08 * t(y));
  const mid = r((y0 + y1) / 2);
  const g = cylinder(r(y1) + grow, r(y0) + grow + flare, y1 - y0, 8);
  g.scale(1, 1, (mid * ds + grow) / (mid + grow));
  g.translate(0, (y0 + y1) / 2, 0);
  return g;
}

/** Pelvis-area ring in Hips-local space, y0..y1, radii as body pelvis (0.48tw top → 0.44tw bottom). */
export function hipShell(ctx: PartContext, y0: number, y1: number, grow: number, flare = 0): THREE.BufferGeometry {
  const d = ctx.rig.dims;
  const s = seg(ctx);
  const ds = d.torsoDepth / d.torsoWidth;
  const r = (y: number) => d.torsoWidth * (0.44 + 0.04 * Math.min(1, Math.max(0, (y + 0.8 * s) / (1.6 * s))));
  const mid = r((y0 + y1) / 2);
  const g = cylinder(r(y1) + grow, r(y0) + grow + flare, y1 - y0, 8);
  g.scale(1, 1, (mid * ds + grow) / (mid + grow));
  g.translate(0, (y0 + y1) / 2, 0);
  return g;
}

/** Tube along ±x starting at the bone origin (arm bones): radius rIn at the joint, rOut at the far end. */
export function armTube(len: number, rIn: number, rOut: number, sign: 1 | -1, start = 0): THREE.BufferGeometry {
  const g = cylinder(rOut, rIn, len, 8);
  g.rotateZ(-sign * Math.PI / 2); // +y (rTop) → +x for the left arm
  g.translate(sign * (start + len / 2), 0, 0);
  return g;
}

/** Tube hanging down from the bone origin (leg bones): rTop at the joint, rBottom at the far end. */
export function legTube(len: number, rTop: number, rBottom: number, start = 0): THREE.BufferGeometry {
  const g = cylinder(rTop, rBottom, len, 8);
  g.translate(0, -(start + len / 2), 0);
  return g;
}
