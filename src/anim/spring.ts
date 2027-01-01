/**
 * Hair secondary motion (SPEC Q74): one damped spring chain per hair bone chain (TailL, TailR, Bang;
 * src/rig/hairBones.ts), driven by the Head's world motion.
 *
 * Model: particles on the chain joints after the root (+ an extrapolated tip); the root joint rides rigidly on the
 * Head. Each particle is pulled towards its "rigid-follow" goal (where it sits when the hair moves with the head as
 * one piece) by a spring (stiffness, per-particle falloff towards the tip), damped, plus a gravity term relative to
 * the upright pose (zero when the head is upright, so a static head settles exactly at the authored rest shape).
 * Integrated with position Verlet at a FIXED substep (frame-rate independent), segment lengths kept exact, and the
 * deviation of every segment from its rigid-follow direction clamped to `maxAngle`. The result is written as local
 * rotations of the hair bones only — the body (FK, foot planting IK, grips) is never touched, so run it AFTER the
 * body is posed for the frame.
 */
import * as THREE from 'three';
import type { Proportions } from '../config/schema';
import { buildSkeleton, type RigInfo } from '../rig/skeleton';
import { HAIR_CHAINS, addHairBones, type HairBoneName, type HairBoneSpec, type HairChainId } from '../rig/hairBones';
import { sampleClip } from '../ik/ground';

export interface SpringParams {
  /** Spring constant towards the rigid-follow goal, 1/s² (ω² of the root particle). */
  stiffness: number;
  /** Velocity damping, 1/s. */
  damping: number;
  /** Gravity pull (m/s²) applied as the difference to the upright head (0 = none). */
  gravity: number;
  /** Max deviation (radians) of a segment from its rigid-follow direction. */
  maxAngle: number;
  /** Stiffness multiplier at the tip particle (linear from 1 at the first particle): < 1 = more follow-through. */
  tipStiffness: number;
}

/** Chibi-scale defaults: tails sway softly (~1.7 Hz, a small bounce that dies out in ~1 s); bangs barely move. */
export const HAIR_SPRING_DEFAULTS: Record<HairChainId, SpringParams> = {
  TailL: { stiffness: 120, damping: 9, gravity: 5, maxAngle: THREE.MathUtils.degToRad(25), tipStiffness: 0.7 },
  TailR: { stiffness: 120, damping: 9, gravity: 5, maxAngle: THREE.MathUtils.degToRad(25), tipStiffness: 0.7 },
  Pony: { stiffness: 110, damping: 9, gravity: 5, maxAngle: THREE.MathUtils.degToRad(22), tipStiffness: 0.7 },
  Bang: { stiffness: 180, damping: 12, gravity: 1.5, maxAngle: THREE.MathUtils.degToRad(10), tipStiffness: 0.8 },
};

/** Fixed simulation substep (s). */
export const SPRING_STEP = 1 / 120;
/** Frames longer than this (tab switch, hitch) are clamped; anchor jumps beyond TELEPORT (m) reset the state. */
const MAX_FRAME = 0.1;
const TELEPORT = 0.5;

const DOWN = new THREE.Vector3(0, -1, 0);

interface Chain {
  id: HairChainId;
  params: SpringParams;
  bones: THREE.Bone[];
  /** Rest positions relative to the Head joint (head-local at rest = character axes): joints 0..n-1 + tip n. */
  rest: THREE.Vector3[];
  /** Simulated world positions / previous positions, particles 0..n (0 = anchor, rigid). */
  p: THREE.Vector3[];
  prev: THREE.Vector3[];
  /** Goals at the start / end of the current frame (world). */
  g0: THREE.Vector3[];
  g1: THREE.Vector3[];
}

type SpringRig = Pick<RigInfo, 'bones' | 'skeleton' | 'hair'>;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _r = new THREE.Vector3();
const _a = new THREE.Vector3();

export class HairSpring {
  readonly chains: Chain[] = [];
  private readonly head: THREE.Bone;
  private acc = 0;
  private fresh = true;
  /** Head world rotation at the end of the last frame / this frame (gravity term is interpolated too). */
  private headQ0 = new THREE.Quaternion();
  private headQ1 = new THREE.Quaternion();

  /** Null when the rig has no hair bones. */
  static create(rig: SpringRig, params?: Partial<Record<HairChainId, Partial<SpringParams>>>): HairSpring | null {
    const s = new HairSpring(rig, params);
    return s.chains.length ? s : null;
  }

  constructor(rig: SpringRig, params: Partial<Record<HairChainId, Partial<SpringParams>>> = {}) {
    this.head = rig.bones.Head;
    const sk = rig.skeleton;
    const restWorld = (b: THREE.Bone) => new THREE.Vector3().setFromMatrixPosition(
      _m.copy(sk.boneInverses[sk.bones.indexOf(b)]!).invert());
    const headRest = restWorld(this.head);
    for (const [id, names] of Object.entries(HAIR_CHAINS) as [HairChainId, readonly HairBoneName[]][]) {
      const bones = names.map((n) => rig.hair?.bones[n]).filter((b): b is THREE.Bone => !!b);
      if (!bones.length) continue;
      const rest = bones.map((b) => restWorld(b).sub(headRest));
      const n = rest.length;
      // tip: extend the last segment (a single-bone chain points away from the Head joint), ≥ 1 cm
      const last = rest[n - 1]!;
      const dir = n > 1 ? last.clone().sub(rest[n - 2]!) : last.clone();
      const len = Math.max(0.01, dir.length());
      rest.push(last.clone().add(dir.lengthSq() > 1e-12 ? dir.normalize().multiplyScalar(len) : new THREE.Vector3(0, -len, 0)));
      const mk = () => rest.map(() => new THREE.Vector3());
      this.chains.push({ id, params: { ...HAIR_SPRING_DEFAULTS[id], ...params[id] }, bones, rest, p: mk(), prev: mk(), g0: mk(), g1: mk() });
    }
  }

  /** Forget the motion: next step starts settled on the current head pose. */
  reset(): void {
    this.fresh = true;
    this.acc = 0;
  }

  private goals(out: THREE.Vector3[][]): void {
    this.head.updateWorldMatrix(true, false);
    for (let c = 0; c < this.chains.length; c++) {
      const ch = this.chains[c]!;
      const dst = out[c]!;
      for (let i = 0; i < ch.rest.length; i++) dst[i]!.copy(ch.rest[i]!).applyMatrix4(this.head.matrixWorld);
    }
  }

  /**
   * Advance by `dt` seconds (fixed substeps; the head/goals are interpolated across the frame) and write the hair
   * bones. Call after the body is posed for this frame (hair bones at rest rotation, e.g. after skeleton.pose()).
   */
  step(dt: number): void {
    if (!this.chains.length) return;
    this.head.updateWorldMatrix(true, false);
    this.head.matrixWorld.decompose(_v, this.headQ1, _s);
    this.goals(this.chains.map((c) => c.g1));
    const jump = this.chains.some((c) => c.g1[0]!.distanceTo(c.g0[0]!) > TELEPORT);
    if (this.fresh || jump || !Number.isFinite(dt)) {
      for (const ch of this.chains) {
        ch.g1.forEach((g, i) => { ch.p[i]!.copy(g); ch.prev[i]!.copy(g); ch.g0[i]!.copy(g); });
      }
      this.headQ0.copy(this.headQ1);
      this.fresh = false;
      this.acc = 0;
      this.write();
      return;
    }
    this.acc += Math.min(Math.max(dt, 0), MAX_FRAME);
    const steps = Math.floor(this.acc / SPRING_STEP + 1e-9);
    this.acc -= steps * SPRING_STEP;
    const h = SPRING_STEP;
    for (let s = 1; s <= steps; s++) {
      const f = s / steps;
      _q.slerpQuaternions(this.headQ0, this.headQ1, f);
      for (const ch of this.chains) this.substep(ch, f, _q, h);
    }
    for (const ch of this.chains) ch.g1.forEach((g, i) => ch.g0[i]!.copy(g));
    this.headQ0.copy(this.headQ1);
    this.write();
  }

  private substep(ch: Chain, f: number, headQ: THREE.Quaternion, h: number): void {
    const { stiffness, damping, gravity, maxAngle, tipStiffness } = ch.params;
    const n = ch.p.length - 1;
    // gravity relative to the upright pose: zero when the head is upright (authored rest = hanging shape)
    const grav = _a.copy(DOWN).sub(_r.copy(DOWN).applyQuaternion(headQ)).multiplyScalar(gravity);
    const goal = (i: number, out: THREE.Vector3) => out.lerpVectors(ch.g0[i]!, ch.g1[i]!, f);
    const keep = 1 - Math.min(1, damping * h);
    goal(0, ch.p[0]!);
    ch.prev[0]!.copy(ch.p[0]!);
    for (let i = 1; i <= n; i++) {
      const p = ch.p[i]!;
      const k = stiffness * (n > 1 ? 1 + (tipStiffness - 1) * ((i - 1) / (n - 1)) : 1);
      goal(i, _d);
      _v.subVectors(p, ch.prev[i]!).multiplyScalar(keep); // velocity × h, damped
      const acc = _d.sub(p).multiplyScalar(k).add(grav);
      ch.prev[i]!.copy(p);
      p.add(_v).addScaledVector(acc, h * h);
    }
    // constraints root → tip: exact segment length, deviation from the rigid-follow direction ≤ maxAngle
    const gp = new THREE.Vector3();
    const gc = new THREE.Vector3();
    for (let i = 1; i <= n; i++) {
      goal(i - 1, gp);
      goal(i, gc);
      _r.subVectors(gc, gp);
      const len = _r.length();
      if (len < 1e-9) { ch.p[i]!.copy(ch.p[i - 1]!); continue; }
      _r.divideScalar(len);
      _d.subVectors(ch.p[i]!, ch.p[i - 1]!);
      const dl = _d.length();
      if (!(dl > 1e-9) || !Number.isFinite(dl)) _d.copy(_r);
      else _d.divideScalar(dl);
      const ang = _r.angleTo(_d);
      if (ang > maxAngle) {
        _q2.setFromUnitVectors(_r, _d);
        _d.copy(_r).applyQuaternion(new THREE.Quaternion().slerp(_q2, maxAngle / ang));
      }
      ch.p[i]!.copy(ch.p[i - 1]!).addScaledVector(_d, len);
    }
  }

  /** Simulated particles → hair bone local rotations (minimal rotation from the rigid-follow direction). */
  private write(): void {
    const headQ = this.head.getWorldQuaternion(new THREE.Quaternion());
    const parentQ = new THREE.Quaternion();
    const worldQ = new THREE.Quaternion();
    for (const ch of this.chains) {
      parentQ.copy(headQ);
      for (let j = 0; j < ch.bones.length; j++) {
        _r.subVectors(ch.g1[j + 1]!, ch.g1[j]!);
        _d.subVectors(ch.p[j + 1]!, ch.p[j]!);
        if (_r.lengthSq() < 1e-18 || _d.lengthSq() < 1e-18) _q.identity();
        else _q.setFromUnitVectors(_r.normalize(), _d.normalize());
        worldQ.copy(_q).multiply(headQ); // rigid-follow world rotation of every hair bone = the Head's (identity rests)
        const b = ch.bones[j]!;
        b.quaternion.copy(parentQ).invert().multiply(worldQ).normalize();
        parentQ.copy(worldQ);
      }
      ch.bones[0]!.updateMatrixWorld(true);
    }
  }
}

/** Seconds of pre-roll before a baked clip is recorded (at least two loops), so it starts settled. */
export const BAKE_WARMUP = 2;
export const HAIR_BAKE_FPS = 30;

export interface HairBakeOptions {
  /** Looping clip (default true): whole-loop warm-up + the last frame blended onto the first (seamless). */
  loop?: boolean;
  params?: Partial<Record<HairChainId, Partial<SpringParams>>>;
}

/**
 * Bake the simulated hair into `clip` (export, Q74): the clip (already foot-planted) is sampled at 30 fps on a fresh
 * rig for `proportions` carrying the hair bones `specs`, the spring runs with a warm-up pre-roll, and a quaternion
 * track per hair bone is added (existing hair tracks replaced). Looping clips are loop-continuous (warm-up over
 * whole loops + residual spread linearly over the loop). Static clips (duration 0, pose clips) get one key: the
 * settled pose. No hair bones → the clip unchanged.
 */
export function bakeHairClip(
  clip: THREE.AnimationClip, proportions: Proportions, specs: readonly HairBoneSpec[], opts: HairBakeOptions = {},
): THREE.AnimationClip {
  if (!specs.length) return clip;
  const rig = buildSkeleton(proportions);
  addHairBones(rig, specs);
  const spring = HairSpring.create(rig, opts.params);
  if (!spring) return clip;
  const bones = spring.chains.flatMap((c) => c.bones);
  const sample = (t: number) => {
    rig.skeleton.pose();
    sampleClip(clip, t, (name) => rig.skeleton.getBoneByName(name));
    rig.root.updateMatrixWorld(true);
  };
  const keys = new Map<THREE.Bone, number[]>(bones.map((b) => [b, []]));
  const record = () => {
    for (const b of bones) {
      const v = keys.get(b)!;
      const q = b.quaternion.toArray();
      // keep the hemisphere continuous so keyframe interpolation never takes the long way round
      if (v.length && v[v.length - 4]! * q[0] + v[v.length - 3]! * q[1] + v[v.length - 2]! * q[2] + v[v.length - 1]! * q[3] < 0) {
        for (let k = 0; k < 4; k++) q[k] = -q[k]!;
      }
      v.push(...q);
    }
  };
  const dur = clip.duration;
  let times: number[];
  if (!(dur > 0)) {
    sample(0);
    spring.step(0);
    const dt = 1 / HAIR_BAKE_FPS;
    for (let t = 0; t < BAKE_WARMUP * 2; t += dt) { sample(0); spring.step(dt); }
    record();
    times = [0];
  } else {
    const n = Math.max(1, Math.round(dur * HAIR_BAKE_FPS));
    const dt = dur / n;
    times = Array.from({ length: n + 1 }, (_, i) => (dur * i) / n);
    const loop = opts.loop ?? true;
    sample(0);
    spring.step(0);
    if (loop) {
      const loops = Math.max(2, Math.ceil(BAKE_WARMUP / dur));
      for (let l = 0; l < loops; l++) for (let i = 1; i <= n; i++) { sample(times[i]!); spring.step(dt); }
    } else {
      for (let t = 0; t < BAKE_WARMUP; t += dt) { sample(0); spring.step(dt); }
    }
    sample(0);
    spring.step(0); // re-writes the bones from the (unchanged) state after the reset pose
    record();
    for (let i = 1; i <= n; i++) { sample(times[i]!); spring.step(dt); record(); }
    if (loop) closeLoop(keys, n);
  }
  const names = new Set(bones.map((b) => `${b.name}.quaternion`));
  const tracks = clip.tracks.filter((t) => !names.has(t.name));
  for (const b of bones) tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, keys.get(b)!));
  const out = new THREE.AnimationClip(clip.name, clip.duration, tracks);
  out.userData = { ...(clip.userData ?? {}), hairBaked: true };
  return out;
}

/** Make key n equal key 0 per bone: the residual rotation is spread linearly over the loop (slerp from identity). */
function closeLoop(keys: Map<THREE.Bone, number[]>, n: number): void {
  const q0 = new THREE.Quaternion();
  const qn = new THREE.Quaternion();
  const err = new THREE.Quaternion();
  const part = new THREE.Quaternion();
  const q = new THREE.Quaternion();
  const id = new THREE.Quaternion();
  for (const v of keys.values()) {
    q0.fromArray(v, 0);
    qn.fromArray(v, n * 4);
    err.copy(q0).multiply(qn.invert());
    for (let i = 1; i <= n; i++) {
      part.slerpQuaternions(id, err, i / n);
      q.fromArray(v, i * 4);
      q.premultiply(part).normalize();
      if (i === n) q.copy(q0);
      q.toArray(v, i * 4);
    }
  }
}
