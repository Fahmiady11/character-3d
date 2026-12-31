import { registerPreset } from '../registry';
import { rigidBind } from '../rigidBind';
import { box, sphere, merge, SIDES } from '../geometry';
import { skinMaterial } from './common';

/** Extra foot presets. Stay inside the `basic` foot's footprint so shoes cover them. */

registerPreset({
  id: 'round',
  label: 'Round',
  slot: 'feet',
  source: 'procedural',
  build(ctx, params) {
    const { dims: d, skeleton, boneIndex } = ctx.rig;
    const mat = skinMaterial(ctx, params);
    return SIDES.map(({ side }) => {
      const h = d.ankleHeight;
      const blob = sphere(0.5, 8, 5);
      blob.scale(d.footWidth, h * 1.1, d.footLength * 0.95);
      blob.translate(0, -h * 0.5, d.footLength * 0.2);
      const ankle = sphere(d.limbRadius, 6, 4);
      return rigidBind(merge([blob, ankle]), boneIndex[`${side}Foot`], skeleton, mat, `foot_${side}`);
    });
  },
});

registerPreset({
  id: 'block',
  label: 'Block',
  slot: 'feet',
  source: 'procedural',
  build(ctx, params) {
    const { dims: d, skeleton, boneIndex } = ctx.rig;
    const mat = skinMaterial(ctx, params);
    return SIDES.map(({ side }) => {
      const h = d.ankleHeight;
      const b = box(d.footWidth * 0.95, h, d.footLength * 0.85);
      b.translate(0, -h / 2, d.footLength * 0.22);
      const ankle = sphere(d.limbRadius, 6, 4);
      return rigidBind(merge([b, ankle]), boneIndex[`${side}Foot`], skeleton, mat, `foot_${side}`);
    });
  },
});
