import * as THREE from 'three';
import type { AnimPreset } from '../types';
import { deg, posTrack } from '../util';
import { TAU, cycleTimes, rot, sample } from './cycle';
import { poseBones, poseEuler, poseHipsOffset } from '../../pose';

/**
 * Seated idle, 2 s loop, built ON the fitted `sit` pose preset (src/pose): the same legs, hips offset and
 * palms-down hands resting on the thighs, including the per-body fit deltas (ctx.fit), so clip and pose never
 * drift apart (the clip used to carry its own older arm keys with the hands floating in front of the thighs).
 * Breathing is a small hips bob (moves the seated body and thighs rigidly, so the hands stay on the thighs) plus
 * a slow head nod/turn; the spine and arms stay at the fitted pose. Locked by src/anim/sitClip.test.ts.
 */
export const sit: AnimPreset = {
  id: 'sit',
  label: 'Sit',
  loop: true,
  buildClip(rig, ctx) {
    const N = 4;
    const t = cycleTimes(2, N);
    const fit = ctx?.fit ?? {};
    const off = poseHipsOffset('sit', rig.dims);
    const b = (p: number) => 0.5 - 0.5 * Math.cos(TAU * p);
    const r = (e: number[]) => e.map((x) => deg(x)) as [number, number, number];
    const tracks: THREE.KeyframeTrack[] = [
      posTrack(rig, 'Hips', t, sample(N, (p) => [off.x, off.y - rig.dims.scale * 0.002 * b(p), off.z])),
    ];
    for (const bone of poseBones('sit')) {
      const e = poseEuler('sit', bone, fit) ?? [0, 0, 0];
      if (bone === 'Head') tracks.push(rot('Head', t, N, (p) => { const h = r(e); return [h[0] + deg(2) * b(p), h[1] + deg(3) * Math.sin(TAU * p), h[2]]; }));
      else tracks.push(rot(bone, t, N, () => r(e)));
    }
    return new THREE.AnimationClip('sit', 2, tracks);
  },
};
