import { registerPreset } from '../registry';
import { rigidBind } from '../rigidBind';
import { sphere, SIDES } from '../geometry';
import { skinMaterial } from './common';

/** Placeholder mitten hands: squashed ball on the Hand bone. */
registerPreset({
  id: 'mitten',
  label: 'Mitten',
  slot: 'hands',
  source: 'procedural',
  build(ctx, params) {
    const { dims: d, skeleton, boneIndex } = ctx.rig;
    const mat = skinMaterial(ctx, params);
    return SIDES.map(({ side, sign }) => {
      const g = sphere(d.handSize / 2, 8, 6);
      g.scale(1.1, 0.8, 1);
      g.translate(sign * d.handSize * 0.45, 0, 0);
      return rigidBind(g, boneIndex[`${side}Hand`], skeleton, mat, `hand_${side}`);
    });
  },
});
