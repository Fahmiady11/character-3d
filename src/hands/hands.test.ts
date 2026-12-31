import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import '../parts';
import { GESTURE_IDS, NONE, createDefaultConfig, type CharacterConfig } from '../config';
import { buildCharacter } from '../build/buildCharacter';
import { boneName } from '../rig/bones';
import { GESTURE_QUATS, applyAutoGrip, applyHands, fingerBones, handShowcase, handheldSide } from './index';
// The exported runtime helper (plain JS, shipped next to the .glb).
import * as helper from '../../public/hand-pose-helper.js';

function withItem(c: CharacterConfig, preset: string, socket: 'hand_L' | 'hand_R' | 'back' = 'hand_R'): CharacterConfig {
  return { ...c, handheld: { ...c.handheld, preset, socket } };
}
const NO = { L: false, R: false };

describe('auto-grip (Q45c)', () => {
  const base = createDefaultConfig();

  it('handheldSide follows the item socket', () => {
    expect(handheldSide(base)).toBeNull();
    expect(handheldSide(withItem(base, 'mug'))).toBe('R');
    expect(handheldSide(withItem(base, 'mug', 'hand_L'))).toBe('L');
    expect(handheldSide(withItem(base, 'mug', 'back'))).toBeNull();
    expect(handheldSide(withItem(base, NONE))).toBeNull();
  });

  it('equipping grips that hand; moving the item moves the grip; removing relaxes', () => {
    const held = applyAutoGrip(base, withItem(base, 'mug'), NO);
    expect(held.hands.R.gesture).toBe('grip');
    expect(held.hands.L.gesture).toBe(base.hands.L.gesture);
    const moved = applyAutoGrip(held, withItem(held, 'mug', 'hand_L'), NO);
    expect(moved.hands).toEqual({ L: { gesture: 'grip' }, R: { gesture: 'relaxed' } });
    const removed = applyAutoGrip(moved, withItem(moved, NONE, 'hand_L'), NO);
    expect(removed.hands.L.gesture).toBe('relaxed');
  });

  it('respects a user override and leaves unrelated edits untouched', () => {
    const next = withItem(base, 'mug');
    expect(applyAutoGrip(base, next, { L: false, R: true })).toBe(next);
    const other = { ...base, skin: { color: '#000000' } };
    expect(applyAutoGrip(base, other, NO)).toBe(other);
    // Removing the item does not touch a hand the user set to something else.
    const pointing = { ...withItem(base, 'mug'), hands: { ...base.hands, R: { gesture: 'point' as const } } };
    expect(applyAutoGrip(pointing, withItem(pointing, NONE), NO).hands.R.gesture).toBe('point');
  });
});

describe('gesture layering over clips', () => {
  it('walk + right-hand peace: body keeps walking, fingers hold peace', () => {
    const config = { ...createDefaultConfig(), hands: { L: { gesture: 'relaxed' as const }, R: { gesture: 'peace' as const } } };
    const built = buildCharacter(config, { onMissingPreset: () => {} });
    const mixer = new THREE.AnimationMixer(built.root);
    mixer.clipAction(built.clips.find((c) => c.name === 'walk')!).play();
    const legQ: THREE.Quaternion[] = [];
    for (const t of [0.1, 0.6]) {
      built.skeleton.pose();
      mixer.setTime(t);
      applyHands(built.skeleton, config.hands);
      legQ.push(built.rig.bones.LeftUpLeg.quaternion.clone());
      for (const id of fingerBones('R')) {
        const q = new THREE.Quaternion(...GESTURE_QUATS.peace[id]);
        expect(built.rig.bones[id].quaternion.angleTo(q), id).toBeLessThan(0.01); // data rounded to 6 dp
      }
    }
    expect(legQ[0]!.angleTo(legQ[1]!)).toBeGreaterThan(0.1); // the walk is still animating
  });

  it('showcase poses exist for every gesture and side', () => {
    for (const g of GESTURE_IDS) for (const s of ['L', 'R'] as const) {
      const sc = handShowcase(s, g);
      expect(Object.keys(sc.pose).length).toBeGreaterThan(0);
      expect(Math.sign(sc.view[0])).toBe(s === 'L' ? 1 : -1);
    }
  });
});

describe('hand-pose-helper.js (export)', () => {
  it('carries exactly the gesture data of src/hands', () => {
    expect(helper.listGestures()).toEqual([...GESTURE_IDS]);
    for (const g of GESTURE_IDS) {
      for (const [id, q] of Object.entries(GESTURE_QUATS[g])) {
        const h = (helper.GESTURES as Record<string, Record<string, number[]>>)[g]![id]!;
        h.forEach((v, i) => expect(v).toBeCloseTo(q[i]!, 6));
      }
    }
  });

  it('setHandPose + update(model) keep the gesture on top of a playing clip', () => {
    const built = buildCharacter(createDefaultConfig(), { onMissingPreset: () => {} });
    const model = built.root;
    const mixer = new THREE.AnimationMixer(model);
    mixer.clipAction(built.clips.find((c) => c.name === 'wave')!).play();
    expect(helper.setHandPose(model, 'R', 'thumbs_up')).toBe(15);
    expect(helper.getHandPose(model, 'R')).toBe('thumbs_up');
    const thumb = model.getObjectByName(boneName('RightHandThumb1'))!;
    thumb.quaternion.identity(); // something else (e.g. a clip) disturbed the fingers
    mixer.update(0.3);
    helper.update(model);
    expect(thumb.quaternion.angleTo(new THREE.Quaternion(...GESTURE_QUATS.thumbs_up.RightHandThumb1))).toBeLessThan(0.01);
    // weight blends from the rest hand, deterministically (re-applying does not creep to 1)
    helper.setHandPose(model, 'R', 'fist', { weight: 0.5 });
    const once = model.getObjectByName(boneName('RightHandIndex1'))!.quaternion.clone();
    helper.update(model);
    helper.update(model);
    expect(model.getObjectByName(boneName('RightHandIndex1'))!.quaternion.angleTo(once)).toBeLessThan(1e-6);
    expect(() => helper.setHandPose(model, 'X' as 'L', 'fist')).toThrow();
    expect(() => helper.setHandPose(model, 'L', 'nope')).toThrow();
    helper.setHandPose(model, 'R', null);
    expect(helper.getHandPose(model, 'R')).toBeNull();
  });
});
