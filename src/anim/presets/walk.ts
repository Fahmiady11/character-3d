import * as THREE from 'three';
import type { AnimPreset } from '../types';
import { deg, posTrack } from '../util';
import { TAU, cycleTimes, rot, sample } from './cycle';

/** Chibi walk, 1 s loop: arms swing opposite legs, hips bob twice per cycle. */
export const walk: AnimPreset = {
  id: 'walk',
  label: 'Walk',
  loop: true,
  buildClip(rig) {
    const N = 8;
    const t = cycleTimes(1, N);
    const bob = rig.dims.scale * 0.02;
    const s = (p: number, ph = 0) => Math.sin(TAU * (p + ph));
    const knee = (p: number, ph: number) => Math.max(0, Math.sin(TAU * (p + ph) + 1.2)) ;
    const tracks = [
      posTrack(rig, 'Hips', t, sample(N, (p) => [0, -bob * Math.abs(Math.cos(TAU * p)) , 0])),
      rot('Hips', t, N, (p) => [deg(3), deg(6) * s(p), deg(3) * s(p)]),
      rot('Spine1', t, N, (p) => [deg(4), deg(-8) * s(p), 0]),
      rot('Head', t, N, (p) => [deg(-2), deg(3) * s(p), 0]),
      rot('LeftUpLeg', t, N, (p) => [deg(-32) * s(p), 0, 0]),
      rot('RightUpLeg', t, N, (p) => [deg(-32) * s(p, 0.5), 0, 0]),
      rot('LeftLeg', t, N, (p) => [deg(55) * knee(p, 0.0), 0, 0]),
      rot('RightLeg', t, N, (p) => [deg(55) * knee(p, 0.5), 0, 0]),
      rot('LeftArm', t, N, (p) => [deg(28) * s(p), 0, deg(-72)]),
      rot('RightArm', t, N, (p) => [deg(28) * s(p, 0.5), 0, deg(72)]),
      rot('LeftForeArm', t, N, () => [0, deg(-22), 0]),
      rot('RightForeArm', t, N, () => [0, deg(22), 0]),
    ];
    return new THREE.AnimationClip('walk', 1, tracks);
  },
};
