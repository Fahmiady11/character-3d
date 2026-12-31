import { registerPreset } from '../registry';
import { box, cylinder, merge, sphere, SIDES } from '../geometry';
import { bind, cloth } from './common';
import type { PartContext } from '../types';

/** Shoes slot (colors[0] = main, colors[1] = sole/accent). Foot shell on the Foot bone (sole plane at y=-ankleHeight). */

const G = 0.006;

function upper(ctx: PartContext, topY: number, botFrac: number) {
  const d = ctx.rig.dims;
  const h = d.ankleHeight;
  const bottom = -h * botFrac;
  const body = box(d.footWidth + 2 * G, topY - bottom, d.footLength * 0.7 + 2 * G);
  body.translate(0, (topY + bottom) / 2, d.footLength * 0.15);
  const toe = sphere(d.footWidth / 2 + G, 7, 4);
  toe.scale(1, (h * 0.8 + G) / (d.footWidth / 2 + G), 1);
  toe.translate(0, -h / 2, d.footLength * 0.5);
  return merge([body, toe]);
}

function sole(ctx: PartContext, thickness: number) {
  const d = ctx.rig.dims;
  const h = d.ankleHeight;
  const b = box(d.footWidth + 2 * G + 0.004, thickness, d.footLength * 0.7 + 2 * G + 0.004);
  b.translate(0, -h + thickness / 2, d.footLength * 0.15);
  const toe = sphere(d.footWidth / 2 + G + 0.002, 7, 3);
  toe.scale(1, thickness / (d.footWidth + 2 * G), 1);
  toe.translate(0, -h + thickness / 2, d.footLength * 0.5);
  return merge([b, toe]);
}

registerPreset({
  id: 'sneakers',
  label: 'Sneakers',
  slot: 'shoes',
  source: 'procedural',
  build(ctx, params) {
    const d = ctx.rig.dims;
    const main = cloth(ctx, params, 0, '#d8d8d8');
    const acc = cloth(ctx, params, 1, '#d24b4b');
    return SIDES.flatMap(({ side }) => {
      const collar = cylinder(d.limbRadius * 0.95 + 0.012, d.limbRadius * 0.95 + 0.016, 0.026, 8);
      collar.translate(0, 0.01, 0);
      return [
        bind(ctx, merge([upper(ctx, 0.008, 0.6), collar]), `${side}Foot`, main, `shoe_upper_${side}`),
        bind(ctx, sole(ctx, d.ankleHeight * 0.4), `${side}Foot`, acc, `shoe_sole_${side}`),
      ];
    });
  },
});

registerPreset({
  id: 'boots',
  label: 'Boots',
  slot: 'shoes',
  source: 'procedural',
  build(ctx, params) {
    const d = ctx.rig.dims;
    const main = cloth(ctx, params, 0, '#7a4e2d');
    const acc = cloth(ctx, params, 1, '#3b2616');
    const shaftLen = d.lowerLeg * 0.4;
    const rShaft = d.limbRadius * 1.15 * 0.92 + 0.012;
    return SIDES.flatMap(({ side }) => {
      const shaft = cylinder(rShaft, rShaft, shaftLen, 8);
      shaft.translate(0, -d.lowerLeg + shaftLen / 2, 0);
      const cuff = cylinder(rShaft + 0.004, rShaft + 0.004, 0.012, 8);
      cuff.translate(0, -d.lowerLeg + shaftLen, 0);
      return [
        bind(ctx, upper(ctx, 0.012, 1), `${side}Foot`, main, `shoe_upper_${side}`),
        bind(ctx, sole(ctx, d.ankleHeight * 0.3), `${side}Foot`, acc, `shoe_sole_${side}`),
        bind(ctx, shaft, `${side}Leg`, main, `shoe_shaft_${side}`),
        bind(ctx, cuff, `${side}Leg`, acc, `shoe_cuff_${side}`),
      ];
    });
  },
});

registerPreset({
  id: 'sandals',
  label: 'Sandals',
  slot: 'shoes',
  source: 'procedural',
  build(ctx, params) {
    const d = ctx.rig.dims;
    const main = cloth(ctx, params, 0, '#8c6a3f');
    const acc = cloth(ctx, params, 1, '#d9b44a');
    return SIDES.flatMap(({ side }) => {
      const straps = [0.05, 0.32].map((z) => {
        const b = box(d.footWidth + 2 * G, 0.012, 0.014);
        b.translate(0, 0.002, d.footLength * z);
        return b;
      });
      return [
        bind(ctx, sole(ctx, d.ankleHeight * 0.28), `${side}Foot`, main, `shoe_sole_${side}`),
        bind(ctx, merge(straps), `${side}Foot`, acc, `shoe_straps_${side}`),
      ];
    });
  },
});
