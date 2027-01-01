import * as THREE from 'three';
import {
  BODY_FRAMES, BODY_TYPES, POSE_IDS, effectiveMorphWeights, type BodySelection, type PoseId, type Proportions,
} from '../config/schema';
import { boneName, type BodyBoneId } from '../rig/bones';
import { computeDims, type RigDims } from '../rig/skeleton';

/**
 * Static pose presets (Q46): single-frame body poses as Euler XYZ (degrees) per body bone, relative to the
 * T-pose rest (identity rotations), plus an optional Hips translation. Unlisted bones stay at rest. Finger
 * bones are never keyed (gestures layer on top, src/hands).
 *
 * Authored numerically against the skinned v2 body (body + tee + trousers, all body types / frames): arm
 * angles were fitted by a solver to contact / clearance targets measured on the skinned vertices, and the
 * fit is locked by src/pose/poseMesh.test.ts (no hand/forearm in the trunk, head or thighs; sit hands on
 * the thighs; arms_crossed forearms stacked with each hand past the midline).
 * Left/right differ by a few degrees where the meshes are not exactly symmetric.
 * Euler order is three's 'XYZ' (matrix Rx·Ry·Rz: Z applied first, about the parent axes). For the left arm
 * (rest along +X): Z<0 lowers, Y<0 swings forward; the right arm mirrors (y, z negated).
 */
export type Euler3 = [number, number, number];
type Bones = Partial<Record<BodyBoneId, Euler3>>;

/** Body morphs a pose can correct for (Q47 body types + the Q58 female frame). */
export const POSE_FIT_KEYS = [...BODY_TYPES.slice(1), ...BODY_FRAMES.slice(1)] as const;
export type PoseFitKey = (typeof POSE_FIT_KEYS)[number];
/** Morph weights (0..1) a pose is fitted to; see poseFitOf(). */
export type PoseFit = Partial<Record<PoseFitKey, number>>;

export interface PosePreset {
  id: PoseId;
  label: string;
  bones: Bones;
  /**
   * Hips offset from rest in metres at the DEFAULT rig; scaled by the rig's hip height (legs) and height,
   * so sitting keeps the feet on the floor for any proportions.
   */
  hips?: Euler3;
  /**
   * Per-morph corrective deltas (degrees, added per Euler component × morph weight): a chubby belly or
   * thighs need the arms further out, a slender body lets them come in. Bones absent from `bones` start at 0.
   */
  fit?: Partial<Record<PoseFitKey, Bones>>;
}

export const POSE_PRESETS: Record<PoseId, PosePreset> = {
  stand: {
    // Q62: arms hang relaxed close to the body — just clear of the tee's bell hem (no A-pose).
    id: 'stand', label: 'Stand',
    bones: {
      LeftArm: [5, 10, -56], LeftForeArm: [7, 9, -1], RightArm: [4, -7, 56], RightForeArm: [4, -6, 0],
      Spine1: [2, 0, 0], Head: [-2, 0, 0],
    },
    fit: {
      slender: { LeftArm: [2, -12, 8], LeftForeArm: [0, -16, -8], RightArm: [-5, 9, 0], RightForeArm: [8, 8, 0] },
      muscular: { LeftArm: [13, 1, 8], LeftForeArm: [8, -3, 19], RightArm: [-17, 8, -14], RightForeArm: [14, -14, -10] },
      chubby: { LeftArm: [-7, 3, 8], LeftForeArm: [9, -8, 0], RightArm: [-3, 3, -6], RightForeArm: [-11, 2, 1] },
      toddler: { LeftArm: [-2, -1, 8], LeftForeArm: [-2, -16, -4], RightArm: [17, -12, -2], RightForeArm: [0, 17, -8] },
      female: { LeftArm: [-7, 6, 0], LeftForeArm: [-6, -8, 0], RightArm: [1, 0, 0], RightForeArm: [-3, 0, -1] },
    },
  },
  wave: {
    // Sheet "Raised / Waving Arm": upper arm out to the side, forearm up beside (not into) the head.
    id: 'wave', label: 'Wave',
    bones: {
      LeftArm: [21, 14, -52], LeftForeArm: [-5, -8, -4], RightArm: [9, 8, -18], RightForeArm: [0, 6, -66],
      RightHand: [0, 0, 6], Spine1: [0, 0, -2], Head: [0, -4, -5],
    },
    fit: {
      slender: { LeftArm: [-8, -1, 0], LeftForeArm: [16, -20, 8] },
      muscular: { LeftArm: [8, -8, 8], LeftForeArm: [-8, 0, 0] },
      chubby: { LeftArm: [8, 0, 8], LeftForeArm: [2, 0, 0] },
      toddler: { LeftArm: [8, 8, 0], LeftForeArm: [0, -1, 0] },
      female: { LeftArm: [-8, 21, 0], LeftForeArm: [-7, -6, 0] },
    },
  },
  arms_crossed: {
    // Sheet "Crossed / Folded Arm Pose". Chibi forearm + hand cannot reach the opposite biceps, so the
    // shoulders roll forward and the forearms stack across the chest — left on top, right underneath —
    // each hand ending past the midline at the opposite elbow (hands apart: never reads as a clasp).
    id: 'arms_crossed', label: 'Arms crossed',
    bones: {
      LeftShoulder: [-21, -16, -1], LeftArm: [-64, -66, -69], LeftForeArm: [-47, -20, -54],
      LeftHand: [-1, -12, -2], RightShoulder: [-20, 20, -21], RightArm: [-40, 38, 78],
      RightForeArm: [-48, 48, 69], RightHand: [-15, 10, -5], Spine1: [-2, 0, 0], Head: [-3, 0, 0],
    },
    fit: {
      slender: { LeftForeArm: [0, 8, 0], LeftHand: [0, 5, -2], RightHand: [-8, -4, -1] },
      muscular: { LeftForeArm: [-2, -16, 23], LeftHand: [0, 10, 0], RightShoulder: [-6, 4, -10], RightForeArm: [4, -5, 1], RightHand: [-8, 0, -3], LeftShoulder: [-6, -4, -4], LeftArm: [0, 5, 1], RightArm: [1, -4, -1] },
      chubby: { LeftShoulder: [-7, 0, 0], LeftArm: [0, 1, 0], LeftForeArm: [1, -8, 0], LeftHand: [12, 12, 0], RightShoulder: [-8, 1, 0], RightArm: [8, 0, 0], RightForeArm: [0, -4, -8], RightHand: [4, -8, 4] },
      toddler: { LeftShoulder: [-7, 0, -2], LeftArm: [0, 2, 0], LeftForeArm: [2, 1, 0], LeftHand: [5, 8, 0], RightShoulder: [0, 2, -12], RightForeArm: [0, -9, 0], RightHand: [-8, 0, -7] },
      female: { LeftShoulder: [-7, 8, -6], LeftArm: [0, -1, 0], LeftForeArm: [0, -8, 2], LeftHand: [6, 13, 5], RightShoulder: [-7, 8, 0], RightForeArm: [1, -8, 0], RightHand: [12, -8, 0] },
    },
  },
  hands_on_hips: {
    // Hands on the waist sides, elbows flared out and slightly back.
    id: 'hands_on_hips', label: 'Hands on hips',
    bones: {
      LeftArm: [11, 29, -33], LeftForeArm: [-7, 1, -69], LeftHand: [-24, -28, 2], RightArm: [12, -30, 33],
      RightForeArm: [-6, 4, 69], RightHand: [-16, 28, -2], Spine1: [-3, 0, 0], Head: [-4, 0, 0],
    },
    fit: {
      slender: { LeftArm: [-2, -9, 0], LeftForeArm: [1, 10, 0], LeftHand: [-12, 0, 0], RightArm: [0, 10, -1], RightForeArm: [0, 4, 0], RightHand: [-8, 0, 0] },
      muscular: { LeftArm: [14, -1, 1], LeftForeArm: [2, 10, 0], LeftHand: [8, -2, -1], RightArm: [14, 12, 0], RightForeArm: [-8, -6, 0], RightHand: [0, -1, 0], LeftShoulder: [0, 3, 0] },
      chubby: { LeftArm: [7, 3, 8], LeftForeArm: [0, 0, -8], LeftHand: [-14, 0, 0], RightArm: [11, -3, -8], RightForeArm: [-1, 7, 8], RightHand: [-15, 0, 0], RightShoulder: [0, -2, 0], LeftShoulder: [-1, 0, 0] },
      toddler: { LeftArm: [8, 1, -1], LeftForeArm: [-8, -2, 0], LeftHand: [-4, 0, 0], RightArm: [7, -6, 0], RightForeArm: [-2, 2, 0], RightHand: [-2, 2, 0], LeftShoulder: [-1, 0, 0] },
      female: { LeftArm: [-1, -9, 0], LeftHand: [-16, 0, 0], RightArm: [2, 7, 0], RightForeArm: [0, 1, 0], RightHand: [-16, -1, -2], LeftForeArm: [-1, 0, 0], RightShoulder: [0, -2, 0] },
    },
  },
  sit: {
    // Sheet "Sitting / Jointed Legs": thighs forward, shins down, hands resting palm-down on the thighs.
    id: 'sit', label: 'Sit',
    hips: [0, -0.135, -0.02],
    bones: {
      Spine1: [-2, 0, 0], Head: [2, 0, 0], LeftUpLeg: [-90, -4, 0], RightUpLeg: [-90, 4, 0],
      LeftLeg: [90, 0, 0], RightLeg: [90, 0, 0], LeftFoot: [-10, 0, 0], RightFoot: [-10, 0, 0],
      LeftArm: [-10, 8, -58], LeftForeArm: [53, -21, 6], LeftHand: [61, -33, 63], RightArm: [-14, -5, 60],
      RightForeArm: [53, 11, -4], RightHand: [56, 31, -63], LeftShoulder: [0, 1, 0], RightShoulder: [0, 3, 1],
    },
    fit: {
      slender: { LeftArm: [8, -7, 0], LeftForeArm: [0, -11, 0], LeftHand: [-8, -4, 0], RightArm: [0, 12, 0], RightForeArm: [-3, -6, -1], RightHand: [1, 9, 0], RightShoulder: [1, 3, 0], LeftShoulder: [-6, -8, 0] },
      muscular: { LeftArm: [-4, -3, 2], LeftForeArm: [-13, 19, -5], LeftHand: [11, -5, -11], RightArm: [-1, 3, -9], RightForeArm: [11, -7, -2], RightHand: [5, 8, 4], LeftShoulder: [-3, -4, 0], RightShoulder: [0, 6, 0] },
      chubby: { LeftArm: [7, 2, 6], LeftForeArm: [-5, 7, -2], LeftHand: [20, 10, 4], RightArm: [6, 16, 0], RightForeArm: [-4, -22, 0], RightHand: [-6, 3, -6], LeftShoulder: [-6, -11, 0], RightShoulder: [0, 9, 0] },
      toddler: { LeftArm: [-10, -13, 0], LeftForeArm: [0, 6, 0], LeftHand: [7, 1, -2], RightArm: [5, -2, 0], RightForeArm: [-7, -7, 0], RightHand: [3, -5, 0], RightShoulder: [1, 1, 0] },
      female: { LeftArm: [0, -8, 0], LeftForeArm: [0, -9, 0], LeftHand: [-5, 16, -2], RightArm: [0, 4, -1], RightForeArm: [2, 0, -7], RightHand: [5, 7, 0], LeftShoulder: [0, 3, 0], RightShoulder: [1, -3, 0] },
    },
  },
  walk_step: {
    // Sheet "Bent / Walking Leg": left leg forward, right leg trailing with a bent knee, arms opposite.
    id: 'walk_step', label: 'Walk step',
    hips: [0, -0.022, 0],
    bones: {
      Hips: [3, 6, 0], Spine1: [4, -8, 0], Head: [-2, 3, 0], LeftUpLeg: [-28, 0, 0], LeftLeg: [10, 0, 0],
      LeftFoot: [8, 0, 0], RightUpLeg: [26, 0, 0], RightLeg: [30, 0, 0], RightFoot: [-6, 0, 0],
      LeftArm: [35, 6, -47], LeftForeArm: [0, -14, 0], RightArm: [-33, 0, 55], RightForeArm: [6, 36, -6],
    },
    fit: {
      slender: { LeftArm: [4, 0, 0], RightArm: [1, 0, 0] },
      muscular: { LeftArm: [7, 0, 6], RightArm: [0, 0, -16] },
      chubby: { LeftArm: [4, 0, 0], RightArm: [-14, 4, -9], RightForeArm: [0, -9, -2] },
      toddler: { LeftArm: [4, 0, 0], RightArm: [0, 0, -2], RightForeArm: [1, 0, 0] },
      female: { LeftArm: [4, 0, 0], RightArm: [1, 0, 0] },
    },
  },
};

const _e = new THREE.Euler();
const deg = THREE.MathUtils.degToRad;
const DEFAULT_DIMS = computeDims({ height: 1, bodyWidth: 1, armLength: 1, legLength: 1, headSize: 1 });

/** Pose-fit weights of a body selection (body-type + frame morph weights, as the mesh uses them). */
export function poseFitOf(body: Pick<BodySelection, 'type' | 'frame'>): PoseFit {
  return { ...effectiveMorphWeights(body.type, BODY_TYPES), ...effectiveMorphWeights(body.frame, BODY_FRAMES) } as PoseFit;
}

/** Bones keyed by pose `id` (base bones + bones that only appear in its fit deltas). */
export function poseBones(id: PoseId): BodyBoneId[] {
  const p = POSE_PRESETS[id];
  const set = new Set(Object.keys(p.bones) as BodyBoneId[]);
  for (const d of Object.values(p.fit ?? {})) for (const b of Object.keys(d ?? {})) set.add(b as BodyBoneId);
  return [...set];
}

/** Euler (degrees) of `bone` in pose `id`, with the fit deltas applied; null when unkeyed. */
export function poseEuler(id: PoseId, bone: BodyBoneId, fit: PoseFit = {}): Euler3 | null {
  const p = POSE_PRESETS[id];
  if (!p) return null;
  const base = p.bones[bone];
  let out: Euler3 | null = base ? [...base] : null;
  for (const [k, w] of Object.entries(fit) as [PoseFitKey, number][]) {
    const d = p.fit?.[k]?.[bone];
    if (!d || !w) continue;
    out ??= [0, 0, 0];
    for (let i = 0; i < 3; i++) out[i]! += d[i]! * w;
  }
  return out;
}

/** Local quaternion of `bone` in pose `id` (identity when unkeyed). */
export function poseQuaternion(id: PoseId, bone: BodyBoneId, out = new THREE.Quaternion(), fit: PoseFit = {}): THREE.Quaternion {
  const e = poseEuler(id, bone, fit);
  return e ? out.setFromEuler(_e.set(deg(e[0]), deg(e[1]), deg(e[2]))) : out.identity();
}

const hipHeight = (d: RigDims) => d.upperLeg + d.lowerLeg + d.ankleHeight;

/** Hips offset (metres) of pose `id` for rig `dims` (zero vector when the pose has none). */
export function poseHipsOffset(id: PoseId, dims: RigDims = DEFAULT_DIMS, out = new THREE.Vector3()): THREE.Vector3 {
  const h = POSE_PRESETS[id]?.hips;
  if (!h) return out.set(0, 0, 0);
  const sy = hipHeight(dims) / hipHeight(DEFAULT_DIMS);
  return out.set(h[0] * dims.scale, h[1] * sy, h[2] * dims.scale);
}

export interface ApplyPoseOptions {
  /** Rig dims, to scale the hips offset (default: default proportions). */
  dims?: RigDims;
  /** Body morph weights to fit the pose to (`poseFitOf(config.body)`); default: the basis body. */
  fit?: PoseFit;
}

/**
 * Set the keyed bones of `target` (Skeleton or Object3D containing mixamorig* bones) to pose `id`.
 * The hips offset is ADDED to the current Hips position, so call it right after resetting to rest
 * (`skeleton.pose()`).
 */
export function applyPose(target: THREE.Skeleton | THREE.Object3D, id: PoseId, opts: ApplyPoseOptions = {}): void {
  const p = POSE_PRESETS[id];
  if (!p) return;
  const find = (name: string) => (target instanceof THREE.Skeleton ? target.getBoneByName(name) : target.getObjectByName(name));
  for (const bone of poseBones(id)) {
    const b = find(boneName(bone));
    if (b) poseQuaternion(id, bone, b.quaternion, opts.fit);
  }
  if (p.hips) find(boneName('Hips'))?.position.add(poseHipsOffset(id, opts.dims));
}

/**
 * One-frame clip `pose_<id>` (exportable), fitted to `fit` (the exported body's morphs). With `proportions`,
 * a pose with a hips offset also keys `Hips.position` (absolute, so it needs the rig's rest hips position).
 */
export function buildPoseClip(id: PoseId, proportions?: Proportions, fit: PoseFit = {}): THREE.AnimationClip {
  const p = POSE_PRESETS[id];
  const q = new THREE.Quaternion();
  const tracks: THREE.KeyframeTrack[] = poseBones(id).map((b) =>
    new THREE.QuaternionKeyframeTrack(`${boneName(b)}.quaternion`, [0], poseQuaternion(id, b, q, fit).toArray()));
  if (p.hips && proportions) {
    const dims = computeDims(proportions);
    const off = poseHipsOffset(id, dims);
    tracks.push(new THREE.VectorKeyframeTrack(`${boneName('Hips')}.position`, [0], [off.x, hipHeight(dims) + off.y, off.z]));
  }
  return new THREE.AnimationClip(`pose_${id}`, 0, tracks);
}

export const POSE_LIST = POSE_IDS.map((id) => POSE_PRESETS[id]);
