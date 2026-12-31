import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Low-poly primitive helpers. All return non-indexed geometry with position/normal/uv. */

/** Non-indexed, degenerate (zero-area) triangles removed, flat normals. */
function prep(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const src = g.index ? g.toNonIndexed() : g;
  if (src !== g) g.dispose();
  const pos = src.getAttribute('position');
  const uv = src.getAttribute('uv');
  const keep: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < pos.count; t += 3) {
    a.fromBufferAttribute(pos, t);
    b.fromBufferAttribute(pos, t + 1);
    c.fromBufferAttribute(pos, t + 2);
    if (b.sub(a).cross(c.sub(a)).lengthSq() > 1e-14) keep.push(t);
  }
  const out = new THREE.BufferGeometry();
  const p = new Float32Array(keep.length * 9);
  const u = new Float32Array(keep.length * 6);
  keep.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      p.set([pos.getX(t + k), pos.getY(t + k), pos.getZ(t + k)], (i * 3 + k) * 3);
      if (uv) u.set([uv.getX(t + k), uv.getY(t + k)], (i * 3 + k) * 2);
    }
  });
  out.setAttribute('position', new THREE.BufferAttribute(p, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(u, 2));
  out.computeVertexNormals();
  src.dispose();
  return out;
}

export function sphere(radius: number, w = 8, h = 6): THREE.BufferGeometry {
  return prep(new THREE.SphereGeometry(radius, w, h));
}

export function box(x: number, y: number, z: number): THREE.BufferGeometry {
  return prep(new THREE.BoxGeometry(x, y, z));
}

export function cylinder(rTop: number, rBottom: number, height: number, radial = 7): THREE.BufferGeometry {
  return prep(new THREE.CylinderGeometry(rTop, rBottom, height, radial, 1));
}

/** Capsule along +Y, centred at origin; total length includes caps. */
export function capsule(radius: number, length: number, radial = 6, cap = 2): THREE.BufferGeometry {
  return prep(new THREE.CapsuleGeometry(radius, Math.max(0.0001, length - 2 * radius), cap, radial, 1));
}

/** Geometry spanning from origin along a direction (for limbs). */
export function limb(radius: number, length: number, dir: THREE.Vector3, radial = 6): THREE.BufferGeometry {
  const g = capsule(radius, length, radial);
  g.translate(0, length / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()));
  return g;
}

export function merge(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepared = geoms.map((g) => (g.index ? prep(g) : g));
  const merged = mergeGeometries(prepared, false);
  if (!merged) throw new Error('merge: incompatible geometries');
  prepared.forEach((g) => g.dispose());
  return merged;
}

export function triangleCount(g: THREE.BufferGeometry): number {
  return g.index ? g.index.count / 3 : g.getAttribute('position').count / 3;
}

export const SIDES = [
  { side: 'Left', sign: 1 },
  { side: 'Right', sign: -1 },
] as const;
export type Side = (typeof SIDES)[number]['side'];
