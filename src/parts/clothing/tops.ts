import { registerPreset } from '../registry';
import { box, merge, sphere, SIDES } from '../geometry';
import { armTube, bind, chestShell, cloth, GROW, hipShell, seg } from './common';
import type { PartContext } from '../types';
import type * as THREE from 'three';

/** Top slot (colors[0] = main, colors[1] = accent). Shells on Spine1 / Hips + upper & fore arms. */

interface SleeveOpts { upper: number; fore: number; grow: number }

function sleeves(ctx: PartContext, mat: THREE.Material, { upper, fore, grow }: SleeveOpts): THREE.SkinnedMesh[] {
  const d = ctx.rig.dims;
  const r = d.limbRadius;
  return SIDES.flatMap(({ side, sign }) => {
    const out: THREE.SkinnedMesh[] = [];
    if (upper > 0) {
      const cap = sphere(r * 1.15 + grow, 7, 5);
      const tube = armTube(d.upperArm * upper, r + grow, r + grow * 1.2, sign);
      out.push(bind(ctx, merge([cap, tube]), `${side}Arm`, mat, `top_sleeve_upper_${side}`));
    }
    if (fore > 0) {
      const elbow = sphere(r * 0.98 + grow, 7, 5);
      const tube = armTube(d.foreArm * fore, r * 0.9 + grow, r * 0.9 + grow * 1.2, sign);
      out.push(bind(ctx, merge([elbow, tube]), `${side}ForeArm`, mat, `top_sleeve_fore_${side}`));
    }
    return out;
  });
}

const tee = (id: string, label: string, upper: number, fore: number) =>
  registerPreset({
    id,
    label,
    slot: 'top',
    source: 'procedural',
    build(ctx, params) {
      const s = seg(ctx);
      const mat = cloth(ctx, params, 0, id === 'tshirt' ? '#e0524a' : '#4f8f6a');
      return [
        bind(ctx, chestShell(ctx, -1.6 * s, 2 * s, GROW.top, 0.004), 'Spine1', mat, 'top_body'),
        ...sleeves(ctx, mat, { upper, fore, grow: GROW.top }),
      ];
    },
  });

tee('tshirt', 'T-shirt', 0.55, 0);
tee('longsleeve', 'Long sleeve', 1, 0.9);

registerPreset({
  id: 'hoodie',
  label: 'Hoodie',
  slot: 'top',
  source: 'procedural',
  build(ctx, params) {
    const d = ctx.rig.dims;
    const s = seg(ctx);
    const mat = cloth(ctx, params, 0, '#7a6bb5');
    const acc = cloth(ctx, params, 1, '#5a4d8f');
    const pocket = box(d.torsoWidth * 0.55, s * 0.9, 0.02);
    const frontZ = (d.torsoDepth / 2) * 0.95 + GROW.outer;
    pocket.translate(0, -0.5 * s, frontZ);
    const hood = sphere(d.limbRadius * 2.3, 8, 5);
    hood.scale(1.25, 0.65, 1);
    hood.translate(0, d.neckLength * 0.4, -d.limbRadius * 0.5);
    return [
      bind(ctx, chestShell(ctx, -1.7 * s, 2 * s, GROW.outer, 0.008), 'Spine1', mat, 'top_body'),
      bind(ctx, pocket, 'Spine1', acc, 'top_pocket'),
      bind(ctx, hood, 'Neck', acc, 'top_hood'),
      ...sleeves(ctx, mat, { upper: 1, fore: 0.95, grow: GROW.outer }),
    ];
  },
});

registerPreset({
  id: 'tank',
  label: 'Tank top',
  slot: 'top',
  source: 'procedural',
  build(ctx, params) {
    const d = ctx.rig.dims;
    const s = seg(ctx);
    const mat = cloth(ctx, params, 0, '#f2c14e');
    const strapY = 1.45 * s;
    const straps = SIDES.map(({ sign }) => {
      const b = box(d.torsoWidth * 0.12, 0.6 * s, d.torsoDepth * 0.5 + GROW.under * 2);
      b.translate(sign * d.torsoWidth * 0.28, strapY + 0.3 * s, 0);
      return b;
    });
    return [
      bind(ctx, chestShell(ctx, -1.5 * s, 1.5 * s, GROW.top, 0.004), 'Spine1', mat, 'top_body'),
      bind(ctx, merge(straps), 'Spine1', mat, 'top_straps'),
    ];
  },
});

registerPreset({
  id: 'dress',
  label: 'Dress',
  slot: 'top',
  source: 'procedural',
  build(ctx, params) {
    const d = ctx.rig.dims;
    const s = seg(ctx);
    const mat = cloth(ctx, params, 0, '#d96a9a');
    const acc = cloth(ctx, params, 1, '#f4e3ea');
    const skirt = hipShell(ctx, -d.upperLeg * 0.62, 0.8 * s, GROW.top, d.torsoWidth * 0.22);
    const belt = hipShell(ctx, 0.5 * s, 0.9 * s, GROW.top + 0.004);
    return [
      bind(ctx, chestShell(ctx, -1.2 * s, 2 * s, GROW.top), 'Spine1', mat, 'top_bodice'),
      bind(ctx, skirt, 'Hips', mat, 'top_skirt'),
      bind(ctx, belt, 'Hips', acc, 'top_belt'),
      ...sleeves(ctx, mat, { upper: 0.3, fore: 0, grow: GROW.top }),
    ];
  },
});
