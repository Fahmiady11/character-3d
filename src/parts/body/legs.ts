import * as THREE from 'three';
import { registerPreset } from '../registry';
import { rigidBind } from '../rigidBind';
import { limb, sphere, SIDES } from '../geometry';
import { skinMaterial } from './common';

/** Placeholder legs: upper/lower capsules + hip/knee joint spheres. */
registerPreset({
  id: 'basic',
  label: 'Basic',
  slot: 'legs',
  source: 'procedural',
  build(ctx, params) {
    const { dims: d, skeleton, boneIndex } = ctx.rig;
    const mat = skinMaterial(ctx, params);
    const r = d.limbRadius * 1.15;
    const down = new THREE.Vector3(0, -1, 0);
    return SIDES.flatMap(({ side }) => [
      rigidBind(limb(r, d.upperLeg, down), boneIndex[`${side}UpLeg`], skeleton, mat, `leg_upper_${side}`),
      rigidBind(sphere(r * 1.1, 7, 5), boneIndex[`${side}UpLeg`], skeleton, mat, `leg_hip_${side}`),
      rigidBind(limb(r * 0.92, d.lowerLeg, down), boneIndex[`${side}Leg`], skeleton, mat, `leg_lower_${side}`),
      rigidBind(sphere(r, 7, 5), boneIndex[`${side}Leg`], skeleton, mat, `leg_knee_${side}`),
    ]);
  },
});
