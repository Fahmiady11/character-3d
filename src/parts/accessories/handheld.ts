import * as THREE from 'three';
import { registerPreset } from '../registry';
import type { PartContext, SlotParams } from '../types';
import { at, ball, bindTo, color, cyl, material, mergeAll, prep, slab } from './common';

/**
 * Handheld items — socket `hand_R` (or `hand_L` via params.socket). Origin = centre of the
 * hand; the held item's grip axis is +Y (the fist wraps around the origin).
 */
const PI = Math.PI;

function held(id: string, label: string, make: (ctx: PartContext, p: SlotParams, u: number, hs: number) => THREE.SkinnedMesh[]) {
  registerPreset({
    id, label, slot: 'handheld', source: 'procedural',
    build: (ctx, p) => make(ctx, p, ctx.rig.dims.scale, ctx.rig.dims.handSize),
  });
}

held('mug', 'Mug', (ctx, p, u, hs) => {
  const r = hs * 0.55, h = hs * 1.0;
  const cup = cyl(r, r * 0.92, h, 8);
  const handle = prep(new THREE.TorusGeometry(h * 0.26, u * 0.006, 3, 6, PI));
  // semicircle bulging outward (+Z), ends on the cup wall
  handle.applyMatrix4(new THREE.Matrix4().makeRotationZ(-PI / 2));
  handle.applyMatrix4(new THREE.Matrix4().makeRotationY(-PI / 2));
  handle.translate(0, 0, r * 0.95);
  const coffee = at(cyl(r * 0.86, r * 0.86, u * 0.004, 8), [0, h / 2 - u * 0.006, 0]);
  return [
    bindTo(ctx, p, 'hand_R', mergeAll([cup, handle]), material(ctx, color(p, 0, '#e8e2d6')), 'handheld_mug'),
    bindTo(ctx, p, 'hand_R', coffee, material(ctx, color(p, 1, '#5b3a29')), 'handheld_mug_coffee'),
  ];
});

held('wand', 'Wand', (ctx, p, u) => {
  const L = u * 0.26;
  const stick = at(cyl(u * 0.01, u * 0.013, L, 6), [0, L * 0.15, 0]);
  const tipY = L * 0.65 + u * 0.02;
  const star = [at(ball(u * 0.026, 5, 3), [0, tipY, 0])];
  for (let i = 0; i < 4; i++) {
    const a = (i * PI) / 2;
    star.push(at(cyl(0, u * 0.011, u * 0.028, 4), [-Math.sin(a) * u * 0.034, tipY + Math.cos(a) * u * 0.034, 0], [0, 0, a]));
  }
  return [
    bindTo(ctx, p, 'hand_R', stick, material(ctx, color(p, 0, '#7a5230')), 'handheld_wand'),
    bindTo(ctx, p, 'hand_R', mergeAll(star), material(ctx, color(p, 1, '#ffd54a')), 'handheld_wand_star'),
  ];
});

held('flower', 'Flower', (ctx, p, u) => {
  const L = u * 0.2;
  const stem = at(cyl(u * 0.006, u * 0.008, L, 5), [0, L * 0.25, 0]);
  const leafA = at(ball(1, 5, 3), [u * 0.017, u * 0.01, 0], [0, 0, -0.7], [u * 0.02, u * 0.007, u * 0.01]);
  const leafB = at(ball(1, 5, 3), [-u * 0.017, u * 0.045, 0], [0, 0, 0.7], [u * 0.02, u * 0.007, u * 0.01]);
  const headY = L * 0.75 + u * 0.004;
  const petals: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i * PI) / 3;
    petals.push(at(ball(1, 5, 3), [Math.cos(a) * u * 0.026, headY, Math.sin(a) * u * 0.026], [0, -a, 0], [u * 0.02, u * 0.007, u * 0.014]));
  }
  const center = at(ball(u * 0.016, 6, 4), [0, headY + u * 0.003, 0]);
  return [
    bindTo(ctx, p, 'hand_R', mergeAll(petals), material(ctx, color(p, 0, '#f48fb1')), 'handheld_flower_petals'),
    bindTo(ctx, p, 'hand_R', center, material(ctx, color(p, 2, '#f2c230')), 'handheld_flower_center'),
    bindTo(ctx, p, 'hand_R', mergeAll([stem, leafA, leafB]), material(ctx, color(p, 1, '#4c9a3a'), THREE.DoubleSide), 'handheld_flower_stem'),
  ];
});

held('sword', 'Wooden sword', (ctx, p, u) => {
  const bw = u * 0.032, bt = u * 0.01, bl = u * 0.17;
  const guardY = u * 0.04;
  const bladeBase = guardY + u * 0.008;
  const blade = at(slab(bw, bl, bt), [0, bladeBase + bl / 2, 0]);
  const tip = at(cyl(0, 1, u * 0.045, 4, false, PI / 4), [0, bladeBase + bl + u * 0.0225, 0], [0, 0, 0], [bw / 1.414, 1, bt / 1.414]);
  const guard = at(slab(u * 0.08, u * 0.012, u * 0.018), [0, guardY, 0]);
  const grip = cyl(u * 0.008, u * 0.008, u * 0.075, 6);
  const pommel = at(ball(u * 0.012, 5, 3), [0, -u * 0.043, 0]);
  return [
    bindTo(ctx, p, 'hand_R', mergeAll([blade, tip]), material(ctx, color(p, 0, '#c9a06a')), 'handheld_sword'),
    bindTo(ctx, p, 'hand_R', mergeAll([guard, grip, pommel]), material(ctx, color(p, 1, '#6b3f1f')), 'handheld_sword_hilt'),
  ];
});
