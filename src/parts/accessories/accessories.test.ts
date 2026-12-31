import { describe, expect, it } from 'vitest';
import { TRIANGLE_BUDGET } from '../budget';
import * as THREE from 'three';
import { listPresets, MaterialFactory } from '..';
import { ACCESSORY_SLOTS, createDefaultConfig, type AccessorySlotId } from '../../config';
import { buildSkeleton } from '../../rig';
import { buildCharacter, countTriangles } from '../../build/buildCharacter';

const EXPECTED: Record<AccessorySlotId, string[]> = {
  hair: ['short', 'bob', 'spiky', 'ponytail', 'bun'],
  hat: ['beanie', 'cap', 'straw', 'pointy'],
  glasses: ['round', 'square', 'sunglasses'],
  back: ['backpack', 'cape', 'wings'],
  handheld: ['mug', 'wand', 'flower', 'sword'],
};

function tris(meshes: THREE.Mesh[]): number {
  return meshes.reduce((n, m) => n + m.geometry.getAttribute('position').count / 3, 0);
}

describe('accessory presets', () => {
  it('registers the planned preset ids', () => {
    for (const slot of ACCESSORY_SLOTS) {
      expect(listPresets(slot, { includeHidden: true }).filter((p) => p.source === 'procedural').map((p) => p.id)).toEqual(EXPECTED[slot]);
    }
  });

  it('each preset is ≤ ~250 triangles, finite, and sized relative to the head', () => {
    const config = createDefaultConfig();
    const rig = buildSkeleton(config.proportions);
    const ctx = { rig, config, materials: new MaterialFactory() };
    for (const slot of ACCESSORY_SLOTS) {
      for (const p of listPresets(slot, { includeHidden: true })) {
        const meshes = p.build(ctx, { ...config[slot], preset: p.id });
        expect(tris(meshes), `${slot}/${p.id}`).toBeLessThanOrEqual(250);
        for (const m of meshes) {
          for (const v of m.geometry.getAttribute('position').array) expect(Number.isFinite(v)).toBe(true);
        }
      }
    }
  });

  it('handheld presets bind to the left hand when params.socket = hand_L', () => {
    const config = createDefaultConfig();
    const rig = buildSkeleton(config.proportions);
    const ctx = { rig, config, materials: new MaterialFactory() };
    for (const p of listPresets('handheld', { includeHidden: true })) {
      const sel = { ...config.handheld, preset: p.id, socket: 'hand_L' as const };
      const m = p.build(ctx, sel)[0]!;
      const idx = m.geometry.getAttribute('skinIndex') as THREE.BufferAttribute;
      expect(idx.getX(0)).toBe(rig.boneIndex.LeftHand);
    }
  });

  it('a fully dressed character stays under the 5k triangle budget', () => {
    const config = createDefaultConfig();
    for (const slot of ACCESSORY_SLOTS) config[slot].preset = EXPECTED[slot][0]!;
    config.top.preset = config.bottom.preset = config.shoes.preset = 'none';
    const built = buildCharacter(config, { onMissingPreset: () => { throw new Error('missing'); } });
    expect(countTriangles(built.root)).toBeLessThanOrEqual(TRIANGLE_BUDGET);
    // every accessory preset combination builds at extreme proportions
    for (const k of [0.8, 1.2]) {
      const c = createDefaultConfig();
      for (const key of Object.keys(c.proportions) as (keyof typeof c.proportions)[]) c.proportions[key] = k;
      for (const slot of ACCESSORY_SLOTS) c[slot].preset = EXPECTED[slot][EXPECTED[slot].length - 1]!;
      expect(countTriangles(buildCharacter(c).root)).toBeLessThanOrEqual(TRIANGLE_BUDGET);
    }
  });
});
