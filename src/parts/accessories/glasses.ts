import * as THREE from 'three';
import { registerPreset } from '../registry';
import type { PartContext, SlotParams } from '../types';
import { at, bar, bindTo, color, cyl, headFrame, material, mergeAll, prep, slab, type V3 } from './common';

/**
 * Glasses — socket `face`: origin on the front surface of the face at eye height,
 * +Z out of the face, +X = character's left. Lenses are yawed to follow the head curve.
 */
type Frame = ReturnType<typeof headFrame>;
const YAW = 0.5;
const PI_2 = Math.PI / 2;

interface Lens { sign: 1 | -1; center: V3; inner: V3; outer: V3 }

function lenses(f: Frame, r: number): Lens[] {
  const xc = f.rx * 2 * 0.2; // eye spacing ≈ 0.2 * head width
  const zc = f.rz * (Math.sqrt(Math.max(0.1, 1 - (xc / f.rx) ** 2)) - 1) + f.u * 0.014;
  return ([1, -1] as const).map((sign) => {
    const c: V3 = [sign * xc, 0, zc];
    const dx = Math.cos(YAW) * r, dz = Math.sin(YAW) * r;
    return {
      sign, center: c,
      inner: [c[0] - sign * dx, 0, c[2] + dz] as V3,
      outer: [c[0] + sign * dx, 0, c[2] - dz] as V3,
    };
  });
}

/** Two-segment temple arms from each lens's outer edge back over the ears. */
function temples(f: Frame, ls: Lens[], t: number): THREE.BufferGeometry[] {
  return ls.flatMap((l) => {
    const mid: V3 = [l.sign * f.rx * 0.93, 0, -f.rz * 0.5];
    const end: V3 = [l.sign * f.rx * 1.02, 0, -f.rz * 0.95];
    return [bar(l.outer, mid, t), bar(mid, end, t)];
  });
}

function bridge(ls: Lens[], t: number): THREE.BufferGeometry {
  return bar(ls[0]!.inner, ls[1]!.inner, t);
}

/** Place a flat (XY-plane) lens piece at its lens centre with the head-following yaw. */
function place(g: THREE.BufferGeometry, l: Lens): THREE.BufferGeometry {
  return at(g, l.center, [0, l.sign * YAW, 0]);
}

function glasses(id: string, label: string, make: (ctx: PartContext, p: SlotParams, f: Frame) => THREE.SkinnedMesh[]) {
  registerPreset({ id, label, slot: 'glasses', source: 'procedural', build: (ctx, p) => make(ctx, p, headFrame(ctx)) });
}

const FRAME = '#333333';

glasses('round', 'Round', (ctx, p, f) => {
  const r = f.rx * 2 * 0.115, t = f.u * 0.008;
  const ls = lenses(f, r);
  const rings = ls.map((l) => place(prep(new THREE.TorusGeometry(r, t / 2, 3, 10)), l));
  const g = mergeAll([...rings, bridge(ls, t), ...temples(f, ls, t)]);
  return [bindTo(ctx, p, 'face', g, material(ctx, color(p, 0, FRAME)), 'glasses_round')];
});

glasses('square', 'Square', (ctx, p, f) => {
  const w = f.rx * 2 * 0.25, h = w * 0.78, t = f.u * 0.009;
  const ls = lenses(f, w / 2);
  const frames = ls.map((l) => place(mergeAll([
    at(slab(w, t, t), [0, h / 2, 0]), at(slab(w, t, t), [0, -h / 2, 0]),
    at(slab(t, h, t), [w / 2, 0, 0]), at(slab(t, h, t), [-w / 2, 0, 0]),
  ]), l));
  const g = mergeAll([...frames, bridge(ls, t), ...temples(f, ls, t)]);
  return [bindTo(ctx, p, 'face', g, material(ctx, color(p, 0, FRAME)), 'glasses_square')];
});

glasses('sunglasses', 'Sunglasses', (ctx, p, f) => {
  const r = f.rx * 2 * 0.13, t = f.u * 0.01;
  const ls = lenses(f, r);
  const lensG = mergeAll(ls.map((l) => place(at(cyl(r, r, t, 8), [0, 0, 0], [PI_2, 0, 0], [1.1, 1, 0.82]), l)));
  const frame = mergeAll([bridge(ls, t), ...temples(f, ls, t)]);
  return [
    bindTo(ctx, p, 'face', frame, material(ctx, color(p, 0, FRAME)), 'glasses_sun_frame'),
    bindTo(ctx, p, 'face', lensG, material(ctx, color(p, 1, '#1c1c28')), 'glasses_sun_lens'),
  ];
});
