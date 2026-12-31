/**
 * Mixamo-compatible bone names.
 *
 * NOTE: Mixamo files name bones "mixamorig:Hips", but three.js treats ':' as a
 * reserved char in PropertyBinding (track "mixamorig:Hips.quaternion" resolves
 * to node "Hips") and GLTFLoader/FBXLoader sanitise it away. We therefore use
 * the sanitised form "mixamorigHips" — exactly what three.js produces when it
 * loads a real Mixamo rig — so clips/retargeting line up after a GLB round-trip.
 */
import { FINGER_NAMES, FINGER_REST } from './fingers';

export const BONE_PREFIX = 'mixamorig';

/** The 22 body bones (no fingers). */
export const BODY_BONE_NAMES = [
  'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase',
  'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase',
] as const;
export type BodyBoneId = (typeof BODY_BONE_NAMES)[number];

export { FINGER_NAMES, type FingerBoneId } from './fingers';

/** All 52 bones: body bones, then the 30 Mixamo finger bones (Q45a). Parent-before-child. */
export const BONE_NAMES = [...BODY_BONE_NAMES, ...FINGER_NAMES] as const;
export type BoneId = (typeof BONE_NAMES)[number];

/** Parent of each bone (null = root). Order of BONE_NAMES is parent-before-child. */
export const BONE_PARENT: Record<BoneId, BoneId | null> = {
  Hips: null,
  Spine: 'Hips', Spine1: 'Spine', Spine2: 'Spine1', Neck: 'Spine2', Head: 'Neck',
  LeftShoulder: 'Spine2', LeftArm: 'LeftShoulder', LeftForeArm: 'LeftArm', LeftHand: 'LeftForeArm',
  RightShoulder: 'Spine2', RightArm: 'RightShoulder', RightForeArm: 'RightArm', RightHand: 'RightForeArm',
  LeftUpLeg: 'Hips', LeftLeg: 'LeftUpLeg', LeftFoot: 'LeftLeg', LeftToeBase: 'LeftFoot',
  RightUpLeg: 'Hips', RightLeg: 'RightUpLeg', RightFoot: 'RightLeg', RightToeBase: 'RightFoot',
  ...(Object.fromEntries(FINGER_NAMES.map((n) => [n, FINGER_REST[n].parent])) as Record<(typeof FINGER_NAMES)[number], BoneId>),
};

export const isFingerBone = (id: string): boolean => /Hand(Thumb|Index|Middle|Ring|Pinky)\d$/.test(id);

/** Bone id from a three/GLB node name ("mixamorigLeftHandIndex1" or "mixamorig:LeftHandIndex1"); null if unknown. */
export function boneIdFromName(name: string): BoneId | null {
  const id = name.replace(/^mixamorig:?/, '');
  return (BONE_NAMES as readonly string[]).includes(id) ? (id as BoneId) : null;
}

/** Full node name as it appears in three/GLB, e.g. "mixamorigHips". */
export function boneName(id: BoneId): string {
  return BONE_PREFIX + id;
}

export const BONE_INDEX: Record<BoneId, number> = Object.fromEntries(
  BONE_NAMES.map((n, i) => [n, i]),
) as Record<BoneId, number>;
