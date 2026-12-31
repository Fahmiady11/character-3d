import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BONE_NAMES, BONE_PARENT, boneIdFromName, boneName, buildSkeleton, type BoneId } from '.';
import { createDefaultConfig, SOCKET_IDS } from '../config';

const EXPECTED = [
  'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase',
  'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase',
].map((n) => `mixamorig${n}`);
const FINGERS = (['Left', 'Right'] as const).flatMap((side) =>
  ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'].flatMap((f) => [1, 2, 3].map((j) => `mixamorig${side}Hand${f}${j}`)));

describe('rig', () => {
  const rig = buildSkeleton(createDefaultConfig().proportions);

  it('has exactly the Mixamo bone set: 22 body + 30 finger bones', () => {
    expect(rig.skeleton.bones).toHaveLength(52);
    expect(rig.skeleton.bones.map((b) => b.name).sort()).toEqual([...EXPECTED, ...FINGERS].sort());
    for (const n of FINGERS) expect(boneName(n.replace('mixamorig', '') as BoneId)).toBe(n);
  });

  it('finger joints sit at the v2 hand (rig_fingers.json) and chain thumb/finger 1->2->3', () => {
    const w = (id: BoneId) => new THREE.Vector3().setFromMatrixPosition(rig.bones[id].matrixWorld);
    // default rig = the Blender v2 data, e.g. LeftHandThumb1 at (0.30978, 0.54214, 0.02178) (Q59 hand x1.32)
    expect(w('LeftHandThumb1').distanceTo(new THREE.Vector3(0.30978, 0.54214, 0.02178))).toBeLessThan(1e-5);
    expect(w('RightHandIndex1').x).toBeCloseTo(-w('LeftHandIndex1').x, 6);
    for (const side of ['Left', 'Right'] as const) {
      for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
        expect(rig.bones[`${side}Hand${f}1` as BoneId].parent).toBe(rig.bones[`${side}Hand`]);
        expect(rig.bones[`${side}Hand${f}3` as BoneId].parent).toBe(rig.bones[`${side}Hand${f}2` as BoneId]);
        // fingers point away from the body
        expect(Math.sign(w(`${side}Hand${f}3` as BoneId).x)).toBe(side === 'Left' ? 1 : -1);
      }
    }
    expect(boneIdFromName('mixamorig:LeftHandPinky2')).toBe('LeftHandPinky2');
    expect(boneIdFromName('Bone')).toBeNull();
  });

  it('bone names are three.js-binding safe', () => {
    for (const b of rig.skeleton.bones) {
      expect(THREE.PropertyBinding.parseTrackName(`${b.name}.quaternion`).nodeName).toBe(b.name);
    }
  });

  it('hierarchy matches BONE_PARENT', () => {
    for (const id of BONE_NAMES) {
      const parent = BONE_PARENT[id];
      const bone = rig.bones[id];
      if (parent) expect(bone.parent?.name).toBe(boneName(parent));
      else expect(bone).toBe(rig.root);
      expect(rig.skeleton.bones[rig.boneIndex[id]]).toBe(bone);
    }
  });

  it('is ~1 m tall chibi with a big head and feet near the floor', () => {
    expect(rig.dims.totalHeight).toBeGreaterThan(0.9);
    expect(rig.dims.totalHeight).toBeLessThan(1.1);
    expect(rig.dims.headHeight / rig.dims.totalHeight).toBeGreaterThan(0.3);
    const foot = new THREE.Vector3().setFromMatrixPosition(rig.bones.LeftFoot.matrixWorld);
    expect(foot.y).toBeCloseTo(rig.dims.ankleHeight, 5);
    const leftHand = new THREE.Vector3().setFromMatrixPosition(rig.bones.LeftHand.matrixWorld);
    expect(leftHand.x).toBeGreaterThan(0); // left = +X
  });

  it('scales with proportions', () => {
    const tall = buildSkeleton({ ...createDefaultConfig().proportions, height: 1.2 });
    expect(tall.dims.totalHeight).toBeCloseTo(rig.dims.totalHeight * 1.2, 5);
  });

  it('provides all sockets on valid bones', () => {
    for (const id of SOCKET_IDS) {
      const s = rig.sockets[id];
      expect(s.id).toBe(id);
      expect(rig.skeleton.bones[s.boneIndex]).toBe(rig.bones[s.bone]);
    }
  });
});
