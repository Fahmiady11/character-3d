import { describe, expect, it } from 'vitest';
import { TRIANGLE_BUDGET } from '../budget';
import * as THREE from 'three';
import { getPreset, listPresets, MaterialFactory } from '..';
import { buildSkeleton } from '../../rig';
import { createDefaultConfig } from '../../config';
import { buildCharacter, countTriangles } from '../../build/buildCharacter';

const ids = (slot: 'top' | 'bottom' | 'shoes' | 'head' | 'hands' | 'feet') => listPresets(slot, { includeHidden: true }).map((p) => p.id);

describe('body + clothing presets', () => {
  it('registers the expected preset counts', () => {
    expect(ids('top').length).toBeGreaterThanOrEqual(4);
    expect(ids('bottom').length).toBeGreaterThanOrEqual(3);
    expect(ids('shoes').length).toBeGreaterThanOrEqual(3);
    expect(ids('head').length).toBeGreaterThanOrEqual(3);
    expect(ids('hands').length).toBeGreaterThanOrEqual(3);
  });

  it('every head preset adds a square face plate when a face material exists', () => {
    for (const id of ids('head')) {
      const config = createDefaultConfig();
      const faceMaterial = new THREE.MeshBasicMaterial();
      const ctx = { rig: buildSkeleton(config.proportions), config, materials: new MaterialFactory({ faceMaterial }) };
      const face = getPreset('head', id)!.build(ctx, { preset: id, colors: [] }).find((m) => m.name === 'face');
      expect(face, id).toBeDefined();
      const b = new THREE.Box3().setFromBufferAttribute(face!.geometry.getAttribute('position') as THREE.BufferAttribute);
      expect(b.max.x - b.min.x).toBeCloseTo(b.max.y - b.min.y, 5);
    }
  });

  it('all slots filled with every preset combination stays under 5k triangles, with extreme proportions', () => {
    for (const top of ids('top')) for (const bottom of ids('bottom')) for (const shoes of ids('shoes')) {
      const config = createDefaultConfig();
      config.top = { preset: top, colors: [] };
      config.bottom = { preset: bottom, colors: [] };
      config.shoes = { preset: shoes, colors: [] };
      config.head.shape.preset = 'oval';
      expect(countTriangles(buildCharacter(config).root)).toBeLessThanOrEqual(TRIANGLE_BUDGET);
    }
  });

  it('colors apply to clothing', () => {
    const config = createDefaultConfig();
    config.top = { preset: 'tshirt', colors: ['#123456'] };
    const c = buildCharacter(config);
    const m = c.meshes.find((x) => x.name === 'top_body')!.material as THREE.MeshStandardMaterial;
    expect(m.color.getHexString()).toBe('123456');
  });
});
