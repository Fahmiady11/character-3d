import * as THREE from 'three';
import type { AnimPreset } from '../types';
import { deg, posTrack } from '../util';
import { TAU, cycleTimes, rot, sample } from './cycle';

/** Chibi run, 0.6 s loop: forward lean, big swings, bent elbows, bouncy hips. */
export const run: AnimPreset = {
  id: 'run',
  label: 'Run',
  loop: true,
  buildClip(rig) {
    const N = 8;
    const t = cycleTimes(0.6, N);
    const bob = rig.dims.scale * 0.04;
    const s = (p: number, ph = 0) => Math.sin(TAU * (p + ph));
    const knee = (p: number, ph: number) => Math.max(0, Math.sin(TAU * (p + ph) + 1.0));
    const tracks = [
      posTrack(rig, 'Hips', t, sample(N, (p) => [0, bob * (Math.abs(Math.cos(TAU * p)) - 1), 0])),
      rot('Hips', t, N, (p) => [deg(-10), deg(8) * s(p), deg(3) * s(p)]),
      rot('Spine1', t, N, (p) => [deg(-6), deg(-12) * s(p), 0]),
      rot('Head', t, N, (p) => [deg(12), deg(4) * s(p), 0]),
      rot('LeftUpLeg', t, N, (p) => [deg(-50) * s(p), 0, 0]),
      rot('RightUpLeg', t, N, (p) => [deg(-50) * s(p, 0.5), 0, 0]),
      rot('LeftLeg', t, N, (p) => [deg(95) * knee(p, 0), 0, 0]),
      rot('RightLeg', t, N, (p) => [deg(95) * knee(p, 0.5), 0, 0]),
      rot('LeftArm', t, N, (p) => [deg(45) * s(p), 0, deg(-72)]),
      rot('RightArm', t, N, (p) => [deg(45) * s(p, 0.5), 0, deg(72)]),
      rot('LeftForeArm', t, N, () => [0, deg(-75), 0]),
      rot('RightForeArm', t, N, () => [0, deg(75), 0]),
    ];
    return new THREE.AnimationClip('run', 0.6, tracks);
  },
};
