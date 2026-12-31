import * as THREE from 'three';
import { boneName, type BoneId } from '../rig/bones';
import type { RigInfo } from '../rig/skeleton';

/** Euler keys in radians [x, y, z] → quaternion track on a bone (rest rotation is identity). */
export function rotTrack(bone: BoneId, times: number[], eulers: [number, number, number][]): THREE.QuaternionKeyframeTrack {
  const values: number[] = [];
  const q = new THREE.Quaternion();
  for (const e of eulers) {
    q.setFromEuler(new THREE.Euler(e[0], e[1], e[2]));
    values.push(q.x, q.y, q.z, q.w);
  }
  return new THREE.QuaternionKeyframeTrack(`${boneName(bone)}.quaternion`, times, values);
}

/** Position track as offsets from the bone's rest position. */
export function posTrack(rig: RigInfo, bone: BoneId, times: number[], offsets: [number, number, number][]): THREE.VectorKeyframeTrack {
  const rest = rig.bones[bone].position;
  const values = offsets.flatMap((o) => [rest.x + o[0], rest.y + o[1], rest.z + o[2]]);
  return new THREE.VectorKeyframeTrack(`${boneName(bone)}.position`, times, values);
}

export const deg = THREE.MathUtils.degToRad;
