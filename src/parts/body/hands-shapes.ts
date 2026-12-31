import { registerPreset } from '../registry';
import { rigidBind } from '../rigidBind';
import { merge, sphere, SIDES } from '../geometry';
import { skinMaterial } from './common';

/** Extra hand presets (Hand bone space, +x points away from the body for the left hand). */

registerPreset({
  id: 'ball',
  label: 'Ball',
  slot: 'hands',
  source: 'procedural',
  build(ctx, params) {
    const { dims: d, skeleton, boneIndex } = ctx.rig;
    const mat = skinMaterial(ctx, params);
    return SIDES.map(({ side, sign }) => {
      const g = sphere(d.handSize * 0.48, 8, 6);
      g.translate(sign * d.handSize * 0.5, 0, 0);
      return rigidBind(g, boneIndex[`${side}Hand`], skeleton, mat, `hand_${side}`);
    });
  },
});

/** Mitten with three toe bumps on the tip. */
registerPreset({
  id: 'paw',
  label: 'Paw',
  slot: 'hands',
  source: 'procedural',
  build(ctx, params) {
    const { dims: d, skeleton, boneIndex } = ctx.rig;
    const mat = skinMaterial(ctx, params);
    const hs = d.handSize;
    return SIDES.map(({ side, sign }) => {
      const palm = sphere(hs * 0.42, 8, 6);
      palm.scale(1.05, 0.85, 1);
      palm.translate(sign * hs * 0.4, 0, 0);
      const toes = [-1, 0, 1].map((k) => {
        const t = sphere(hs * 0.16, 5, 4);
        t.translate(sign * hs * (0.82 - Math.abs(k) * 0.06), 0, k * hs * 0.24);
        return t;
      });
      return rigidBind(merge([palm, ...toes]), boneIndex[`${side}Hand`], skeleton, mat, `hand_${side}`);
    });
  },
});
