import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildSkeleton } from '../rig/skeleton';
import { solveTwoBoneIK, solveTwoBonePositions } from './twoBone';
import { LIMBS, limbChain, limbPoleDir } from './chains';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const P = { height: 1, bodyWidth: 1, armLength: 1, legLength: 1, headSize: 1 };

function boneDistances(rig: ReturnType<typeof buildSkeleton>) {
  rig.root.updateMatrixWorld(true);
  return rig.skeleton.bones.map((b) => (b.parent && (b.parent as THREE.Bone).isBone
    ? b.getWorldPosition(V(0, 0, 0)).distanceTo(b.parent.getWorldPosition(V(0, 0, 0))) : 0));
}

describe('solveTwoBonePositions', () => {
  it('reaches a reachable target exactly and keeps segment lengths', () => {
    const a = V(0, 1, 0);
    const s = solveTwoBonePositions(a, 0.3, 0.25, V(0.2, 0.6, 0.1), V(0, 0.8, 1));
    expect(s.clamped).toBe(false);
    expect(s.end.distanceTo(V(0.2, 0.6, 0.1))).toBeLessThan(1e-9);
    expect(s.mid.distanceTo(a)).toBeCloseTo(0.3, 9);
    expect(s.mid.distanceTo(s.end)).toBeCloseTo(0.25, 9);
    expect(s.mid.z).toBeGreaterThan(0); // bent towards the pole
  });

  it('clamps at full extension (straight chain along the target direction) and at minimum fold', () => {
    const a = V(0, 0, 0);
    const far = solveTwoBonePositions(a, 0.3, 0.2, V(2, 0, 0), V(0, 0, 1));
    expect(far.clamped).toBe(true);
    expect(far.end.distanceTo(V(0.5, 0, 0))).toBeLessThan(1e-9);
    expect(far.mid.distanceTo(V(0.3, 0, 0))).toBeLessThan(1e-6);
    const near = solveTwoBonePositions(a, 0.3, 0.2, V(0.01, 0, 0), V(0, 0, 1));
    expect(near.clamped).toBe(true);
    expect(near.end.length()).toBeCloseTo(0.1, 9);
  });

  it('pole stability: a small pole move gives a small mid move; never flips across the A–T line', () => {
    const a = V(0, 0, 0);
    const t = V(0, -0.4, 0.05);
    let prev: THREE.Vector3 | null = null;
    for (let ang = -1.2; ang <= 1.2; ang += 0.02) {
      const pole = V(Math.sin(ang), -0.2, Math.cos(ang));
      const s = solveTwoBonePositions(a, 0.25, 0.22, t, pole);
      const dir = t.clone().normalize();
      const bend = s.mid.clone().sub(a).projectOnPlane(dir);
      const poleSide = pole.clone().sub(a).projectOnPlane(dir);
      expect(bend.dot(poleSide)).toBeGreaterThan(0); // same side as the pole: no flip
      if (prev) expect(s.mid.distanceTo(prev)).toBeLessThan(0.01);
      prev = s.mid;
    }
  });
});

describe('solveTwoBoneIK on the Mixamo rig', () => {
  for (const limb of LIMBS) {
    it(`${limb}: reaches, preserves every bone length, end keeps its world rotation, no flip`, () => {
      const rig = buildSkeleton(P);
      const before = boneDistances(rig);
      const chain = limbChain(rig, limb);
      const end0 = chain.end.getWorldPosition(V(0, 0, 0));
      const endQ = chain.end.getWorldQuaternion(new THREE.Quaternion());
      const a = chain.root.getWorldPosition(V(0, 0, 0));
      // a reachable target ~70 % of the chain length away
      const target = end0.clone().lerp(a, 0.3).add(V(0, 0, 0.03));
      const poleDir = limbPoleDir(limb);
      const pole = chain.mid.getWorldPosition(V(0, 0, 0)).addScaledVector(poleDir, 0.3);
      const s = solveTwoBoneIK(chain, target, pole);
      expect(s.clamped).toBe(false);
      expect(chain.end.getWorldPosition(V(0, 0, 0)).distanceTo(target)).toBeLessThan(1e-6);
      expect(chain.end.getWorldQuaternion(new THREE.Quaternion()).angleTo(endQ)).toBeLessThan(1e-6);
      const after = boneDistances(rig);
      after.forEach((d, i) => expect(d).toBeCloseTo(before[i]!, 9));
      // the mid joint bends towards the pole direction
      const mid = chain.mid.getWorldPosition(V(0, 0, 0));
      const axis = target.clone().sub(a).normalize();
      expect(mid.clone().sub(a).projectOnPlane(axis).dot(poleDir)).toBeGreaterThan(0);
      // re-solving the same target is a fixed point (no drift / twist accumulation)
      const qs = [chain.root.quaternion.clone(), chain.mid.quaternion.clone()];
      solveTwoBoneIK(chain, target, pole);
      expect(chain.root.quaternion.angleTo(qs[0]!)).toBeLessThan(1e-6);
      expect(chain.mid.quaternion.angleTo(qs[1]!)).toBeLessThan(1e-6);
    });
  }

  it('unreachable target: chain straightens towards it (clamped, end on the A→T ray)', () => {
    const rig = buildSkeleton(P);
    const chain = limbChain(rig, 'leg_L');
    const a = chain.root.getWorldPosition(V(0, 0, 0));
    const target = a.clone().add(V(0.2, -2, 0.4));
    const s = solveTwoBoneIK(chain, target, a.clone().add(V(0, -0.1, 1)));
    expect(s.clamped).toBe(true);
    const end = chain.end.getWorldPosition(V(0, 0, 0));
    const dir = target.clone().sub(a).normalize();
    expect(end.clone().sub(a).normalize().angleTo(dir)).toBeLessThan(1e-4);
    expect(end.distanceTo(a)).toBeCloseTo(rig.dims.upperLeg + rig.dims.lowerLeg, 6);
  });
});
