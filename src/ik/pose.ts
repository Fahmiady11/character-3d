/**
 * Per-frame body posing pipeline shared by the viewport, the thumbnails and the export (SPEC Q68):
 *   rest → FK (pose preset or clip sample) → foot planting → custom IK effectors (pose mode) → prop grips.
 * Finger gestures (src/hands) are layered on top by the caller.
 */
import * as THREE from 'three';
import type { CharacterConfig, PoseId } from '../config/schema';
import { EFFECTOR_IDS, type EffectorId, type PoseIk } from '../config/schema';
import { applyPose, poseFitOf, type PoseFit } from '../pose';
import { BODY_BONE_NAMES, boneName } from '../rig/bones';
import { buildSkeleton, type RigInfo } from '../rig/skeleton';
import { limbChain, limbPoleDir, type LimbId } from './chains';
import { isAirborne, plantFeet, sampleClip, type GroundInfo } from './ground';
import { applyGripIK, type GripTarget } from './grip';
import { chainPole, solveTwoBoneIK } from './twoBone';

export const EFFECTOR_LIMB: Record<EffectorId, LimbId> = { hand_L: 'arm_L', hand_R: 'arm_R', foot_L: 'leg_L', foot_R: 'leg_R' };

export interface FrameInput {
  mode: 'pose' | 'animate';
  pose: PoseId;
  fit?: PoseFit;
  clip?: THREE.AnimationClip | null;
  time?: number;
  /** Sole info (groundInfo of the build); null = no foot planting. */
  ground?: GroundInfo | null;
  /** Custom pose effector offsets (config.pose.ik), applied in pose mode. */
  ik?: PoseIk;
  grips?: readonly GripTarget[];
}

type Rig = Pick<RigInfo, 'bones' | 'skeleton' | 'sockets' | 'dims'>;

/** World position of each effector's joint (wrist / ankle). */
export function effectorPositions(rig: Pick<RigInfo, 'bones'>): Record<EffectorId, THREE.Vector3> {
  const out = {} as Record<EffectorId, THREE.Vector3>;
  rig.bones.Hips.updateWorldMatrix(true, true);
  for (const id of EFFECTOR_IDS) out[id] = limbChain(rig, EFFECTOR_LIMB[id]).end.getWorldPosition(new THREE.Vector3());
  return out;
}

/** Drive the effectors with custom offsets to base + offset (two-bone IK, end bone keeps its world rotation). */
export function applyEffectorIk(rig: Pick<RigInfo, 'bones'>, base: Record<EffectorId, THREE.Vector3>, ik: PoseIk): void {
  const hipsQ = rig.bones.Hips.getWorldQuaternion(new THREE.Quaternion());
  for (const id of EFFECTOR_IDS) {
    const off = ik[id];
    if (!off) continue;
    const limb = EFFECTOR_LIMB[id];
    const chain = limbChain(rig, limb);
    const target = base[id].clone().add(new THREE.Vector3(...off));
    solveTwoBoneIK(chain, target, chainPole(chain, limbPoleDir(limb).applyQuaternion(hipsQ)));
  }
}

/** Pose `rig` for one frame. Returns the effector positions BEFORE the custom IK (the drag-handle bases). */
export function poseFrame(rig: Rig, input: FrameInput): Record<EffectorId, THREE.Vector3> {
  rig.skeleton.pose();
  const clip = input.mode === 'animate' ? input.clip : null;
  if (input.mode === 'pose') applyPose(rig.skeleton, input.pose, { dims: rig.dims, fit: input.fit });
  else if (clip) sampleClip(clip, input.time ?? 0, (n) => rig.skeleton.getBoneByName(n));
  rig.bones.Hips.updateMatrixWorld(true);
  if (input.ground) plantFeet(rig, input.ground, { airborne: clip ? isAirborne(clip.name, input.time ?? 0) : false });
  const base = effectorPositions(rig);
  if (input.mode === 'pose' && input.ik && Object.keys(input.ik).length) applyEffectorIk(rig, base, input.ik);
  if (input.grips?.length) applyGripIK(rig, input.grips);
  return base;
}

/** True when the config has custom pose effector offsets. */
export function hasCustomPose(config: Pick<CharacterConfig, 'pose'>): boolean {
  return !!config.pose.ik && Object.values(config.pose.ik).some((v) => !!v);
}

/**
 * One-frame clip `pose_custom` (Q68b): the pose preset + foot planting + the dragged effectors (+ grips), baked
 * as every body bone's rotation and the Hips position. Fitted to the config's body morphs.
 */
export function buildCustomPoseClip(config: CharacterConfig, ground?: GroundInfo | null, grips?: readonly GripTarget[]): THREE.AnimationClip {
  const rig = buildSkeleton(config.proportions);
  poseFrame(rig, { mode: 'pose', pose: config.pose.preset, fit: poseFitOf(config.body), ground, ik: config.pose.ik, grips });
  const tracks: THREE.KeyframeTrack[] = BODY_BONE_NAMES.map((b) =>
    new THREE.QuaternionKeyframeTrack(`${boneName(b)}.quaternion`, [0], rig.bones[b].quaternion.toArray()));
  tracks.push(new THREE.VectorKeyframeTrack(`${boneName('Hips')}.position`, [0], rig.bones.Hips.position.toArray()));
  return new THREE.AnimationClip('pose_custom', 0, tracks);
}
