import { registerPreset } from '../registry';
import { rigidBind } from '../rigidBind';
import { sphere } from '../geometry';
import { deform, facePlate, facePlateSize, skinMaterial } from './common';

/** Extra head presets. Geometry in Head-bone space: base of head at y=0. All add the `face` plate. */

const pow = (x: number, e: number) => Math.sign(x) * Math.abs(x) ** e;

/** Boxy head: superellipsoid, flat front for the face plate. */
registerPreset({
  id: 'square',
  label: 'Square',
  slot: 'head',
  source: 'procedural',
  hidden: true, // legacy (clay-* heads are the visible options)
  build(ctx, params) {
    const { dims: d, skeleton, boneIndex } = ctx.rig;
    const g = deform(sphere(0.5, 12, 9), (v) => {
      // Unit-sphere direction -> superellipsoid: boxy, but each axis stays within +-0.5.
      v.normalize().set(pow(v.x, 0.6), pow(v.y, 0.6), pow(v.z, 0.6)).multiplyScalar(0.5);
    });
    g.scale(d.headWidth, d.headHeight, d.headDepth);
    g.translate(0, d.headHeight / 2, 0);
    const fz = frontZ(g, d.headHeight, facePlateSize(d)); // before rigidBind consumes g
    return [
      rigidBind(g, boneIndex.Head, skeleton, skinMaterial(ctx, params), 'head'),
      ...facePlate(ctx, fz),
    ];
  },
});

/** Egg: narrower at the top, fuller at the jaw. */
registerPreset({
  id: 'egg',
  label: 'Egg',
  slot: 'head',
  source: 'procedural',
  hidden: true, // legacy (clay-* heads are the visible options)
  build(ctx, params) {
    const { dims: d, skeleton, boneIndex } = ctx.rig;
    const g = deform(sphere(0.5, 12, 9), (v) => {
      const taper = 1.08 - 0.3 * (v.y + 0.5); // y in [-0.5, 0.5]
      v.x *= taper;
      v.z *= taper;
    });
    g.scale(d.headWidth, d.headHeight, d.headDepth);
    g.translate(0, d.headHeight / 2, 0);
    const fz = frontZ(g, d.headHeight, facePlateSize(d)); // before rigidBind consumes g
    return [
      rigidBind(g, boneIndex.Head, skeleton, skinMaterial(ctx, params), 'head'),
      ...facePlate(ctx, fz),
    ];
  },
});

/** Bean: wide and a little squashed, sides curve back. */
registerPreset({
  id: 'bean',
  label: 'Bean',
  slot: 'head',
  source: 'procedural',
  hidden: true, // legacy (clay-* heads are the visible options)
  build(ctx, params) {
    const { dims: d, skeleton, boneIndex } = ctx.rig;
    const g = deform(sphere(0.5, 12, 9), (v) => {
      v.x *= 1.06;
      v.y *= 0.94;
      v.z -= 0.35 * v.x * v.x; // wrap the sides backwards
    });
    g.scale(d.headWidth, d.headHeight, d.headDepth);
    g.translate(0, d.headHeight / 2 + d.headHeight * 0.03, 0);
    const fz = frontZ(g, d.headHeight, facePlateSize(d)); // before rigidBind consumes g
    return [
      rigidBind(g, boneIndex.Head, skeleton, skinMaterial(ctx, params), 'head'),
      ...facePlate(ctx, fz),
    ];
  },
});

/**
 * Front surface z around the face-plate area (after the geometry was scaled/translated,
 * before rigidBind consumes it): max z of vertices inside the plate's footprint.
 */
function frontZ(g: import('three').BufferGeometry, h: number, side: number): number {
  const pos = g.getAttribute('position');
  let z = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(pos.getX(i)) < side / 2 && Math.abs(pos.getY(i) - h * 0.45) < side / 2) z = Math.max(z, pos.getZ(i));
  }
  return Number.isFinite(z) ? z : 0;
}
