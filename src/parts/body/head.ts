import { registerPreset } from '../registry';
import { rigidBind } from '../rigidBind';
import { sphere } from '../geometry';
import { facePlate, skinMaterial } from './common';

/** Placeholder round head. Geometry in Head-bone space: base of head at y=0. */
registerPreset({
  id: 'round',
  label: 'Round',
  slot: 'head',
  source: 'procedural',
  hidden: true, // legacy: replaced by the clay heads (still the fallback for 'clay-round')
  build(ctx, params) {
    const { dims, skeleton, boneIndex } = ctx.rig;
    const g = sphere(0.5, 12, 9);
    g.scale(dims.headWidth, dims.headHeight, dims.headDepth);
    g.translate(0, dims.headHeight / 2, 0);
    const meshes = [rigidBind(g, boneIndex.Head, skeleton, skinMaterial(ctx, params), 'head')];
    // Face plate: only when the face module supplies an atlas material (square, matches atlas cells).
    meshes.push(...facePlate(ctx, dims.headDepth / 2));
    return meshes;
  },
});
