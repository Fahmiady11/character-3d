import { createDefaultConfig } from './defaults';
import {
  ACCESSORY_SLOTS, BODY_FRAMES, BODY_TYPES, HEAD_SHAPES, MESH_SLOTS, NONE, OPTIONAL_SLOTS, PROPORTION_RANGE, SKIN_SWATCHES,
  type CharacterConfig, type Color, type MeshSlotId, type Proportions,
} from './schema';
import { listPresets } from '../parts/registry';

/** Returns a float in [0, 1). */
export type Rng = () => number;

/** Small deterministic PRNG (mulberry32) — handy for tests / shareable seeds. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HAIR_COLORS: Color[] = ['#2b1d16', '#4a3020', '#7a4b2a', '#c98b3a', '#e8c872', '#b8b2a8', '#c44d3a', '#5b6fa8', '#d987b0'];
const CLOTH_COLORS: Color[] = [
  '#7fb3d5', '#5d6d7e', '#e3a857', '#a0522d', '#6f9e6a', '#8a6fb0', '#d9776b', '#f2d16b',
  '#4b5568', '#e8d7a8', '#b23a3a', '#5f7fa3', '#9aa5b1', '#3d3030', '#f0efe9', '#77b8a8',
];
const EYE_COLORS: Color[] = ['#2b2118', '#1f2a44', '#2e4a2e', '#4a2e1f'];
const CHEEK_COLORS: Color[] = ['#f29a8c', '#ef8a7a', '#f4a6b8', '#e8907a'];

/** Chance an optional slot is left empty. */
const EMPTY_CHANCE: Partial<Record<MeshSlotId, number>> = {
  top: 0.1, outer: 0.7, bottom: 0.1, shoes: 0.2, hair: 0.1, hat: 0.55, glasses: 0.65, back: 0.6, handheld: 0.5,
};

const pick = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length) % list.length]!;

function round(v: number, step: number): number {
  return Math.round(v / step) * step;
}

/**
 * Random but valid config. Preset ids are drawn from the live registry
 * (`listPresets(slot)`), so presets added later are picked up automatically.
 * Import '../parts' first so the registry is populated.
 */
export function randomConfig(rng: Rng = Math.random): CharacterConfig {
  const c = createDefaultConfig();
  c.name = 'Character';
  const sw = pick(rng, SKIN_SWATCHES);
  c.skin = { color: sw.color, swatch: sw.id };
  c.body.type = { preset: pick(rng, BODY_TYPES), weights: {} };
  c.head.shape = { preset: pick(rng, HEAD_SHAPES), weights: {} };

  for (const k of Object.keys(c.proportions) as (keyof Proportions)[]) {
    const { min, max, step } = PROPORTION_RANGE[k];
    // Bias towards the middle of the range so results stay cute.
    const t = (rng() + rng()) / 2;
    c.proportions[k] = Number(round(min + (max - min) * t, step).toFixed(2));
  }

  const hair = pick(rng, HAIR_COLORS);
  for (const slot of MESH_SLOTS) {
    const presets = listPresets(slot);
    const optional = (OPTIONAL_SLOTS as readonly MeshSlotId[]).includes(slot);
    const sel = c[slot];
    if (presets.length === 0) {
      if (optional) sel.preset = NONE;
      continue;
    }
    sel.preset = optional && rng() < (EMPTY_CHANCE[slot] ?? 0.3) ? NONE : pick(rng, presets).id;
    if (optional) {
      sel.colors = slot === 'hair'
        ? [hair]
        : [pick(rng, CLOTH_COLORS), pick(rng, CLOTH_COLORS)];
    }
  }

  for (const slot of ACCESSORY_SLOTS) {
    const a = c[slot];
    a.offset = [0, 0, 0];
    a.rotation = [0, 0, 0];
    a.scale = 1;
  }

  c.face.eyes.color = pick(rng, EYE_COLORS);
  c.face.brows.color = hair;
  c.face.cheeks.color = pick(rng, CHEEK_COLORS);
  c.body.frame = { preset: pick(rng, BODY_FRAMES), weights: {} };   // drawn last: earlier draws stay stable
  return c;
}
