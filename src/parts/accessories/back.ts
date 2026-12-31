import * as THREE from 'three';
import { registerPreset } from '../registry';
import { SIDES } from '../geometry';
import type { PartContext, SlotParams } from '../types';
import { aim, at, ball, bindTo, color, cyl, material, mergeAll, slab, type V3 } from './common';

/**
 * Back accessories — socket `back` (Spine2 bone): origin on the torso's back surface,
 * -Z = away from the body, +Y up. The torso axis is at z = +torsoDepth/2.
 */
function dimsOf(ctx: PartContext) {
  const d = ctx.rig.dims;
  return { tw: d.torsoWidth, td: d.torsoDepth, seg: d.torsoHeight / 4, th: d.torsoHeight, u: d.scale };
}

function back(id: string, label: string, make: (ctx: PartContext, p: SlotParams, d: ReturnType<typeof dimsOf>) => THREE.SkinnedMesh[]) {
  registerPreset({ id, label, slot: 'back', source: 'procedural', build: (ctx, p) => make(ctx, p, dimsOf(ctx)) });
}

back('backpack', 'Backpack', (ctx, p, d) => {
  const w = d.tw * 0.74, h = d.seg * 2.5, db = d.td * 0.75;
  const cy = -d.seg * 1.1;
  const body = at(slab(w, h, db), [0, cy, -db / 2 + d.td * 0.04]);
  const flap = at(slab(w * 1.05, d.seg * 0.65, db * 1.1), [0, cy + h / 2 - d.seg * 0.2, -db / 2 + d.td * 0.04]);
  const pocket = at(slab(w * 0.62, d.seg * 1.1, db * 0.35), [0, cy - d.seg * 0.45, -db - db * 0.12 + d.td * 0.04]);
  const strapL = at(slab(d.tw * 0.07, h * 0.9, d.td * 0.1), [w * 0.3, cy, d.td * 0.02]);
  const strapR = at(slab(d.tw * 0.07, h * 0.9, d.td * 0.1), [-w * 0.3, cy, d.td * 0.02]);
  const accent = color(p, 1, color(p, 0, '#a0522d'));
  return [
    bindTo(ctx, p, 'back', mergeAll([body, strapL, strapR]), material(ctx, color(p, 0, '#a0522d')), 'back_backpack'),
    bindTo(ctx, p, 'back', mergeAll([flap, pocket]), material(ctx, accent), 'back_backpack_trim'),
  ];
});

/** Quad grid (rows × cols) as indexed geometry; rows run top→bottom, normals face -Z. */
function grid(rows: V3[][]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const nc = rows[0]!.length;
  g.setAttribute('position', new THREE.Float32BufferAttribute(rows.flat().flat(), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(rows.length * nc * 2).fill(0), 2));
  const idx: number[] = [];
  for (let r = 0; r < rows.length - 1; r++) {
    for (let c = 0; c < nc - 1; c++) {
      const a = r * nc + c, b = a + 1, e = a + nc, f = e + 1;
      idx.push(a, b, e, b, f, e);
    }
  }
  g.setIndex(idx);
  return g;
}

back('cape', 'Cape', (ctx, p, d) => {
  const rowSpec = [
    { y: d.seg * 0.55, w: d.tw * 1.0, z: -d.td * 0.04 },
    { y: -d.seg * 1.5, w: d.tw * 1.15, z: -d.td * 0.2 },
    { y: -d.seg * 4.4, w: d.tw * 1.5, z: -d.td * 0.85 },
  ];
  const cols = 5;
  const rows = rowSpec.map((r) => Array.from({ length: cols }, (_, c) => {
    const t = (c / (cols - 1)) * 2 - 1; // -1..1
    return [t * r.w / 2, r.y, r.z + d.td * 0.35 * t * t] as V3; // edges wrap toward the front
  }));
  const mantle = at(cyl(0.36, 0.53, d.seg * 0.5, 10, true), [0, d.seg * 0.8, d.td * 0.5], [0, 0, 0], [d.tw, 1, d.td]);
  const accent = color(p, 1, color(p, 0, '#a0522d'));
  return [
    bindTo(ctx, p, 'back', mergeAll([grid(rows)]), material(ctx, color(p, 0, '#c0392b'), THREE.DoubleSide), 'back_cape'),
    bindTo(ctx, p, 'back', mantle, material(ctx, accent, THREE.DoubleSide), 'back_cape_mantle'),
  ];
});

back('wings', 'Small wings', (ctx, p, d) => {
  const specs = [
    { len: 2.3, a: 0.4 }, { len: 1.9, a: 0.95 }, { len: 1.5, a: 1.5 },
  ];
  const parts: THREE.BufferGeometry[] = [];
  for (const { sign } of SIDES) {
    const base: V3 = [sign * d.tw * 0.13, -d.seg * 0.5, -d.td * 0.02];
    parts.push(at(ball(d.seg * 0.28, 5, 3), base));
    for (const { len, a } of specs) {
      const L = len * d.seg;
      const f = at(ball(1, 5, 3), [0, L / 2, 0], [0, 0, 0], [d.seg * 0.42, L / 2, d.seg * 0.07]);
      parts.push(aim(f, base, [sign * Math.sin(a), Math.cos(a), -0.35]));
    }
  }
  return [bindTo(ctx, p, 'back', mergeAll(parts), material(ctx, color(p, 0, '#f4f1ea'), THREE.DoubleSide), 'back_wings')];
});
