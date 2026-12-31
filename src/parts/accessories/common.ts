import * as THREE from 'three';
import type { AccessorySelection, SocketId } from '../../config/schema';
import { merge } from '../geometry';
import { socketBind } from '../rigidBind';
import type { PartContext, SlotParams } from '../types';

/** Shared helpers for accessory presets. Geometry is authored in SOCKET space. */

export type V3 = [number, number, number];

/** Run any (indexed) three.js geometry through geometry.ts's flat/non-indexed pipeline. */
export function prep(g: THREE.BufferGeometry): THREE.BufferGeometry {
  return merge([g]);
}

export function cyl(
  rTop: number, rBottom: number, h: number, radial = 8,
  open = false, thetaStart = 0, thetaLength = Math.PI * 2,
): THREE.BufferGeometry {
  return prep(new THREE.CylinderGeometry(rTop, rBottom, h, radial, 1, open, thetaStart, thetaLength));
}

/** Partial unit sphere (phi around Y from -X through +Z, theta from the +Y pole). */
export function shell(
  w: number, h: number, phiStart: number, phiLength: number, thetaLength: number,
): THREE.BufferGeometry {
  return prep(new THREE.SphereGeometry(1, w, h, phiStart, phiLength, 0, thetaLength));
}

export function ball(r: number, w = 6, h = 4): THREE.BufferGeometry {
  return prep(new THREE.SphereGeometry(r, w, h));
}

export function slab(x: number, y: number, z: number): THREE.BufferGeometry {
  return prep(new THREE.BoxGeometry(x, y, z));
}

/** Apply scale → euler rotation → translation (in that order). */
export function at(g: THREE.BufferGeometry, pos: V3 = [0, 0, 0], rot: V3 = [0, 0, 0], scale: V3 = [1, 1, 1]): THREE.BufferGeometry {
  g.applyMatrix4(new THREE.Matrix4().compose(
    new THREE.Vector3(...pos),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
    new THREE.Vector3(...scale),
  ));
  return g;
}

/** Rotate +Y onto `dir`, then translate to `pos` (for spikes, tails, feathers…). */
export function aim(g: THREE.BufferGeometry, pos: V3, dir: V3): THREE.BufferGeometry {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir).normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...pos), q, new THREE.Vector3(1, 1, 1)));
  return g;
}

/** Square bar of thickness t from a to b. */
export function bar(a: V3, b: V3, t: number): THREE.BufferGeometry {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const len = A.distanceTo(B);
  const g = slab(t, t, len);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), B.clone().sub(A).normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(A.add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
  return g;
}

export function mergeAll(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  return merge(parts);
}

/** Head radii (half extents) and sizing, derived from rig dims so accessories follow head size. */
export function headFrame(ctx: PartContext) {
  const d = ctx.rig.dims;
  return { rx: d.headWidth / 2, ry: d.headHeight / 2, rz: d.headDepth / 2, u: d.scale, dims: d };
}

/** Colour n of the selection, falling back to `fallback` (may itself be another colour). */
export function color(params: SlotParams, i: number, fallback: string): string {
  return params.colors[i] ?? fallback;
}

export function material(ctx: PartContext, c: string, side?: THREE.Side): THREE.Material {
  return ctx.materials.get(c, { kind: 'cloth', side });
}

/** Binds geometry (socket space) to the selection's socket. */
export function bindTo(
  ctx: PartContext, params: SlotParams, defaultSocket: SocketId,
  geom: THREE.BufferGeometry, mat: THREE.Material, name: string,
): THREE.SkinnedMesh {
  const acc = params as Partial<AccessorySelection>;
  const socketId = acc.socket ?? defaultSocket;
  const placement = {
    offset: acc.offset ?? [0, 0, 0] as V3,
    rotation: acc.rotation ?? [0, 0, 0] as V3,
    scale: acc.scale ?? 1,
  };
  return socketBind(geom, ctx.rig.sockets[socketId], placement, ctx.rig.skeleton, mat, name);
}
