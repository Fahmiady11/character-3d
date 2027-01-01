import * as THREE from 'three';
import type { Proportions, SocketId } from '../config/schema';
import { BONE_INDEX, BONE_NAMES, BONE_PARENT, boneName, type BoneId } from './bones';
import { FINGER_NAMES, FINGER_REST } from './fingers';
import type { HairBones } from './hairBones';

/**
 * Character space: +Y up, character faces +Z, character's left = +X.
 * Rest pose = T-pose. All bones have identity rest rotation (only translation),
 * so bone-local axes equal character axes at rest — part authors and anim
 * presets can rely on this.
 */

/** Derived body dimensions in metres (already scaled by proportions). */
export interface RigDims {
  /** Overall uniform scale from proportions.height. */
  scale: number;
  headHeight: number; headWidth: number; headDepth: number;
  neckLength: number;
  torsoHeight: number; torsoWidth: number; torsoDepth: number;
  hipWidth: number;
  shoulderWidth: number;
  upperArm: number; foreArm: number; handSize: number;
  limbRadius: number;
  upperLeg: number; lowerLeg: number;
  ankleHeight: number; footLength: number; footWidth: number;
  /** Top of head above floor. */
  totalHeight: number;
}

export interface Socket {
  id: SocketId;
  bone: BoneId;
  boneIndex: number;
  /** Socket transform relative to its bone (bone-local space). */
  matrix: THREE.Matrix4;
}

export interface RigInfo {
  skeleton: THREE.Skeleton;
  /** Root bone (Hips); add to the character root Group. */
  root: THREE.Bone;
  bones: Record<BoneId, THREE.Bone>;
  boneIndex: Record<BoneId, number>;
  sockets: Record<SocketId, Socket>;
  proportions: Proportions;
  dims: RigDims;
  /** Hair bones appended by the build (SPEC Q74, src/rig/hairBones.ts); absent = none. */
  hair?: HairBones;
}

export function computeDims(p: Proportions): RigDims {
  const s = p.height;
  const hs = p.headSize;
  const bw = p.bodyWidth;
  const al = p.armLength;
  const ll = p.legLength;
  // Clay-toy template (SPEC "Style upgrade" Q27): head ≈ 32% of height, small shoulders,
  // short legs, slightly large hands. Blender parts are modelled at these defaults
  // (tools/blender/rig.json is dumped from here — run `npm run assets` after changing).
  const headHeight = 0.32 * hs * s;
  const ankleHeight = 0.05 * s;
  const upperLeg = 0.135 * ll * s;
  const lowerLeg = 0.125 * ll * s;
  const torsoHeight = 0.30 * s;
  const neckLength = 0.02 * s;
  return {
    scale: s,
    headHeight,
    headWidth: 0.35 * hs * s,
    headDepth: 0.32 * hs * s,
    neckLength,
    torsoHeight,
    torsoWidth: 0.25 * bw * s,
    torsoDepth: 0.17 * bw * s,
    hipWidth: 0.068 * bw * s,
    shoulderWidth: 0.05 * bw * s,
    upperArm: 0.1 * al * s,
    foreArm: 0.085 * al * s,
    handSize: 0.075 * s,
    limbRadius: 0.044 * s,
    upperLeg,
    lowerLeg,
    ankleHeight,
    footLength: 0.12 * s,
    footWidth: 0.07 * s,
    totalHeight: ankleHeight + upperLeg + lowerLeg + torsoHeight + neckLength + headHeight,
  };
}

/** Rest-pose local offset of each bone from its parent. */
function restOffsets(d: RigDims): Record<BoneId, THREE.Vector3> {
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const hipsY = d.ankleHeight + d.lowerLeg + d.upperLeg;
  const seg = d.torsoHeight / 4;
  const sideL = (x: number, y: number, z: number) => V(x, y, z);
  const sideR = (x: number, y: number, z: number) => V(-x, y, z);
  const sh = d.torsoWidth / 2 - d.shoulderWidth * 0.5;
  return {
    Hips: V(0, hipsY, 0),
    Spine: V(0, seg, 0),
    Spine1: V(0, seg, 0),
    Spine2: V(0, seg, 0),
    Neck: V(0, seg, 0),
    Head: V(0, d.neckLength, 0),
    LeftShoulder: sideL(d.shoulderWidth * 0.5, seg * 0.6, 0),
    // Arm joint sits just inside the torso edge, a little below the shoulder line: the clay
    // sleeve/upper-arm start is a dome centred on this joint, so the shoulder silhouette does
    // not change when the arm swings (no hump).
    LeftArm: sideL(sh - d.limbRadius * 0.5, -seg * 0.3, 0),
    LeftForeArm: sideL(d.upperArm, 0, 0),
    LeftHand: sideL(d.foreArm, 0, 0),
    RightShoulder: sideR(d.shoulderWidth * 0.5, seg * 0.6, 0),
    RightArm: sideR(sh - d.limbRadius * 0.5, -seg * 0.3, 0),
    RightForeArm: sideR(d.upperArm, 0, 0),
    RightHand: sideR(d.foreArm, 0, 0),
    LeftUpLeg: sideL(d.hipWidth, 0, 0),
    LeftLeg: V(0, -d.upperLeg, 0),
    LeftFoot: V(0, -d.lowerLeg, 0),
    LeftToeBase: V(0, -d.ankleHeight * 0.6, d.footLength * 0.55),
    RightUpLeg: sideR(d.hipWidth, 0, 0),
    RightLeg: V(0, -d.upperLeg, 0),
    RightFoot: V(0, -d.lowerLeg, 0),
    RightToeBase: V(0, -d.ankleHeight * 0.6, d.footLength * 0.55),
    // Finger joints (default-rig data from the v2 hand) scale with the hand.
    ...(Object.fromEntries(FINGER_NAMES.map((n) => {
      const k = d.handSize / 0.075;
      const [x, y, z] = FINGER_REST[n].offset;
      return [n, V(x * k, y * k, z * k)];
    })) as Record<(typeof FINGER_NAMES)[number], THREE.Vector3>),
  };
}

function socketMatrices(d: RigDims): Record<SocketId, { bone: BoneId; pos: THREE.Vector3; rot?: THREE.Euler }> {
  return {
    'head-top': { bone: 'Head', pos: new THREE.Vector3(0, d.headHeight, 0) },
    face: { bone: 'Head', pos: new THREE.Vector3(0, d.headHeight * 0.45, d.headDepth / 2) },
    back: { bone: 'Spine2', pos: new THREE.Vector3(0, 0, -d.torsoDepth / 2) },
    hand_L: { bone: 'LeftHand', pos: new THREE.Vector3(d.handSize * 0.5, 0, 0) },
    hand_R: { bone: 'RightHand', pos: new THREE.Vector3(-d.handSize * 0.5, 0, 0) },
  };
}

/** Build the fixed humanoid skeleton for the given proportions (rest = T-pose). */
export function buildSkeleton(proportions: Proportions): RigInfo {
  const dims = computeDims(proportions);
  const offsets = restOffsets(dims);
  const bones = {} as Record<BoneId, THREE.Bone>;
  for (const id of BONE_NAMES) {
    const b = new THREE.Bone();
    b.name = boneName(id);
    b.position.copy(offsets[id]);
    bones[id] = b;
    const parent = BONE_PARENT[id];
    if (parent) bones[parent].add(b);
  }
  const root = bones.Hips;
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(BONE_NAMES.map((id) => bones[id]));

  const sockets = {} as Record<SocketId, Socket>;
  for (const [id, s] of Object.entries(socketMatrices(dims)) as [SocketId, ReturnType<typeof socketMatrices>[SocketId]][]) {
    const m = new THREE.Matrix4().compose(
      s.pos,
      new THREE.Quaternion().setFromEuler(s.rot ?? new THREE.Euler()),
      new THREE.Vector3(1, 1, 1),
    );
    sockets[id] = { id, bone: s.bone, boneIndex: BONE_INDEX[s.bone], matrix: m };
  }

  return { skeleton, root, bones, boneIndex: { ...BONE_INDEX }, sockets, proportions: { ...proportions }, dims };
}
