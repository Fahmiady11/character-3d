/**
 * Analytic two-bone IK with a pole vector (SPEC Q68).
 *
 * Chain root A → mid B → end C (e.g. UpperArm → ForeArm → Hand, UpLeg → Leg → Foot). The solver only ROTATES
 * the root and mid bones (bone lengths are preserved exactly) so that C reaches the target T, clamped to the
 * reachable shell |la − lb| ≤ |T − A| ≤ la + lb. The bend plane contains A, T and the pole point; the mid joint
 * is always placed on the pole side, so the knee/elbow never flips, and a pole that moves a little moves the
 * chain a little (no twist pops: both bones are re-aimed with a frame built from the same pole).
 */
import * as THREE from 'three';

export interface TwoBoneSolution {
  /** New mid joint position (world). */
  mid: THREE.Vector3;
  /** New end position (world) — equals the target when reachable. */
  end: THREE.Vector3;
  /** Distance A→end after clamping. */
  reach: number;
  /** True when the target was beyond full extension (or inside the minimum fold) and got clamped. */
  clamped: boolean;
}

const EPS = 1e-9;

/** Unit vector ⟂ `axis`, from `hint` (falls back to any perpendicular when the hint is parallel). */
export function perpendicular(axis: THREE.Vector3, hint: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
  out.copy(hint).addScaledVector(axis, -hint.dot(axis));
  if (out.lengthSq() > 1e-12) return out.normalize();
  out.set(1, 0, 0);
  if (Math.abs(axis.x) > 0.9) out.set(0, 0, 1);
  return out.addScaledVector(axis, -out.dot(axis)).normalize();
}

/**
 * Pure positional solve. `a` root joint, `la`/`lb` segment lengths, `target`, `pole` (world point the mid
 * joint should bend towards). Returns the new mid/end positions.
 */
export function solveTwoBonePositions(
  a: THREE.Vector3, la: number, lb: number, target: THREE.Vector3, pole: THREE.Vector3,
): TwoBoneSolution {
  const toT = new THREE.Vector3().subVectors(target, a);
  let d = toT.length();
  const dir = d > EPS ? toT.clone().divideScalar(d) : perpendicular(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0));
  const max = la + lb;
  const min = Math.abs(la - lb);
  let clamped = false;
  if (d > max) { d = max; clamped = true; }
  if (d < min) { d = min; clamped = true; }
  const bend = perpendicular(dir, new THREE.Vector3().subVectors(pole, a));
  // law of cosines: angle at A between A→T and A→B
  const cosA = d > EPS ? THREE.MathUtils.clamp((la * la + d * d - lb * lb) / (2 * la * d), -1, 1) : 1;
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const mid = a.clone().addScaledVector(dir, la * cosA).addScaledVector(bend, la * sinA);
  const end = a.clone().addScaledVector(dir, d);
  return { mid, end, reach: d, clamped };
}

const _m1 = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _pq = new THREE.Quaternion();

/** Rotation taking frame (u1, pole⟂u1) to frame (u2, pole⟂u2) — twist-consistent aim around a shared pole. */
function aimRotation(u1: THREE.Vector3, u2: THREE.Vector3, poleDir1: THREE.Vector3, poleDir2: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  const v1 = perpendicular(u1, poleDir1);
  const v2 = perpendicular(u2, poleDir2);
  const w1 = new THREE.Vector3().crossVectors(u1, v1);
  const w2 = new THREE.Vector3().crossVectors(u2, v2);
  _m1.makeBasis(u1, v1, w1);
  _m2.makeBasis(u2, v2, w2);
  _m2.multiply(_m1.transpose());
  return out.setFromRotationMatrix(_m2);
}

/** Set `bone`'s WORLD rotation to `worldQ` (writes its local quaternion; parent world matrix must be current). */
export function setWorldQuaternion(bone: THREE.Object3D, worldQ: THREE.Quaternion): void {
  if (bone.parent) {
    bone.parent.getWorldQuaternion(_pq);
    bone.quaternion.copy(_pq.invert().multiply(worldQ));
  } else bone.quaternion.copy(worldQ);
  bone.updateMatrixWorld(true);
}

export interface TwoBoneChain {
  root: THREE.Object3D;
  mid: THREE.Object3D;
  end: THREE.Object3D;
}

export interface SolveOptions {
  /** World rotation the end bone should end up with (e.g. a flat foot). Default: keep its current world rotation. */
  endWorldQuaternion?: THREE.Quaternion;
}

/**
 * Rotate `chain.root` and `chain.mid` (local quaternions) so `chain.end` reaches `target` (world), bending
 * towards `pole` (world). The end bone keeps its world rotation unless `endWorldQuaternion` is given.
 * World matrices of the chain must be current; they are updated on return.
 */
export function solveTwoBoneIK(chain: TwoBoneChain, target: THREE.Vector3, pole: THREE.Vector3, opts: SolveOptions = {}): TwoBoneSolution {
  const { root, mid, end } = chain;
  root.updateWorldMatrix(true, true);
  const a = root.getWorldPosition(new THREE.Vector3());
  const b = mid.getWorldPosition(new THREE.Vector3());
  const c = end.getWorldPosition(new THREE.Vector3());
  const endQ = opts.endWorldQuaternion?.clone() ?? end.getWorldQuaternion(new THREE.Quaternion());
  const la = a.distanceTo(b);
  const lb = b.distanceTo(c);
  const sol = solveTwoBonePositions(a, la, lb, target, pole);

  const poleA = new THREE.Vector3().subVectors(pole, a);
  // root: aim A→B at A→B'
  const u1 = new THREE.Vector3().subVectors(b, a).normalize();
  const u2 = new THREE.Vector3().subVectors(sol.mid, a).normalize();
  aimRotation(u1, u2, poleA, poleA, _q);
  const rq = root.getWorldQuaternion(new THREE.Quaternion());
  setWorldQuaternion(root, _q.clone().multiply(rq));

  // mid: aim B'→C(current) at B'→C'
  const b2 = mid.getWorldPosition(new THREE.Vector3());
  const c2 = end.getWorldPosition(new THREE.Vector3());
  const poleB = new THREE.Vector3().subVectors(pole, b2);
  const s1 = new THREE.Vector3().subVectors(c2, b2).normalize();
  const s2 = new THREE.Vector3().subVectors(sol.end, b2).normalize();
  // the mid joint bends in the plane: use the root direction as the frame hint (pole may lie on the segment)
  const hint = new THREE.Vector3().subVectors(a, b2).negate().add(poleB);
  aimRotation(s1, s2, hint, hint, _q);
  const mq = mid.getWorldQuaternion(new THREE.Quaternion());
  setWorldQuaternion(mid, _q.clone().multiply(mq));

  setWorldQuaternion(end, endQ);
  return sol;
}

/**
 * Default pole for a chain from its current (FK) shape: the side the mid joint already bends to; for a
 * (nearly) straight chain, `fallbackDir` (world direction, e.g. knees forward / elbows back).
 */
export function chainPole(chain: TwoBoneChain, fallbackDir: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
  const a = chain.root.getWorldPosition(new THREE.Vector3());
  const b = chain.mid.getWorldPosition(new THREE.Vector3());
  const c = chain.end.getWorldPosition(new THREE.Vector3());
  const ac = new THREE.Vector3().subVectors(c, a);
  const len = ac.length() || 1;
  ac.divideScalar(len);
  const off = new THREE.Vector3().subVectors(b, a);
  off.addScaledVector(ac, -off.dot(ac));
  const bendRatio = off.length() / len;
  const dir = bendRatio > 0.02 ? off.normalize() : perpendicular(ac, fallbackDir);
  if (bendRatio > 0.02 && bendRatio < 0.08) {
    // blend towards the fallback while barely bent, so a straightening limb doesn't wobble
    const k = (bendRatio - 0.02) / 0.06;
    dir.lerp(perpendicular(ac, fallbackDir), 1 - k).normalize();
  }
  return out.copy(b).addScaledVector(dir, len);
}
