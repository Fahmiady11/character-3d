import * as THREE from 'three';
import { rigidBind } from '../rigidBind';
import type { PartContext, SlotParams } from '../types';

/** Body parts default to the skin colour unless the preset selection overrides colours[0]. */
export function skinMaterial(ctx: PartContext, params: SlotParams): THREE.Material {
  return ctx.materials.get(params.colors[0] ?? ctx.config.skin.color, { kind: 'skin' });
}

/** Rewrite vertex positions in place and recompute (flat) normals. */
export function deform(g: THREE.BufferGeometry, fn: (v: THREE.Vector3) => void): THREE.BufferGeometry {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    fn(v);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

/**
 * Face plate (named "face") in the Head bone, placed just in front of the head
 * surface. Returns [] when the face module supplies no material.
 * `frontZ` = z of the head's front surface around the plate area.
 */
export function facePlate(ctx: PartContext, frontZ: number): THREE.SkinnedMesh[] {
  const faceMat = ctx.materials.face();
  if (!faceMat) return [];
  const { dims, skeleton, boneIndex } = ctx.rig;
  const side = facePlateSize(dims);
  const plane = new THREE.PlaneGeometry(side, side); // atlas cells are square
  plane.translate(0, dims.headHeight * 0.45, frontZ + 0.002);
  return [rigidBind(plane, boneIndex.Head, skeleton, faceMat, 'face')];
}

/** Side length of the (square) face plate. */
export function facePlateSize(dims: { headWidth: number; headHeight: number }): number {
  return Math.min(dims.headWidth, dims.headHeight) * 0.7;
}

/**
 * Face plate of the clay (Blender GLB) heads: a square patch conforming to the head front,
 * larger than the procedural plate so big wide-set eyes fit. Side = 0.86 * min(w, h), centred
 * at 0.44 * headHeight above the Head bone. tools/blender reads it via rig.json (facePlate).
 */
export function clayFacePlate(dims: { headWidth: number; headHeight: number }): { side: number; centerY: number } {
  return { side: Math.min(dims.headWidth, dims.headHeight) * 0.86, centerY: dims.headHeight * 0.44 };
}
