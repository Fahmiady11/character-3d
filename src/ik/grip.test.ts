/**
 * Hand-to-prop grips (Q68c) with synthetic parts (no shipped part has grip sockets yet): template parsing,
 * palm-grip placement at build time, and two-handed reach IK — plus the custom pose (Q68b) pipeline + export.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import '../parts';
import { registerPreset } from '../parts/registry';
import { MaterialFactory } from '../parts/materials';
import { readGrips, getDefaultRig, type PartTemplate } from '../parts/glb/template';
import { buildFromTemplate } from '../parts/glb/build';
import { createDefaultConfig, type AccessorySelection } from '../config';
import { buildCharacter } from '../build/buildCharacter';
import { buildSkeleton } from '../rig/skeleton';
import { BONE_INDEX } from '../rig/bones';
import { exportClips } from '../export/clips';
import { applyGripIK, collectGripTargets, gripWorld, type GripSocket } from './grip';
import { buildCustomPoseClip, effectorPositions, poseFrame } from './pose';
import { sampleClip } from './ground';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** A 1-triangle skinned template bound 100 % to `bone`, centred at `at`. */
function tinyTemplate(bone: keyof typeof BONE_INDEX, at: THREE.Vector3, grips: PartTemplate['grips']): PartTemplate {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([at.x, at.y, at.z, at.x + 0.01, at.y, at.z, at.x, at.y + 0.01, at.z], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Array(12).fill(0).map((_, i) => (i % 4 === 0 ? BONE_INDEX[bone] : 0)), 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array(12).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
  g.setIndex([0, 1, 2]);
  return { meshes: [{ name: 'prop', region: 'main', color: new THREE.Color('#888'), geometry: g, morphNames: [] }], grips };
}

describe('grip sockets: template contract', () => {
  it('readGrips finds cb_grip / cb_grip_L / cb_grip_R nodes (incl. .001 suffix and extras) at their world position', () => {
    const scene = new THREE.Group();
    const a = new THREE.Object3D(); a.name = 'cb_grip'; a.position.set(0.1, 0.2, 0.3);
    const holder = new THREE.Group(); holder.position.set(0, 1, 0);
    const b = new THREE.Object3D(); b.name = 'cb_grip_L.001'; b.position.set(0, 0.5, 0); holder.add(b);
    const c = new THREE.Object3D(); c.userData.cb_grip = 'R'; c.position.set(-0.2, 0, 0);
    const junk = new THREE.Object3D(); junk.name = 'cb_gripper';
    scene.add(a, holder, c, junk);
    const grips = readGrips(scene);
    expect(grips.map((g) => g.name).sort()).toEqual(['cb_grip', 'cb_grip_L', 'cb_grip_R']);
    expect(grips.find((g) => g.name === 'cb_grip_L')!.pos.toArray()).toEqual([0, 1.5, 0]);
  });

  it('handheld cb_grip is moved onto the holding hand socket; secondary grips ride the socket bone', () => {
    const rig0 = getDefaultRig();
    const hand = rig0.bones.RightHand.getWorldPosition(V(0, 0, 0));
    const palmGrip = hand.clone().add(V(-0.06, -0.08, 0.02)); // authored somewhere along the handle
    const tpl = tinyTemplate('RightHand', palmGrip, [
      { name: 'cb_grip', pos: palmGrip.clone() },
      { name: 'cb_grip_L', pos: palmGrip.clone().add(V(0, -0.15, 0.05)) },
    ]);
    const config = createDefaultConfig();
    config.proportions.armLength = 1.1;
    const rig = buildSkeleton(config.proportions);
    const params: AccessorySelection = { ...config.handheld, preset: 'x', socket: 'hand_R' };
    const ctx = { rig, config, materials: new MaterialFactory() };
    const [mesh] = buildFromTemplate(ctx, 'handheld', params, tpl);
    const grips = mesh!.userData.cbGrips as GripSocket[];
    const socket = new THREE.Vector3().setFromMatrixPosition(rig.sockets.hand_R.matrix);
    const palm = grips.find((g) => g.name === 'cb_grip')!;
    expect(palm.bone).toBe(BONE_INDEX.RightHand);
    expect(V(...palm.offset).distanceTo(socket)).toBeLessThan(1e-6); // palm grip == hand socket
    const sec = grips.find((g) => g.name === 'cb_grip_L')!;
    expect(V(...sec.offset).sub(V(...palm.offset)).distanceTo(V(0, -0.15, 0.05))).toBeLessThan(1e-6);
    // the geometry moved with it
    const p0 = V(...(mesh!.geometry.getAttribute('position').array.slice(0, 3) as unknown as [number, number, number]));
    expect(p0.distanceTo(rig.bones.RightHand.getWorldPosition(V(0, 0, 0)).add(socket))).toBeLessThan(1e-6);
  });
});

describe('grip IK (two-handed props, back straps)', () => {
  registerPreset({
    id: 'test-staff', label: 'Test staff', slot: 'handheld', source: 'procedural', hidden: true,
    build(ctx) {
      const tpl = tinyTemplate('RightHand', ctx.rig.bones.RightHand.getWorldPosition(V(0, 0, 0)), []);
      const [m] = buildFromTemplate(ctx, 'handheld', ctx.config.handheld, tpl);
      // second grip 20 cm below / in front of the right hand, on the staff
      m!.userData.cbGrips = [{ name: 'cb_grip_L', bone: BONE_INDEX.RightHand, offset: [-0.02, -0.2, 0.12] }] satisfies GripSocket[];
      return [m!];
    },
  });
  registerPreset({
    id: 'test-pack', label: 'Test pack', slot: 'back', source: 'procedural', hidden: true,
    build(ctx) {
      const tpl = tinyTemplate('Spine2', ctx.rig.bones.Spine2.getWorldPosition(V(0, 0, 0)), []);
      const [m] = buildFromTemplate(ctx, 'back', ctx.config.back, tpl);
      m!.userData.cbGrips = [
        { name: 'cb_grip_L', bone: BONE_INDEX.Spine2, offset: [0.07, 0.02, 0.1] },
        { name: 'cb_grip_R', bone: BONE_INDEX.Spine2, offset: [-0.07, 0.02, 0.1] },
      ] satisfies GripSocket[];
      return [m!];
    },
  });

  it('the free hand reaches the staff grip (palm on it), the holding hand is left alone', () => {
    const config = createDefaultConfig();
    config.handheld = { ...config.handheld, preset: 'test-staff', socket: 'hand_R' };
    const built = buildCharacter(config, { onMissingPreset: () => {} });
    // chibi arms are short (~19 cm): author the staff's second grip where the left hand can reach it in the
    // stand pose — in front of the belly — expressed in the right hand's frame like a real prop
    poseFrame(built.rig, { mode: 'pose', pose: 'stand' });
    const rh = built.rig.bones.RightHand;
    rh.updateWorldMatrix(true, false);
    const local = V(0.05, 0.52, 0.1).applyMatrix4(rh.matrixWorld.clone().invert());
    const staff = built.meshes.find((m) => m.userData.slot === 'handheld')!;
    staff.userData.cbGrips = [{ name: 'cb_grip_L', bone: BONE_INDEX.RightHand, offset: local.toArray() }];
    const targets = collectGripTargets(built.meshes, config);
    expect(targets.map((t) => t.side)).toEqual(['L']);
    const handR = rh.getWorldPosition(V(0, 0, 0));
    poseFrame(built.rig, { mode: 'pose', pose: 'stand', grips: targets });
    expect(rh.getWorldPosition(V(0, 0, 0)).distanceTo(handR)).toBeLessThan(1e-9);
    const goal = gripWorld(built.rig, targets[0]!);
    const hand = built.rig.bones.LeftHand;
    hand.updateWorldMatrix(true, false);
    const palm = new THREE.Vector3().setFromMatrixPosition(built.rig.sockets.hand_L.matrix).applyMatrix4(hand.matrixWorld);
    expect(palm.distanceTo(goal)).toBeLessThan(1e-4);
  });

  it('back-item strap grips pull both hands; no grips → no change', () => {
    const config = createDefaultConfig();
    config.back = { ...config.back, preset: 'test-pack' };
    const built = buildCharacter(config, { onMissingPreset: () => {} });
    const targets = collectGripTargets(built.meshes, config);
    expect(targets.map((t) => t.side).sort()).toEqual(['L', 'R']);
    poseFrame(built.rig, { mode: 'pose', pose: 'stand' });
    expect(applyGripIK(built.rig, targets)).toBe(2);
    for (const t of targets) {
      const hand = built.rig.bones[t.side === 'L' ? 'LeftHand' : 'RightHand'];
      hand.updateWorldMatrix(true, false);
      const palm = new THREE.Vector3().setFromMatrixPosition(built.rig.sockets[t.side === 'L' ? 'hand_L' : 'hand_R'].matrix).applyMatrix4(hand.matrixWorld);
      expect(palm.distanceTo(gripWorld(built.rig, t)), t.side).toBeLessThan(1e-4);
    }
    expect(collectGripTargets(buildCharacter(createDefaultConfig()).meshes, createDefaultConfig())).toEqual([]);
  });
});

describe('custom pose (Q68b)', () => {
  it('dragged effectors land at base + offset; untouched limbs keep the preset; exported as pose_custom', () => {
    const config = createDefaultConfig();
    config.pose = { preset: 'stand', ik: { hand_R: [0.05, 0.2, 0.12], foot_L: [0, 0.06, 0.05] } };
    const rig = buildSkeleton(config.proportions);
    const base = poseFrame(rig, { mode: 'pose', pose: 'stand', ik: config.pose.ik });
    const now = effectorPositions(rig);
    expect(now.hand_R.distanceTo(base.hand_R.clone().add(V(0.05, 0.2, 0.12)))).toBeLessThan(1e-5);
    expect(now.foot_L.distanceTo(base.foot_L.clone().add(V(0, 0.06, 0.05)))).toBeLessThan(1e-5);
    expect(now.hand_L.distanceTo(base.hand_L)).toBeLessThan(1e-9);

    const clip = buildCustomPoseClip(config);
    expect(clip.name).toBe('pose_custom');
    const rig2 = buildSkeleton(config.proportions);
    rig2.skeleton.pose();
    sampleClip(clip, 0, (n) => rig2.skeleton.getBoneByName(n));
    expect(effectorPositions(rig2).hand_R.distanceTo(now.hand_R)).toBeLessThan(1e-5);

    const built = buildCharacter(config, { onMissingPreset: () => {} });
    const names = exportClips(built.clips, config).map((c) => c.name);
    expect(names).toContain('pose_custom');
    expect(names).toContain('pose_stand');
    expect(exportClips(built.clips, createDefaultConfig()).map((c) => c.name)).not.toContain('pose_custom');
  });
});
