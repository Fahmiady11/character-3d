import * as THREE from 'three';
import type { AnimPreset } from '../types';
import { deg, posTrack } from '../util';
import { TAU, cycleTimes, rot, sample } from './cycle';

/** Bouncy chibi dance, 1 s loop (2 bounces): knee bounce, hip sway, arms pumping up and out. */
export const dance: AnimPreset = {
  id: 'dance',
  label: 'Dance',
  loop: true,
  buildClip(rig) {
    const N = 8;
    const t = cycleTimes(1, N);
    const sc = rig.dims.scale;
    const s = (p: number, f = 1, ph = 0) => Math.sin(TAU * (p * f + ph));
    const tracks = [
      posTrack(rig, 'Hips', t, sample(N, (p) => [sc * 0.02 * s(p), -sc * 0.03 * (0.5 - 0.5 * s(p, 2, 0.25)), 0])),
      rot('Hips', t, N, (p) => [0, deg(12) * s(p), deg(8) * s(p)]),
      rot('Spine1', t, N, (p) => [deg(4), deg(-14) * s(p), deg(-6) * s(p)]),
      rot('Head', t, N, (p) => [deg(3) * s(p, 2), deg(8) * s(p), deg(10) * s(p)]),
      rot('LeftUpLeg', t, N, (p) => [deg(-12) - deg(12) * s(p, 2, 0.25), 0, 0]),
      rot('RightUpLeg', t, N, (p) => [deg(-12) - deg(12) * s(p, 2, 0.25), 0, 0]),
      rot('LeftLeg', t, N, (p) => [deg(25) + deg(25) * s(p, 2, 0.25), 0, 0]),
      rot('RightLeg', t, N, (p) => [deg(25) + deg(25) * s(p, 2, 0.25), 0, 0]),
      rot('LeftArm', t, N, (p) => [deg(-10) * s(p, 2), 0, deg(-100) + deg(35) * s(p, 2, 0.25)]),
      rot('RightArm', t, N, (p) => [deg(-10) * s(p, 2), 0, deg(100) - deg(35) * s(p, 2, 0.75)]),
      rot('LeftForeArm', t, N, (p) => [0, deg(-35) - deg(20) * s(p, 2, 0.25), 0]),
      rot('RightForeArm', t, N, (p) => [0, deg(35) + deg(20) * s(p, 2, 0.75), 0]),
    ];
    return new THREE.AnimationClip('dance', 1, tracks);
  },
};
