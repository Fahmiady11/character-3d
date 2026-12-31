import { registerPreset } from '../registry';
import { merge, sphere, box, SIDES } from '../geometry';
import { bind, chestShell, cloth, GROW, hipShell, legTube, seg } from './common';
import type { PartContext } from '../types';
import type * as THREE from 'three';

/** Bottom slot (colors[0] = main, colors[1] = accent). Shells on Hips / UpLeg / Leg. */

function legs(ctx: PartContext, mat: THREE.Material, upperFrac: number, lowerFrac: number, grow: number, hemFlare: number): THREE.SkinnedMesh[] {
  const d = ctx.rig.dims;
  const r = d.limbRadius * 1.15;
  return SIDES.flatMap(({ side }) => {
    const out: THREE.SkinnedMesh[] = [];
    const hip = sphere(r * 1.1 + grow, 7, 5);
    const full = lowerFrac > 0;
    const upper = legTube(d.upperLeg * upperFrac, r + grow, r + grow + (full ? 0 : hemFlare), -0.005);
    out.push(bind(ctx, merge([hip, upper]), `${side}UpLeg`, mat, `bottom_upper_${side}`));
    if (full) {
      const knee = sphere(r + grow, 7, 5);
      const lower = legTube(d.lowerLeg * lowerFrac, r * 0.92 + grow, r * 0.92 + grow + hemFlare);
      out.push(bind(ctx, merge([knee, lower]), `${side}Leg`, mat, `bottom_lower_${side}`));
    }
    return out;
  });
}

registerPreset({
  id: 'shorts',
  label: 'Shorts',
  slot: 'bottom',
  source: 'procedural',
  build(ctx, params) {
    const s = seg(ctx);
    const mat = cloth(ctx, params, 0, '#3f6fb5');
    const band = cloth(ctx, params, 1, '#2e4f82');
    return [
      bind(ctx, hipShell(ctx, -0.8 * s, 0.55 * s, GROW.under), 'Hips', mat, 'bottom_hips'),
      bind(ctx, hipShell(ctx, 0.55 * s, 0.85 * s, GROW.under + 0.003), 'Hips', band, 'bottom_waist'),
      ...legs(ctx, mat, 0.62, 0, GROW.under, 0.006),
    ];
  },
});

registerPreset({
  id: 'pants',
  label: 'Pants',
  slot: 'bottom',
  source: 'procedural',
  build(ctx, params) {
    const s = seg(ctx);
    const mat = cloth(ctx, params, 0, '#4a4f6a');
    const band = cloth(ctx, params, 1, '#33364a');
    return [
      bind(ctx, hipShell(ctx, -0.8 * s, 0.55 * s, GROW.under), 'Hips', mat, 'bottom_hips'),
      bind(ctx, hipShell(ctx, 0.55 * s, 0.85 * s, GROW.under + 0.003), 'Hips', band, 'bottom_waist'),
      ...legs(ctx, mat, 1.0, 0.97, GROW.under, 0.004),
    ];
  },
});

registerPreset({
  id: 'skirt',
  label: 'Skirt',
  slot: 'bottom',
  source: 'procedural',
  build(ctx, params) {
    const d = ctx.rig.dims;
    const s = seg(ctx);
    const mat = cloth(ctx, params, 0, '#b0457a');
    const band = cloth(ctx, params, 1, '#7d2d55');
    return [
      bind(ctx, hipShell(ctx, -d.upperLeg * 0.6, 0.55 * s, GROW.under, d.torsoWidth * 0.2), 'Hips', mat, 'bottom_skirt'),
      bind(ctx, hipShell(ctx, 0.55 * s, 0.85 * s, GROW.under + 0.003), 'Hips', band, 'bottom_waist'),
    ];
  },
});

registerPreset({
  id: 'overalls',
  label: 'Overalls',
  slot: 'bottom',
  source: 'procedural',
  build(ctx, params) {
    const d = ctx.rig.dims;
    const s = seg(ctx);
    const mat = cloth(ctx, params, 0, '#3d6b9e');
    const acc = cloth(ctx, params, 1, '#e8c547');
    const straps = SIDES.map(({ sign }) => {
      const b = box(d.torsoWidth * 0.1, 0.9 * s, d.torsoDepth * 0.5 + GROW.bib * 2);
      b.translate(sign * d.torsoWidth * 0.27, 1.45 * s, 0);
      return b;
    });
    const buttons = SIDES.map(({ sign }) => {
      const b = sphere(d.torsoWidth * 0.03, 5, 3);
      b.translate(sign * d.torsoWidth * 0.27, 0.9 * s, (d.torsoDepth / 2) * 0.95 + GROW.bib);
      return b;
    });
    return [
      bind(ctx, hipShell(ctx, -0.8 * s, 0.85 * s, GROW.under), 'Hips', mat, 'bottom_hips'),
      bind(ctx, chestShell(ctx, -0.8 * s, 1.0 * s, GROW.bib), 'Spine1', mat, 'bottom_bib'),
      bind(ctx, merge([...straps, ...buttons]), 'Spine1', acc, 'bottom_straps'),
      ...legs(ctx, mat, 1.0, 0.97, GROW.under, 0.004),
    ];
  },
});
