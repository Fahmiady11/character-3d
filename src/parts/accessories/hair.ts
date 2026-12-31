import * as THREE from 'three';
import { registerPreset } from '../registry';
import { capsule } from '../geometry';
import type { PartContext, SlotParams } from '../types';
import { aim, at, ball, bindTo, color, cyl, headFrame, material, mergeAll, shell, slab, type V3 } from './common';

/**
 * Hair presets — socket `head-top`: origin = top of the head, +Y up, +Z = face.
 * The head ellipsoid is centred at (0, -ry, 0) with radii (rx, ry, rz).
 */
const PI = Math.PI;
const FALLBACK = '#6b4a3a';

/** Upper dome over the skull, rim at polar angle `theta`. */
function dome(f: ReturnType<typeof headFrame>, k: number, theta: number): THREE.BufferGeometry {
  return at(shell(10, 4, 0, PI * 2, theta), [0, -f.ry, 0], [0, 0, 0], [f.rx * k, f.ry * k, f.rz * k]);
}

/** Back/side coverage (open at the face), reaching below the equator. */
function backShell(f: ReturnType<typeof headFrame>, k: number, theta: number): THREE.BufferGeometry {
  return at(shell(10, 4, PI * 0.75, PI * 1.5, theta), [0, -f.ry, 0], [0, 0, 0], [f.rx * k, f.ry * k, f.rz * k]);
}

/** Head-ellipsoid front surface z for a given x/y offset from the head centre (clamped). */
function surfZ(f: ReturnType<typeof headFrame>, x: number, y: number): number {
  const t = 1 - (x / f.rx) ** 2 - (y / f.ry) ** 2;
  return f.rz * Math.sqrt(Math.max(0.05, t));
}

/** Forehead fringe: boxes hanging below the dome rim. */
function fringe(f: ReturnType<typeof headFrame>, xs: number[], width: number, drop = 0.3): THREE.BufferGeometry[] {
  const yRel = f.ry * 0.38; // relative to head centre
  return xs.map((xr) => {
    const x = xr * f.rx;
    const h = f.ry * drop;
    const z = surfZ(f, x, yRel) + f.rz * 0.04;
    return at(slab(width * f.rx, h, f.rz * 0.16), [x, -f.ry + yRel, z], [0, -Math.sign(x) * 0.25 * Math.abs(xr), 0]);
  });
}

function hair(id: string, label: string, make: (ctx: PartContext, p: SlotParams, f: ReturnType<typeof headFrame>) => THREE.SkinnedMesh[]) {
  registerPreset({ id, label, slot: 'hair', source: 'procedural', build: (ctx, p) => make(ctx, p, headFrame(ctx)) });
}

hair('short', 'Short', (ctx, p, f) => {
  const g = mergeAll([
    dome(f, 1.08, PI * 0.38),
    backShell(f, 1.07, PI * 0.58),
    ...fringe(f, [-0.62, -0.2, 0.22, 0.64], 0.44),
  ]);
  return [bindTo(ctx, p, 'head-top', g, material(ctx, color(p, 0, FALLBACK)), 'hair_short')];
});

hair('bob', 'Bob', (ctx, p, f) => {
  const side = at(
    cyl(1.0, 0.92, f.ry * 1.15, 12, true, PI * 0.3, PI * 1.4),
    [0, -f.ry - f.ry * 0.12, 0], [0, 0, 0], [f.rx * 1.1, 1, f.rz * 1.1],
  );
  const g = mergeAll([dome(f, 1.08, PI * 0.38), side, ...fringe(f, [-0.6, -0.2, 0.2, 0.6], 0.42)]);
  return [bindTo(ctx, p, 'head-top', g, material(ctx, color(p, 0, FALLBACK), THREE.DoubleSide), 'hair_bob')];
});

hair('spiky', 'Spiky', (ctx, p, f) => {
  const parts: THREE.BufferGeometry[] = [dome(f, 1.06, PI * 0.42), backShell(f, 1.05, PI * 0.5)];
  const spike = (el: number, az: number, len: number, r: number) => {
    const n: V3 = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
    const base: V3 = [n[0] * f.rx * 1.02, -f.ry + n[1] * f.ry * 1.02, n[2] * f.rz * 1.02];
    const dir: V3 = [n[0], n[1] + 0.35, n[2]];
    parts.push(aim(at(cyl(0, r * f.rx, len * f.ry, 4), [0, len * f.ry * 0.4, 0]), base, dir));
  };
  spike(PI / 2, 0, 0.6, 0.3);
  for (let i = 0; i < 6; i++) spike(PI * 0.3, (i * PI) / 3 + 0.3, 0.55, 0.26);
  for (const a of [-0.55, 0, 0.55]) spike(PI * 0.2, a, 0.4, 0.22); // fringe
  spike(PI * 0.12, PI, 0.45, 0.22); // back
  return [bindTo(ctx, p, 'head-top', mergeAll(parts), material(ctx, color(p, 0, FALLBACK)), 'hair_spiky')];
});

hair('ponytail', 'Ponytail', (ctx, p, f) => {
  const tieAt: V3 = [0, -f.ry * 0.55, -f.rz * 1.0];
  const tail = aim(at(capsule(f.rx * 0.2, f.ry * 1.25, 5, 1), [0, -f.ry * 0.55, 0]), tieAt, [0, -0.5, -0.85]);
  const hairGeom = mergeAll([
    dome(f, 1.08, PI * 0.38), backShell(f, 1.07, PI * 0.58),
    ...fringe(f, [-0.6, -0.2, 0.2, 0.6], 0.42), tail,
  ]);
  const tie = at(ball(f.rx * 0.17, 5, 4), tieAt);
  return [
    bindTo(ctx, p, 'head-top', hairGeom, material(ctx, color(p, 0, FALLBACK)), 'hair_ponytail'),
    bindTo(ctx, p, 'head-top', tie, material(ctx, color(p, 1, '#e0457b')), 'hair_tie'),
  ];
});

hair('bun', 'Bun', (ctx, p, f) => {
  const bun = at(ball(f.rx * 0.34, 7, 5), [0, f.ry * 0.08, -f.rz * 0.05]);
  const g = mergeAll([
    dome(f, 1.08, PI * 0.38), backShell(f, 1.07, PI * 0.58),
    ...fringe(f, [-0.6, -0.2, 0.2, 0.6], 0.42), bun,
  ]);
  return [bindTo(ctx, p, 'head-top', g, material(ctx, color(p, 0, FALLBACK)), 'hair_bun')];
});
