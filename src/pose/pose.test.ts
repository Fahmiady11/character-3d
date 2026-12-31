import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { POSE_IDS, createDefaultConfig, type PoseId, type Proportions } from '../config';
import { BODY_BONE_NAMES, boneName, type BoneId } from '../rig/bones';
import { buildSkeleton, type RigInfo } from '../rig/skeleton';
import { POSE_PRESETS, applyPose, buildPoseClip, poseHipsOffset } from './index';

const DEFAULT_P = createDefaultConfig().proportions;

function posed(id: PoseId, p: Proportions = DEFAULT_P): RigInfo {
  const rig = buildSkeleton(p);
  rig.skeleton.pose();
  applyPose(rig.skeleton, id, { dims: rig.dims });
  rig.root.updateMatrixWorld(true);
  return rig;
}

const pos = (rig: RigInfo, id: BoneId) => rig.bones[id].getWorldPosition(new THREE.Vector3());
/** Point a hand-length past the wrist along the hand bone (≈ fingertips). */
function handTip(rig: RigInfo, side: 'Left' | 'Right'): THREE.Vector3 {
  const hand = rig.bones[`${side}Hand`];
  const dir = new THREE.Vector3(side === 'Left' ? 1 : -1, 0, 0).applyQuaternion(hand.getWorldQuaternion(new THREE.Quaternion()));
  return pos(rig, `${side}Hand`).addScaledVector(dir, rig.dims.handSize);
}

/** Inside an axis-aligned ellipsoid (normalised distance < 1). */
function inside(p: THREE.Vector3, c: THREE.Vector3, r: THREE.Vector3): boolean {
  return ((p.x - c.x) / r.x) ** 2 + ((p.y - c.y) / r.y) ** 2 + ((p.z - c.z) / r.z) ** 2 < 1;
}

describe('pose presets (Q46)', () => {
  it('every pose id is authored and only keys body bones', () => {
    for (const id of POSE_IDS) {
      const p = POSE_PRESETS[id];
      expect(p.id).toBe(id);
      expect(Object.keys(p.bones).length, id).toBeGreaterThan(3);
      for (const b of Object.keys(p.bones)) expect(BODY_BONE_NAMES as readonly string[]).toContain(b);
    }
    // No two poses share the same arm data (the old stubs all reused "arms down").
    const sigs = POSE_IDS.map((id) => JSON.stringify([POSE_PRESETS[id].bones.LeftArm, POSE_PRESETS[id].bones.RightArm]));
    expect(new Set(sigs).size).toBe(POSE_IDS.length);
  });

  it('applyPose sets the keyed bone quaternions', () => {
    const rig = posed('wave');
    const e = POSE_PRESETS.wave.bones.RightForeArm!;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...e.map(THREE.MathUtils.degToRad) as [number, number, number]));
    expect(rig.bones.RightForeArm.quaternion.angleTo(q)).toBeLessThan(1e-6);
  });

  it('hands and forearms stay out of the head and the torso core (no self-penetration)', () => {
    for (const id of POSE_IDS) {
      const rig = posed(id);
      const d = rig.dims;
      const head = pos(rig, 'Head').add(new THREE.Vector3(0, d.headHeight * 0.5, 0));
      const headR = new THREE.Vector3(d.headWidth * 0.5, d.headHeight * 0.5, d.headDepth * 0.5);
      const chest = pos(rig, 'Spine1');
      const coreR = new THREE.Vector3(d.torsoWidth * 0.4, d.torsoHeight * 0.45, d.torsoDepth * 0.4);
      for (const side of ['Left', 'Right'] as const) {
        const pts = [pos(rig, `${side}ForeArm`), pos(rig, `${side}Hand`), handTip(rig, side)];
        for (const p of pts) {
          expect(inside(p, head, headR), `${id} ${side} in head`).toBe(false);
          expect(inside(p, chest, coreR), `${id} ${side} in torso`).toBe(false);
        }
      }
    }
  });

  it('feet stay on/above the floor and legs do not cross', () => {
    for (const id of POSE_IDS) {
      const rig = posed(id);
      for (const f of ['LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'] as const) {
        expect(pos(rig, f).y, `${id} ${f}`).toBeGreaterThan(-0.01);
      }
      expect(pos(rig, 'LeftFoot').x - pos(rig, 'RightFoot').x, id).toBeGreaterThan(rig.dims.limbRadius);
    }
  });

  it('sit lowers the hips so the feet reach the floor, for any leg length', () => {
    for (const legLength of [0.85, 1, 1.2]) {
      const rig = posed('sit', { ...DEFAULT_P, legLength });
      const foot = pos(rig, 'LeftFoot').y;
      expect(Math.abs(foot - rig.dims.ankleHeight), `legLength ${legLength}`).toBeLessThan(0.02);
    }
    expect(poseHipsOffset('stand').length()).toBe(0);
  });

  it('pose clips are one frame; with proportions a hips offset keys Hips.position', () => {
    for (const id of POSE_IDS) {
      const c = buildPoseClip(id, DEFAULT_P);
      expect(c.name).toBe(`pose_${id}`);
      for (const t of c.tracks) expect(t.times).toEqual(new Float32Array([0]));
    }
    const sit = buildPoseClip('sit', DEFAULT_P).tracks.find((t) => t.name === `${boneName('Hips')}.position`);
    expect(sit).toBeDefined();
    const rig = buildSkeleton(DEFAULT_P);
    expect(sit!.values[1]).toBeCloseTo(rig.bones.Hips.position.y + poseHipsOffset('sit', rig.dims).y, 5);
    expect(buildPoseClip('sit').tracks.some((t) => t.name.endsWith('.position'))).toBe(false);
  });
});
