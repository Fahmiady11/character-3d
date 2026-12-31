/** Two-bone IK chains on the Mixamo rig (src/rig): arms Arm→ForeArm→Hand, legs UpLeg→Leg→Foot. */
import * as THREE from 'three';
import type { BodyBoneId } from '../rig/bones';
import type { RigInfo } from '../rig/skeleton';
import type { TwoBoneChain } from './twoBone';

export const LIMBS = ['arm_L', 'arm_R', 'leg_L', 'leg_R'] as const;
export type LimbId = (typeof LIMBS)[number];

export const LIMB_BONES: Record<LimbId, [BodyBoneId, BodyBoneId, BodyBoneId]> = {
  arm_L: ['LeftArm', 'LeftForeArm', 'LeftHand'],
  arm_R: ['RightArm', 'RightForeArm', 'RightHand'],
  leg_L: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'],
  leg_R: ['RightUpLeg', 'RightLeg', 'RightFoot'],
};

/** Bones of a limb as a TwoBoneChain, from a RigInfo or any skeleton-like bone lookup. */
export function limbChain(rig: Pick<RigInfo, 'bones'>, limb: LimbId): TwoBoneChain {
  const [r, m, e] = LIMB_BONES[limb];
  return { root: rig.bones[r], mid: rig.bones[m], end: rig.bones[e] };
}

/** Rest-space bend direction of a limb: knees forward (+Z), elbows back and slightly down. */
export function limbPoleDir(limb: LimbId, out = new THREE.Vector3()): THREE.Vector3 {
  return limb.startsWith('leg') ? out.set(0, 0, 1) : out.set(0, -0.35, -1).normalize();
}
