import { describe, expect, it } from 'vitest';
import { TRIANGLE_BUDGET } from './budget';
import * as THREE from 'three';
import { allPresets, collectMaterials, LEGACY_BODY_SLOTS, V2_PARTS, listPresets, MaterialFactory, registerPreset } from '.';
import { ACCESSORY_SLOTS, createDefaultConfig, MESH_SLOTS, PROPORTION_RANGE, type AccessorySlotId } from '../config';
import { buildSkeleton } from '../rig';
import { buildCharacter, countTriangles } from '../build/buildCharacter';

describe('parts registry', () => {
  it('keeps the v1 body-part presets registered (hidden) as the body fallback', () => {
    for (const s of LEGACY_BODY_SLOTS) {
      expect(listPresets(s).length).toBe(0);
      expect(listPresets(s, { includeHidden: true }).length, s).toBeGreaterThan(0);
    }
    expect(listPresets('body').map((p) => p.id)).toEqual(['v2-chibi']);
    expect(listPresets('body', { includeHidden: true }).map((p) => p.id)).toContain('procedural');
  });

  it('rejects duplicates and the reserved id', () => {
    const p = listPresets('head', { includeHidden: true })[0]!;
    expect(() => registerPreset(p)).toThrow();
    expect(() => registerPreset({ ...p, id: 'none' })).toThrow();
  });

  it('every registered preset builds and rigid-binds to valid bones', () => {
    const config = createDefaultConfig();
    const rig = buildSkeleton(config.proportions);
    const ctx = { rig, config, materials: new MaterialFactory() };
    const presets = allPresets();
    expect(presets.length).toBeGreaterThan(0);
    for (const p of presets) {
      expect([...MESH_SLOTS, ...LEGACY_BODY_SLOTS] as string[]).toContain(p.slot);
      const sel = (ACCESSORY_SLOTS as readonly string[]).includes(p.slot)
        ? { ...config[p.slot as AccessorySlotId], preset: p.id } : { preset: p.id, colors: [] };
      const meshes = p.build(ctx, sel);
      // v2 GLB presets without a procedural fallback (cap, glasses) are empty until their GLB loads
      if (!(p.source === 'glb' && !V2_PARTS.find((v) => v.id === p.id)?.fallback)) {
        expect(meshes.length, `${p.slot}/${p.id}`).toBeGreaterThan(0);
      }
      for (const m of meshes) {
        expect(m.isSkinnedMesh).toBe(true);
        expect(m.skeleton).toBe(rig.skeleton);
        const idx = m.geometry.getAttribute('skinIndex') as THREE.BufferAttribute;
        const w = m.geometry.getAttribute('skinWeight') as THREE.BufferAttribute;
        expect(idx.count).toBe(m.geometry.getAttribute('position').count);
        const bone0 = idx.getX(0);
        expect(bone0).toBeLessThan(rig.skeleton.bones.length);
        if (p.id === 'procedural' || p.source === 'glb') continue; // composed of rigid parts / smooth-skinned v2
        for (let i = 0; i < idx.count; i++) {
          expect(idx.getX(i)).toBe(bone0); // rigid: one bone per mesh
          expect(w.getX(i)).toBe(1);
        }
      }
    }
  });
});

describe('buildCharacter', () => {
  it('builds the default character with meshes, skeleton and idle clip', () => {
    const c = buildCharacter(createDefaultConfig(), { onMissingPreset: () => { throw new Error('missing'); } });
    expect(c.meshes.length).toBeGreaterThan(10);
    expect(c.clips.map((k) => k.name)).toContain('idle');
    const box = new THREE.Box3().setFromObject(c.root);
    expect(box.max.y).toBeGreaterThan(0.9);
    expect(box.max.y).toBeLessThan(1.1);
    expect(box.min.y).toBeGreaterThan(-0.03);
  });

  it('stays under the triangle budget (26.5k, Q70) at extreme proportions', () => {
    for (const k of [0, 1]) {
      const config = createDefaultConfig();
      for (const p of Object.keys(config.proportions) as (keyof typeof config.proportions)[]) {
        config.proportions[p] = k ? PROPORTION_RANGE[p].max : PROPORTION_RANGE[p].min;
      }
      expect(countTriangles(buildCharacter(config).root)).toBeLessThanOrEqual(TRIANGLE_BUDGET);
    }
  });

  it('clips only target existing bones', () => {
    const c = buildCharacter(createDefaultConfig());
    const names = new Set(c.skeleton.bones.map((b) => b.name));
    for (const clip of c.clips) {
      for (const t of clip.tracks) {
        expect(names.has(THREE.PropertyBinding.parseTrackName(t.name).nodeName)).toBe(true);
      }
      expect(clip.validate()).toBe(true);
    }
  });
});

describe('MaterialFactory cache', () => {
  it('prune keeps only materials used by the latest build (colour drags do not accumulate)', () => {
    const materials = new MaterialFactory();
    const cfg = createDefaultConfig();
    let built = buildCharacter(cfg, { materials });
    const base = materials.size;
    const disposed: THREE.Material[] = [];
    for (let i = 0; i < 20; i++) {
      cfg.skin.color = `#${(0x102030 + i * 0x010101).toString(16)}`;
      built = buildCharacter(cfg, { materials });
      const used = collectMaterials(built.root);
      for (const m of [...collectMaterials(built.root)]) m.addEventListener('dispose', () => disposed.push(m));
      materials.prune(used);
      expect(materials.size).toBeLessThanOrEqual(base);
    }
    for (const m of collectMaterials(built.root)) expect(disposed).not.toContain(m);
    expect(disposed.length).toBeGreaterThan(0);
  });
});
