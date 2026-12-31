import * as THREE from 'three';
import type { AnimPreset } from '../types';
import { deg, posTrack, rotTrack } from '../util';

/** Jump loop, 1.2 s: anticipation squash, launch, tucked air time, landing squash, recover. */
export const jump: AnimPreset = {
  id: 'jump',
  label: 'Jump',
  loop: true,
  airborne: [[0.46, 0.98]], // after push-off (0.45) until the landing squash (1.0)
  buildClip(rig) {
    const t = [0, 0.3, 0.45, 0.65, 0.85, 1.0, 1.2];
    const d = rig.dims;
    const crouch = d.upperLeg * 0.45;
    const air = d.scale * 0.22;
    // keys: stand, squash, push-off, apex, falling, landing squash, stand
    const hipsY = [0, -crouch, d.scale * 0.03, air, air * 0.4, -crouch * 0.8, 0];
    const up = [0, deg(-50), deg(-10), deg(-20), deg(-15), deg(-45), 0]; // thigh forward (neg x)
    const kn = [0, deg(95), deg(10), deg(60), deg(40), deg(90), 0];
    const arm = [deg(0), deg(20), deg(-150), deg(-150), deg(-100), deg(25), deg(0)];
    const lean = [0, deg(15), deg(-5), deg(-5), deg(0), deg(15), 0];
    const armZ = (side: 1 | -1) => arm.map((a) => [a, 0, side * deg(72 - (Math.abs(a) > deg(90) ? 25 : 0))] as [number, number, number]);
    const tracks = [
      posTrack(rig, 'Hips', t, hipsY.map((y) => [0, y, 0] as [number, number, number])),
      rotTrack('Spine1', t, lean.map((x) => [x, 0, 0] as [number, number, number])),
      rotTrack('Head', t, lean.map((x) => [-x * 0.8, 0, 0] as [number, number, number])),
      rotTrack('LeftUpLeg', t, up.map((x) => [x, 0, 0] as [number, number, number])),
      rotTrack('RightUpLeg', t, up.map((x) => [x, 0, 0] as [number, number, number])),
      rotTrack('LeftLeg', t, kn.map((x) => [x, 0, 0] as [number, number, number])),
      rotTrack('RightLeg', t, kn.map((x) => [x, 0, 0] as [number, number, number])),
      rotTrack('LeftArm', t, armZ(-1).map(([x, y, z]) => [x, y, z] as [number, number, number])),
      rotTrack('RightArm', t, armZ(1)),
      rotTrack('LeftForeArm', t, t.map(() => [0, deg(-15), 0] as [number, number, number])),
      rotTrack('RightForeArm', t, t.map(() => [0, deg(15), 0] as [number, number, number])),
    ];
    return new THREE.AnimationClip('jump', 1.2, tracks);
  },
};
