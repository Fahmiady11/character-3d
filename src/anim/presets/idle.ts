import * as THREE from 'three';
import type { AnimPreset } from '../types';
import { deg, posTrack, rotTrack } from '../util';

/** Relaxed breathing idle: arms down from T-pose, gentle sway. 2 s loop. */
export const idle: AnimPreset = {
  id: 'idle',
  label: 'Idle',
  loop: true,
  buildClip(rig) {
    const t = [0, 1, 2];
    const bob = rig.dims.scale * 0.006;
    const tracks = [
      posTrack(rig, 'Hips', t, [[0, 0, 0], [0, -bob, 0], [0, 0, 0]]),
      rotTrack('Spine1', t, [[deg(1), 0, 0], [deg(-1.5), 0, 0], [deg(1), 0, 0]]),
      rotTrack('Head', t, [[0, 0, deg(-2)], [deg(2), 0, deg(2)], [0, 0, deg(-2)]]),
      rotTrack('LeftArm', t, [[0, 0, deg(-72)], [0, 0, deg(-69)], [0, 0, deg(-72)]]),
      rotTrack('RightArm', t, [[0, 0, deg(72)], [0, 0, deg(69)], [0, 0, deg(72)]]),
      rotTrack('LeftForeArm', t, [[0, deg(-10), 0], [0, deg(-14), 0], [0, deg(-10), 0]]),
      rotTrack('RightForeArm', t, [[0, deg(10), 0], [0, deg(14), 0], [0, deg(10), 0]]),
    ];
    return new THREE.AnimationClip('idle', 2, tracks);
  },
};
