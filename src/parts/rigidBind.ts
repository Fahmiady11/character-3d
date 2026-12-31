import * as THREE from 'three';
import type { AccessorySelection } from '../config/schema';
import type { Socket } from '../rig/skeleton';

/**
 * Rigidly bind `geometry` to one bone: 100% weight on `boneIndex`.
 *
 * Convention: `geometry` is authored in the BONE'S LOCAL SPACE at rest pose
 * (origin = joint, axes = character axes since rest rotations are identity).
 * It is transformed into character bind space here, so authors never need
 * world coordinates. The geometry is consumed (mutated); pass a fresh one.
 */
export function rigidBind(
  geometry: THREE.BufferGeometry,
  boneIndex: number,
  skeleton: THREE.Skeleton,
  material: THREE.Material,
  name?: string,
): THREE.SkinnedMesh {
  const bone = skeleton.bones[boneIndex];
  const inverse = skeleton.boneInverses[boneIndex];
  if (!bone || !inverse) throw new Error(`rigidBind: invalid bone index ${boneIndex}`);
  geometry.applyMatrix4(inverse.clone().invert());

  const count = geometry.getAttribute('position').count;
  const skinIndex = new Uint16Array(count * 4);
  const skinWeight = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    skinIndex[i * 4] = boneIndex;
    skinWeight[i * 4] = 1;
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));

  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = name ?? `${bone.name}_part`;
  mesh.castShadow = true;
  mesh.frustumCulled = false; // bounds don't follow bones
  mesh.bind(skeleton, new THREE.Matrix4());
  return mesh;
}

/** Accessory placement matrix (offset/rotation/scale from the config). */
export function accessoryMatrix(sel: Pick<AccessorySelection, 'offset' | 'rotation' | 'scale'>): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...sel.offset),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...sel.rotation)),
    new THREE.Vector3(sel.scale, sel.scale, sel.scale),
  );
}

/**
 * Bind geometry authored in SOCKET space (origin = socket point) to the
 * socket's bone, applying the accessory's offset/rotation/scale first.
 */
export function socketBind(
  geometry: THREE.BufferGeometry,
  socket: Socket,
  placement: Pick<AccessorySelection, 'offset' | 'rotation' | 'scale'>,
  skeleton: THREE.Skeleton,
  material: THREE.Material,
  name?: string,
): THREE.SkinnedMesh {
  geometry.applyMatrix4(accessoryMatrix(placement));
  geometry.applyMatrix4(socket.matrix);
  return rigidBind(geometry, socket.boneIndex, skeleton, material, name ?? `socket_${socket.id}`);
}
