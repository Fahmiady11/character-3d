import { registerPreset } from '../registry';
import { rigidBind } from '../rigidBind';
import { box, sphere, merge, SIDES } from '../geometry';
import { skinMaterial } from './common';

/** Placeholder feet: rounded block on the Foot bone, sole on the floor. */
registerPreset({
  id: 'basic',
  label: 'Basic',
  slot: 'feet',
  source: 'procedural',
  build(ctx, params) {
    const { dims: d, skeleton, boneIndex } = ctx.rig;
    const mat = skinMaterial(ctx, params);
    return SIDES.map(({ side }) => {
      const h = d.ankleHeight;
      const sole = box(d.footWidth, h, d.footLength * 0.7);
      sole.translate(0, -h / 2, d.footLength * 0.15);
      const toe = sphere(d.footWidth / 2, 7, 4);
      toe.scale(1, h / d.footWidth * 1.6, 1);
      toe.translate(0, -h / 2, d.footLength * 0.5);
      const ankle = sphere(d.limbRadius, 6, 4);
      return rigidBind(merge([sole, toe, ankle]), boneIndex[`${side}Foot`], skeleton, mat, `foot_${side}`);
    });
  },
});
