import * as THREE from 'three';
import {
  GESTURE_IDS, HAND_SIDES, NONE, type CharacterConfig, type GestureId, type HandSide, type HandsConfig,
} from '../config/schema';
import { FINGER_NAMES, boneName, type BodyBoneId, type FingerBoneId } from '../rig/bones';
import { GESTURE_QUATS } from './gestures.data';

/**
 * Finger gestures (Q45c): pose data for the 15 finger bones of one hand, LAYERED over the body animation —
 * clips never key finger bones, and applyHandPose() is called every frame AFTER mixer.update(), so
 * "walk + right-hand peace" walks with the fingers holding peace.
 */
export { GESTURE_QUATS };

export const GESTURE_LABEL: Record<GestureId, string> = {
  open: 'Open palm', relaxed: 'Relaxed', fist: 'Fist', grip: 'Grip', point: 'Pointing',
  thumbs_up: 'Thumbs up', peace: 'Peace', clap: 'Clap',
};

const SIDE_PREFIX: Record<HandSide, string> = { L: 'LeftHand', R: 'RightHand' };

/** Finger bone ids of one hand. */
export function fingerBones(side: HandSide): FingerBoneId[] {
  return FINGER_NAMES.filter((n) => n.startsWith(SIDE_PREFIX[side]));
}

type BoneSource = THREE.Skeleton | THREE.Object3D;

function findBone(src: BoneSource, name: string): THREE.Object3D | undefined {
  if (src instanceof THREE.Skeleton) return src.getBoneByName(name);
  return src.getObjectByName(name);
}

const _q = new THREE.Quaternion();

/**
 * Set the finger bones of `side` to `gesture` (local quaternions; rest rotation is identity). `weight` < 1
 * slerps from the current pose. Works on a Skeleton or any Object3D containing the mixamorig* bones (e.g. a
 * loaded export). Unknown gestures/bones are ignored. Returns the number of bones posed.
 */
export function applyHandPose(target: BoneSource, side: HandSide, gesture: GestureId, weight = 1): number {
  const data = GESTURE_QUATS[gesture];
  if (!data) return 0;
  let n = 0;
  for (const id of fingerBones(side)) {
    const b = findBone(target, boneName(id));
    const q = data[id];
    if (!b || !q) continue;
    _q.set(q[0], q[1], q[2], q[3]);
    if (weight >= 1) b.quaternion.copy(_q);
    else b.quaternion.slerp(_q, Math.max(0, weight));
    n++;
  }
  return n;
}

/** Apply both hands from the config. */
export function applyHands(target: BoneSource, hands: HandsConfig): void {
  for (const side of HAND_SIDES) applyHandPose(target, side, hands[side].gesture);
}

/** One-frame clip `hand_<L|R>_<gesture>` keying only that hand's finger bones (exported with the GLB). */
export function buildHandClip(side: HandSide, gesture: GestureId): THREE.AnimationClip {
  const data = GESTURE_QUATS[gesture];
  const tracks = fingerBones(side).map((id) => new THREE.QuaternionKeyframeTrack(`${boneName(id)}.quaternion`, [0], data[id]));
  return new THREE.AnimationClip(`hand_${side}_${gesture}`, 0, tracks);
}

/** All 16 gesture clips (8 gestures × 2 hands). */
export function buildHandClips(): THREE.AnimationClip[] {
  return HAND_SIDES.flatMap((s) => GESTURE_IDS.map((g) => buildHandClip(s, g)));
}

/** Hand holding the equipped handheld item (`hand_L` / `hand_R` socket), or null. */
export function handheldSide(config: Pick<CharacterConfig, 'handheld'>): HandSide | null {
  const h = config.handheld;
  if (!h || h.preset === NONE) return null;
  return h.socket === 'hand_L' ? 'L' : h.socket === 'hand_R' ? 'R' : null;
}

/** Per hand: true once the user picked a gesture other than `grip` while that hand holds an item. */
export type GripOverride = Record<HandSide, boolean>;

/** Gesture a hand falls back to when its item is removed (if it was still auto-gripping). */
export const RELEASE_GESTURE: GestureId = 'relaxed';

/**
 * AUTO-GRIP (Q45c): when a handheld item lands in a hand (equipped or moved to it), that hand switches to
 * `grip` unless the user overrode it; when the item leaves a hand that is still gripping (not overridden),
 * the hand relaxes. Pure: returns `next` unchanged or a copy with new `hands`.
 */
export function applyAutoGrip(prev: CharacterConfig, next: CharacterConfig, override: GripOverride): CharacterConfig {
  const before = handheldSide(prev);
  const after = handheldSide(next);
  if (before === after) return next;
  let hands = next.hands;
  const set = (side: HandSide, gesture: GestureId) => {
    if (hands[side].gesture === gesture) return;
    hands = { ...hands, [side]: { ...hands[side], gesture } };
  };
  if (after && !override[after]) set(after, 'grip');
  if (before && !override[before] && hands[before].gesture === 'grip') set(before, RELEASE_GESTURE);
  return hands === next.hands ? next : { ...next, hands };
}

type ShowcasePose = Partial<Record<BodyBoneId, [number, number, number]>>;

export interface HandShowcase {
  /** Arm bones (Euler XYZ degrees, rest-relative). */
  pose: ShowcasePose;
  /** Direction from the hand towards the camera. */
  view: [number, number, number];
}

/**
 * Gestures read best held like on the HANDS row of the reference sheet: open/relaxed/fist/peace/clap stand
 * upright (forearm up, fingers up, seen from outside); pointing is held forward with the palm down (seen from
 * the side); thumbs up / grip roll the forearm so the palm faces forward: the thumb (radial axis) points UP and
 * a held handle stands vertical (same poses as tools/blender/v2 render_stage1 sheets).
 */
const FORWARD_GESTURES: readonly GestureId[] = ['point'];
const ROLL_GESTURES: readonly GestureId[] = ['thumbs_up', 'grip'];

const SHOWCASE: Record<'up' | 'forward' | 'roll', Record<HandSide, HandShowcase>> = {
  up: {
    L: { pose: { LeftArm: [0, 0, -10], LeftForeArm: [0, 0, 100] }, view: [1, 0.1, 0.3] },
    R: { pose: { RightArm: [0, 0, 10], RightForeArm: [0, 0, -100] }, view: [-1, 0.1, 0.3] },
  },
  forward: {
    L: { pose: { LeftArm: [0, -70, -25], LeftForeArm: [0, -15, 0] }, view: [1, 0.25, 0.15] },
    R: { pose: { RightArm: [0, 70, 25], RightForeArm: [0, 15, 0] }, view: [-1, 0.25, 0.15] },
  },
  roll: {
    L: { pose: { LeftForeArm: [-90, 0, 0] }, view: [0.2, 0.1, 1] },
    R: { pose: { RightForeArm: [-90, 0, 0] }, view: [-0.2, 0.1, 1] },
  },
};

/** Arm pose + camera direction for a gesture thumbnail of one hand. */
export function handShowcase(side: HandSide, gesture: GestureId): HandShowcase {
  const kind = FORWARD_GESTURES.includes(gesture) ? 'forward' : ROLL_GESTURES.includes(gesture) ? 'roll' : 'up';
  return SHOWCASE[kind][side];
}
