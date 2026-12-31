import * as THREE from 'three';
import { registerPreset } from '../registry';
import { rigidBind } from '../rigidBind';
import { limb, sphere, SIDES } from '../geometry';
import { skinMaterial } from './common';

/** Placeholder arms: upper/fore capsules + shoulder/elbow joint spheres. */
registerPreset({
  id: 'basic',
  label: 'Basic',
  slot: 'arms',
  source: 'procedural',
  build(ctx, params) {
    const { dims: d, skeleton, boneIndex } = ctx.rig;
    const mat = skinMaterial(ctx, params);
    const r = d.limbRadius;
    return SIDES.flatMap(({ side, sign }) => {
      const dir = new THREE.Vector3(sign, 0, 0);
      const upper = limb(r, d.upperArm, dir);
      const fore = limb(r * 0.9, d.foreArm, dir);
      const shoulder = sphere(r * 1.15, 7, 5);
      const elbow = sphere(r * 0.98, 7, 5);
      return [
        rigidBind(upper, boneIndex[`${side}Arm`], skeleton, mat, `arm_upper_${side}`),
        rigidBind(shoulder, boneIndex[`${side}Arm`], skeleton, mat, `arm_shoulder_${side}`),
        rigidBind(fore, boneIndex[`${side}ForeArm`], skeleton, mat, `arm_fore_${side}`),
        rigidBind(elbow, boneIndex[`${side}ForeArm`], skeleton, mat, `arm_elbow_${side}`),
      ];
    });
  },
});
