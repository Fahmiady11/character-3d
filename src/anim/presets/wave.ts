import * as THREE from 'three';
import type { AnimPreset } from '../types';
import { deg, posTrack } from '../util';
import { TAU, cycleTimes, rot, sample } from './cycle';

/** Friendly wave, 1.2 s loop: right arm raised, forearm swings side to side. */
export const wave: AnimPreset = {
  id: 'wave',
  label: 'Wave',
  loop: true,
  buildClip(rig) {
    const N = 8;
    const t = cycleTimes(1.2, N);
    const s = (p: number) => Math.sin(TAU * p);
    const tracks = [
      posTrack(rig, 'Hips', t, sample(N, (p) => [0, -rig.dims.scale * 0.006 * (1 - Math.cos(TAU * p)), 0])),
      rot('Spine1', t, N, (p) => [0, deg(-3), deg(2) * s(p)]),
      rot('Head', t, N, (p) => [0, 0, deg(5) + deg(2) * s(p)]),
      rot('LeftArm', t, N, () => [0, 0, deg(-72)]),
      rot('LeftForeArm', t, N, () => [0, deg(-10), 0]),
      rot('RightArm', t, N, () => [0, deg(-10), deg(-55)]),
      rot('RightForeArm', t, N, (p) => [0, deg(30), deg(-35) + deg(25) * s(p)]),
      rot('RightHand', t, N, (p) => [0, 0, deg(10) * s(p + 0.15)]),
    ];
    return new THREE.AnimationClip('wave', 1.2, tracks);
  },
};
