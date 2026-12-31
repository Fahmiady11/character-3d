/**
 * Foot planting (SPEC Q68a): keep the feet on the floor (y = 0) for every body frame / type / leg length, in the
 * stand pose and in every clip. Per frame, after the clip / pose (FK):
 *   1. hip offset   — the lowest sole is brought to y = 0 (grounded frames) or lifted out of the floor (airborne);
 *   2. ankle flatten — a foot near the floor blends towards a yaw-only (flat) world rotation, fully flat on contact;
 *                      partially planted feet keep their lowest point (heel or toe) on the floor = heel/toe pivot;
 *   3. leg IK        — two-bone IK (pole = the FK knee direction) puts each ankle where its sole touches the floor;
 *                      if a planted leg can't reach, the hips drop until it can.
 * Sole shape comes from the built meshes (rest pose, morphs applied): every vertex mostly weighted to a foot / toe
 * bone, stored relative to that foot's ankle joint, so shoes and body morphs set the real contact points.
 */
import * as THREE from 'three';
import { BONE_INDEX, BONE_NAMES, boneName, type BodyBoneId } from '../rig/bones';
import { buildSkeleton, type RigInfo } from '../rig/skeleton';
import type { Proportions } from '../config/schema';
import { getAnim } from '../anim';
import { limbChain } from './chains';
import { chainPole, solveTwoBoneIK } from './twoBone';

export type FootSide = 'L' | 'R';
export const FOOT_SIDES: readonly FootSide[] = ['L', 'R'];

export interface SkinnedPoints {
  /** Rest positions (xyz) of the foot vertices. */
  pos: Float32Array;
  /** 4 bone indices + 4 weights per vertex (the mesh's own LBS influences). */
  idx: Uint16Array;
  w: Float32Array;
}

export interface GroundInfo {
  /** Sole sample points per foot, in the foot bone's rest frame (= offset from the ankle joint at rest). */
  soles: Record<FootSide, THREE.Vector3[]>;
  /** Every foot vertex with its skin weights: exact LBS check after the rigid solve (ankle verts follow the shin). */
  skin: Record<FootSide, SkinnedPoints>;
  /** Rest world position of every bone (index = BONE_INDEX); rest rotations are identity. */
  restBones: THREE.Vector3[];
}

const FOOT_BONES: Record<FootSide, BodyBoneId[]> = { L: ['LeftFoot', 'LeftToeBase'], R: ['RightFoot', 'RightToeBase'] };
const FOOT: Record<FootSide, BodyBoneId> = { L: 'LeftFoot', R: 'RightFoot' };
const MAX_POINTS = 160;

/** Rest-pose (bind space) position of vertex `i` with the mesh's current morph influences. */
function restPosition(mesh: THREE.Mesh, i: number, out: THREE.Vector3): THREE.Vector3 {
  const g = mesh.geometry;
  out.fromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute, i);
  const morphs = g.morphAttributes.position;
  const inf = mesh.morphTargetInfluences;
  if (morphs && inf) {
    for (let k = 0; k < morphs.length; k++) {
      const w = inf[k];
      if (!w) continue;
      const a = morphs[k]!;
      if (g.morphTargetsRelative) out.set(out.x + a.getX(i) * w, out.y + a.getY(i) * w, out.z + a.getZ(i) * w);
    }
  }
  return out;
}

/** Foot-weight of a vertex for one side (Foot + ToeBase). */
function footWeight(g: THREE.BufferGeometry, i: number, side: FootSide): number {
  const si = g.getAttribute('skinIndex');
  const sw = g.getAttribute('skinWeight');
  if (!si || !sw) return 0;
  let w = 0;
  for (let k = 0; k < 4; k++) {
    const b = Math.round(si.getComponent(i, k));
    if (b === BONE_INDEX[FOOT_BONES[side][0]!] || b === BONE_INDEX[FOOT_BONES[side][1]!]) w += sw.getComponent(i, k);
  }
  return w;
}

/**
 * Sole points of the built character (call on a fresh build: rest pose). `rig` gives the ankle rest positions;
 * meshes are expected to be bound with an identity bind matrix at the character origin (buildCharacter does).
 */
export function groundInfo(meshes: readonly THREE.Mesh[], rig: Pick<RigInfo, 'bones'>): GroundInfo {
  const soles: Record<FootSide, THREE.Vector3[]> = { L: [], R: [] };
  const empty = (): SkinnedPoints => ({ pos: new Float32Array(0), idx: new Uint16Array(0), w: new Float32Array(0) });
  const skin: Record<FootSide, SkinnedPoints> = { L: empty(), R: empty() };
  const v = new THREE.Vector3();
  rig.bones.Hips.updateWorldMatrix(true, true);
  const restBones = BONE_NAMES.map((id) => rig.bones[id].getWorldPosition(new THREE.Vector3()));
  for (const side of FOOT_SIDES) {
    const ankle = rig.bones[FOOT[side]].getWorldPosition(new THREE.Vector3());
    const pts: THREE.Vector3[] = [];
    const pos: number[] = [];
    const idx: number[] = [];
    const ws: number[] = [];
    for (const mesh of meshes) {
      const g = mesh.geometry;
      const si = g.getAttribute('skinIndex');
      const sw = g.getAttribute('skinWeight');
      if (!si || !sw || !mesh.visible) continue;
      const used = new Set<number>(g.index ? Array.from(g.index.array) : [...Array(g.getAttribute('position').count).keys()]);
      for (const i of used) {
        if (footWeight(g, i, side) < 0.5) continue;
        restPosition(mesh, i, v);
        pts.push(v.clone().sub(ankle));
        // exact-LBS check set: the foot below mid-ankle height (higher vertices can't become the lowest)
        if (v.y > ankle.y * 1.6 + 0.02) continue;
        pos.push(v.x, v.y, v.z);
        for (let k = 0; k < 4; k++) {
          idx.push(Math.round(si.getComponent(i, k)));
          ws.push(sw.getComponent(i, k));
        }
      }
    }
    if (!pts.length) continue;
    skin[side] = { pos: Float32Array.from(pos), idx: Uint16Array.from(idx), w: Float32Array.from(ws) };
    // keep the lower part of the foot (what can touch the floor when the foot pivots), subsampled
    const minY = Math.min(...pts.map((p) => p.y));
    const low = pts.filter((p) => p.y <= minY + 0.03);
    const stride = Math.max(1, Math.ceil(low.length / MAX_POINTS));
    soles[side] = low.filter((_, i) => i % stride === 0);
    // always keep the extreme heel / toe / lowest points
    for (const pick of [(p: THREE.Vector3) => p.z, (p: THREE.Vector3) => -p.z, (p: THREE.Vector3) => -p.y]) {
      soles[side].push(low.reduce((a, b) => (pick(b) > pick(a) ? b : a)));
    }
  }
  return { soles, skin, restBones };
}

const _sv = new THREE.Vector3();
const _acc = new THREE.Vector3();

/** Lowest LBS-skinned foot vertex height (world) for the rig's current pose. */
export function skinnedSoleMin(rig: Pick<RigInfo, 'bones'>, ground: GroundInfo, side: FootSide): number {
  const sp = ground.skin[side];
  const n = sp.pos.length / 3;
  if (!n) return Infinity;
  const mats: (THREE.Matrix4 | undefined)[] = [];
  let min = Infinity;
  for (let i = 0; i < n; i++) {
    _acc.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = sp.w[i * 4 + k]!;
      if (!w) continue;
      const b = sp.idx[i * 4 + k]!;
      let m = mats[b];
      if (!m) {
        // rest rotation is identity: skin matrix = world · T(−rest)
        const r = ground.restBones[b]!;
        m = rig.bones[BONE_NAMES[b]!].matrixWorld.clone().multiply(new THREE.Matrix4().makeTranslation(-r.x, -r.y, -r.z));
        mats[b] = m;
      }
      _sv.set(sp.pos[i * 3]!, sp.pos[i * 3 + 1]!, sp.pos[i * 3 + 2]!).applyMatrix4(m);
      _acc.addScaledVector(_sv, w);
    }
    min = Math.min(min, _acc.y);
  }
  return min;
}

const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

/** Lowest sole point height relative to the ankle for foot world rotation `q`. */
function soleRel(points: readonly THREE.Vector3[], q: THREE.Quaternion): number {
  let m = Infinity;
  for (const p of points) m = Math.min(m, _v.copy(p).applyQuaternion(q).y);
  return Number.isFinite(m) ? m : 0;
}

/** Yaw-only (flat) version of a world rotation: the foot's forward (+Z) projected on the floor. */
export function flatQuaternion(q: THREE.Quaternion, out = new THREE.Quaternion()): THREE.Quaternion {
  const f = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  const yaw = f.x * f.x + f.z * f.z > 1e-8 ? Math.atan2(f.x, f.z) : 0;
  return out.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
}

export interface PlantOptions {
  /** Airborne frame (jump flight): no pull down to the floor, only no sinking into it. */
  airborne?: boolean;
  /** Contact band (m, × rig scale): soles below `lo` are fully planted, above `hi` are free (FK). */
  contactLo?: number;
  contactHi?: number;
}

const smooth = (lo: number, hi: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Plant the feet of the posed `rig` (bones already in the clip / pose, FK). Mutates Hips.position.y and the leg /
 * foot quaternions. Assumes the character root sits at the origin unscaled (viewport, export rigs).
 */
export function plantFeet(rig: Pick<RigInfo, 'bones' | 'dims'>, ground: GroundInfo, opts: PlantOptions = {}): void {
  const { bones } = rig;
  const hips = bones.Hips;
  const k = rig.dims.scale;
  const lo = (opts.contactLo ?? 0.004) * k;
  const hi = (opts.contactHi ?? 0.035) * k;
  const sides = FOOT_SIDES.filter((s) => ground.soles[s].length);
  if (!sides.length) return;
  hips.updateWorldMatrix(true, true);

  const soleFK = (s: FootSide) => {
    const f = bones[FOOT[s]];
    return f.getWorldPosition(_v).y + soleRel(ground.soles[s], f.getWorldQuaternion(_q));
  };
  // 1. hip offset
  const lowest = Math.min(...sides.map(soleFK));
  const dy = opts.airborne ? Math.max(0, -lowest) : -lowest;
  if (dy) {
    hips.position.y += dy;
    hips.updateMatrixWorld(true);
  }

  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(hips.getWorldQuaternion(new THREE.Quaternion()));
  forward.y = 0;
  if (forward.lengthSq() < 1e-8) forward.set(0, 0, 1);
  forward.normalize();

  type Plan = { side: FootSide; target: THREE.Vector3; q: THREE.Quaternion; ankle: THREE.Vector3; qFK: THREE.Quaternion; w: number };
  let plans: Plan[] = [];
  for (let iter = 0; iter < 3; iter++) {
    plans = [];
    let drop = 0;
    for (const s of sides) {
      const foot = bones[FOOT[s]];
      const ankle = foot.getWorldPosition(new THREE.Vector3());
      const qFK = foot.getWorldQuaternion(new THREE.Quaternion());
      const sFK = ankle.y + soleRel(ground.soles[s], qFK);
      const w = 1 - smooth(lo, hi, sFK);
      // 2. ankle flatten (+ heel/toe pivot for partial contact)
      const q = qFK.clone().slerp(flatQuaternion(qFK), w);
      const yPlanted = -soleRel(ground.soles[s], q);
      const y = Math.max(ankle.y + w * (yPlanted - ankle.y), yPlanted);
      const target = new THREE.Vector3(ankle.x, y, ankle.z);
      plans.push({ side: s, target, q, ankle, qFK, w });
      // reach check: a planted leg that can't reach pulls the hips down
      if (w > 0) {
        const chain = limbChain(rig, s === 'L' ? 'leg_L' : 'leg_R');
        const a = chain.root.getWorldPosition(new THREE.Vector3());
        const L = (a.distanceTo(chain.mid.getWorldPosition(new THREE.Vector3()))
          + chain.mid.getWorldPosition(new THREE.Vector3()).distanceTo(ankle)) * (1 - 1e-5);
        const dxz = Math.hypot(target.x - a.x, target.z - a.z);
        const D = a.y - target.y;
        if (Math.hypot(dxz, D) > L) drop = Math.max(drop, D - Math.sqrt(Math.max(0, L * L - dxz * dxz)));
      }
    }
    if (drop > 1e-7 && iter < 2) {
      hips.position.y -= drop;
      hips.updateMatrixWorld(true);
      continue;
    }
    break;
  }
  // 3. leg IK, then refine against the exact LBS-skinned foot (vertices near the ankle follow the shin too):
  //    planted feet end with their lowest skinned vertex at y = 0, free feet never below it
  const poles = new Map<FootSide, THREE.Vector3>();
  for (const p of plans) {
    const chain = limbChain(rig, p.side === 'L' ? 'leg_L' : 'leg_R');
    poles.set(p.side, chainPole(chain, forward));
  }
  for (let outer = 0; outer < 4; outer++) {
    let residual = 0;
    for (const p of plans) {
      const chain = limbChain(rig, p.side === 'L' ? 'leg_L' : 'leg_R');
      const pole = poles.get(p.side)!;
      if (outer > 0 || p.target.distanceToSquared(p.ankle) > 1e-14 || p.q.angleTo(p.qFK) > 1e-7) {
        solveTwoBoneIK(chain, p.target, pole, { endWorldQuaternion: p.q });
      }
      if (!ground.skin[p.side].pos.length) continue;
      // root-find the ankle height where the lowest skinned vertex sits at y = 0 (planted) / ≥ 0 (free).
      // The sole height is not linear in the ankle height (ankle verts follow the shin as the knee re-bends),
      // so use a safeguarded secant (Illinois) instead of a plain fixed-point step.
      const evalAt = (y: number) => {
        p.target.y = y;
        const so = solveTwoBoneIK(chain, p.target, pole, { endWorldQuaternion: p.q });
        if (so.clamped && so.end.y > p.target.y + 1e-6) {
          // beyond full extension: bring the hips down by the shortfall (+ a little slack) and re-aim
          hips.position.y -= so.end.y - p.target.y + 1e-4;
          hips.updateMatrixWorld(true);
          solveTwoBoneIK(chain, p.target, pole, { endWorldQuaternion: p.q });
        }
        hips.updateMatrixWorld(true);
        return skinnedSoleMin(rig, ground, p.side);
      };
      hips.updateMatrixWorld(true);
      let y0 = p.target.y;
      let m0 = skinnedSoleMin(rig, ground, p.side);
      const needs = (m: number) => (p.w >= 0.999 ? Math.abs(m) > 1e-5 : m < -1e-5);
      if (needs(m0)) {
        let a = y0, fa = m0;
        let b = y0 - m0, fb = evalAt(b);
        // secant until the root is bracketed
        for (let it = 0; it < 4 && needs(fb) && Math.sign(fa) === Math.sign(fb); it++) {
          const d = fb - fa;
          const c = Math.abs(d) > 1e-12 ? b - (fb * (b - a)) / d : b - fb;
          a = b; fa = fb;
          b = Number.isFinite(c) && Math.abs(c - a) < 0.05 ? c : a - fa;
          fb = evalAt(b);
        }
        // Illinois regula falsi inside the bracket
        let last = 0;
        for (let it = 0; it < 12 && needs(fb) && Math.sign(fa) !== Math.sign(fb); it++) {
          const c = (a * fb - b * fa) / (fb - fa);
          const fc = evalAt(c);
          if (Math.sign(fc) === Math.sign(fb)) {
            b = c; fb = fc;
            if (last === 1) fa /= 2;
            last = 1;
          } else {
            a = b; fa = fb; b = c; fb = fc;
            last = -1;
          }
        }
        if (needs(fb) && Math.abs(fa) < Math.abs(fb)) fb = evalAt(a);
        if (p.w < 0.999 && fb < 0) evalAt(p.target.y - fb); // free foot: never end below the floor
      }
      // a planted foot still above the floor = the leg can't reach: the hips must come down
      if (p.w >= 0.999) residual = Math.max(residual, skinnedSoleMin(rig, ground, p.side));
    }
    hips.updateMatrixWorld(true);
    // a hips drop while solving one foot moves the other: re-check every foot
    const off = plans.some((p) => {
      if (!ground.skin[p.side].pos.length) return false;
      const m = skinnedSoleMin(rig, ground, p.side);
      return p.w >= 0.999 ? Math.abs(m) > 2e-4 : m < -2e-4;
    });
    if (!off && residual < 1e-4) break;
    if (residual >= 1e-4) {
      hips.position.y -= residual;
      hips.updateMatrixWorld(true);
    }
  }
}

/**
 * Write clip `clip` at time `t` straight into the bones (no AnimationMixer: its PropertyMixer skips writes whose
 * value didn't change since the last apply, which breaks sampling after an external `skeleton.pose()` reset).
 */
export function sampleClip(clip: THREE.AnimationClip, t: number, find: (nodeName: string) => THREE.Object3D | undefined): void {
  for (const track of clip.tracks) {
    const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name);
    const node = nodeName ? find(nodeName) : undefined;
    if (!node) continue;
    const v = (track as unknown as { createInterpolant(): THREE.Interpolant }).createInterpolant().evaluate(t);
    if (propertyName === 'quaternion') node.quaternion.fromArray(v).normalize();
    else if (propertyName === 'position') node.position.fromArray(v);
    else if (propertyName === 'scale') node.scale.fromArray(v);
  }
  (find('mixamorigHips') ?? null)?.updateMatrixWorld(true);
}

/** True when clip `name` is airborne at time `t` (AnimPreset.airborne ranges, seconds). */
export function isAirborne(name: string, t: number): boolean {
  const id = name as Parameters<typeof getAnim>[0];
  const ranges = getAnim(id)?.airborne;
  return !!ranges?.some(([a, b]) => t > a && t < b);
}

/** Bones whose tracks foot planting rewrites. */
export const PLANTED_BONES: readonly BodyBoneId[] = ['LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'];

export const BAKE_FPS = 30;

/**
 * Bake foot planting into a clip (export, Q68a): samples the clip at BAKE_FPS on a fresh rig for `proportions`,
 * plants the feet each frame and replaces the Hips.position + leg/foot rotation tracks. Other tracks are kept.
 */
export function bakeGroundedClip(clip: THREE.AnimationClip, proportions: Proportions, ground: GroundInfo): THREE.AnimationClip {
  const rig = buildSkeleton(proportions);
  const n = Math.max(1, Math.round(clip.duration * BAKE_FPS));
  const times = clip.duration > 0 ? Array.from({ length: n + 1 }, (_, i) => (clip.duration * i) / n) : [0];
  const hipsPos: number[] = [];
  const quats = new Map<BodyBoneId, number[]>(PLANTED_BONES.map((b) => [b, []]));
  for (const t of times) {
    rig.skeleton.pose();
    sampleClip(clip, t, (name) => rig.skeleton.getBoneByName(name));
    plantFeet(rig, ground, { airborne: isAirborne(clip.name, t) });
    hipsPos.push(...rig.bones.Hips.position.toArray());
    for (const b of PLANTED_BONES) quats.get(b)!.push(...rig.bones[b].quaternion.toArray());
  }
  const replaced = new Set([`${boneName('Hips')}.position`, ...PLANTED_BONES.map((b) => `${boneName(b)}.quaternion`)]);
  const tracks = clip.tracks.filter((tr) => !replaced.has(tr.name));
  tracks.push(new THREE.VectorKeyframeTrack(`${boneName('Hips')}.position`, times, hipsPos));
  for (const b of PLANTED_BONES) tracks.push(new THREE.QuaternionKeyframeTrack(`${boneName(b)}.quaternion`, times, quats.get(b)!));
  const out = new THREE.AnimationClip(clip.name, clip.duration, tracks);
  out.userData = { ...(clip.userData ?? {}), grounded: true };
  return out;
}
