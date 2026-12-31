import * as THREE from 'three';
import { registerPreset } from '../registry';
import type { PartContext, SlotParams } from '../types';
import { at, ball, bindTo, color, cyl, headFrame, material, mergeAll, shell } from './common';

/** Hat presets — socket `head-top` (origin = top of head; head centre at y = -ry). */
const PI = Math.PI;
const FALLBACK = '#e3a857';
type Frame = ReturnType<typeof headFrame>;

function hat(id: string, label: string, make: (ctx: PartContext, p: SlotParams, f: Frame) => THREE.SkinnedMesh[]) {
  registerPreset({ id, label, slot: 'hat', source: 'procedural', build: (ctx, p) => make(ctx, p, headFrame(ctx)) });
}

/** Crown dome whose rim sits at head-centre height `rimRel * ry`. */
function crown(f: Frame, k: number, rimRel: number, w = 10, h = 4): { g: THREE.BufferGeometry; rimY: number } {
  const theta = Math.acos(rimRel);
  return {
    g: at(shell(w, h, 0, PI * 2, theta), [0, -f.ry, 0], [0, 0, 0], [f.rx * k, f.ry * k, f.rz * k]),
    rimY: -f.ry + rimRel * f.ry * k,
  };
}

hat('beanie', 'Beanie', (ctx, p, f) => {
  const { g, rimY } = crown(f, 1.12, 0.3);
  const cuff = at(cyl(1, 1, f.ry * 0.26, 10), [0, rimY + f.ry * 0.02, 0], [0, 0, 0], [f.rx * 1.14, 1, f.rz * 1.14]);
  const pom = at(ball(f.rx * 0.26, 6, 4), [0, f.ry * 0.1 + f.rx * 0.2, 0]);
  const accent = color(p, 1, color(p, 0, FALLBACK));
  return [
    bindTo(ctx, p, 'head-top', g, material(ctx, color(p, 0, FALLBACK)), 'hat_beanie'),
    bindTo(ctx, p, 'head-top', mergeAll([cuff, pom]), material(ctx, accent), 'hat_beanie_trim'),
  ];
});

hat('cap', 'Cap', (ctx, p, f) => {
  const { g, rimY } = crown(f, 1.1, 0.34);
  const button = at(ball(f.rx * 0.08, 5, 3), [0, f.ry * 0.1 + f.rx * 0.03, 0]);
  const brim = at(
    cyl(1, 1, f.ry * 0.07, 8, false, 0, PI),
    [0, rimY, 0], [0.14, 0, 0], [f.rx * 0.95, 1, f.rz * 1.5],
  );
  const accent = color(p, 1, color(p, 0, FALLBACK));
  return [
    bindTo(ctx, p, 'head-top', mergeAll([g, button]), material(ctx, color(p, 0, FALLBACK)), 'hat_cap'),
    bindTo(ctx, p, 'head-top', brim, material(ctx, accent), 'hat_cap_brim'),
  ];
});

hat('straw', 'Straw hat', (ctx, p, f) => {
  const rimY = -f.ry * 0.55;
  const topY = f.ry * 0.18;
  const crownH = topY - rimY;
  const brim = at(cyl(1, 1, f.ry * 0.05, 12), [0, rimY, 0], [0, 0, 0], [f.rx * 1.75, 1, f.rz * 1.75]);
  const crownG = at(cyl(0.86, 1.0, crownH, 10), [0, rimY + crownH / 2, 0], [0, 0, 0], [f.rx * 1.08, 1, f.rz * 1.08]);
  const band = at(cyl(1.0, 1.0, f.ry * 0.2, 10), [0, rimY + f.ry * 0.14, 0], [0, 0, 0], [f.rx * 1.1, 1, f.rz * 1.1]);
  return [
    bindTo(ctx, p, 'head-top', mergeAll([brim, crownG]), material(ctx, color(p, 0, '#e6c872')), 'hat_straw'),
    bindTo(ctx, p, 'head-top', band, material(ctx, color(p, 1, '#b5483a')), 'hat_straw_band'),
  ];
});

hat('pointy', 'Pointy hat', (ctx, p, f) => {
  const rimY = -f.ry * 0.5;
  const brim = at(cyl(1, 1, f.ry * 0.06, 12), [0, rimY, 0], [0, 0, 0], [f.rx * 1.45, 1, f.rz * 1.45]);
  const h1 = f.ry * 1.1;
  const lower = at(cyl(0.45, 0.88, h1, 8), [0, rimY + h1 / 2, 0], [0, 0, 0], [f.rx, 1, f.rz]);
  const h2 = f.ry * 0.9;
  const tip = at(cyl(0.02, 0.45, h2, 8), [0, h2 / 2, 0], [0, 0, 0], [f.rx, 1, f.rz]);
  at(tip, [f.rx * 0.02, rimY + h1 - f.ry * 0.02, 0], [0, 0, -0.45]);
  const band = at(cyl(0.9, 0.93, f.ry * 0.14, 8), [0, rimY + f.ry * 0.1, 0], [0, 0, 0], [f.rx * 1.02, 1, f.rz * 1.02]);
  return [
    bindTo(ctx, p, 'head-top', mergeAll([brim, lower, tip]), material(ctx, color(p, 0, '#5b3f9a')), 'hat_pointy'),
    bindTo(ctx, p, 'head-top', band, material(ctx, color(p, 1, '#f2c14e')), 'hat_pointy_band'),
  ];
});
