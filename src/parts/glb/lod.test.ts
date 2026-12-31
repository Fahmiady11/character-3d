import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import * as THREE from 'three';
import { loadGlbParts, parseGlb, setGlbPartScene } from './loader';
import { MaterialFactory } from '../materials';
import { createDefaultConfig } from '../../config';
import { buildCharacter, countTriangles } from '../../build/buildCharacter';

/**
 * LOD contract (docs/TRI-BUDGET.md §3.2): meshes tagged `cb_lod = 1` are a part's lighter copy, used only
 * when the budget fitter downgrades that slot. No shipped part has one yet, so this builds a test part from
 * the real v2 glasses with a half-triangle `cb_lod` copy.
 */

const PARTS_DIR = resolve(__dirname, '../../../public/parts/v2');
const fetchFs = async (p: string) => {
  const b = await readFile(join(PARTS_DIR, p));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const faceMaterial = new THREE.MeshBasicMaterial({ name: 'face' });
const ID = 'zz-lod-test';

describe('lighter (lod1) variants + triangle budget in buildCharacter', () => {
  let fullTris = 0;
  let lodTris = 0;

  beforeAll(async () => {
    class FakeImageBitmap { constructor(public width = 1024, public height = 1024) {} close() {} }
    vi.stubGlobal('ImageBitmap', FakeImageBitmap);
    vi.stubGlobal('self', globalThis);
    vi.stubGlobal('createImageBitmap', async () => new FakeImageBitmap());
    await loadGlbParts(fetchFs);
    const scene = await parseGlb(await fetchFs('glasses/v2-round.glb'));
    const lods: THREE.Object3D[] = [];
    // the shipped GLB may already carry its own cb_lod copies (pipeline LOD): drop them, the test makes its own
    const shipped: THREE.Object3D[] = [];
    scene.traverse((o) => { if (Number(o.userData.cb_lod) === 1) shipped.push(o); });
    for (const o of shipped) o.removeFromParent();
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry.index) return;
      fullTris += m.geometry.index.count / 3;
      const copy = m.clone();
      const g = m.geometry.clone();
      const keep = Math.floor(g.index!.count / 6) * 3; // half the triangles
      g.setIndex(Array.from(g.index!.array).slice(0, keep));
      copy.geometry = g;
      copy.name = `${m.name}_lod1`;
      copy.userData = { ...m.userData, cb_lod: 1 };
      lodTris += keep / 3;
      lods.push(copy);
    });
    for (const l of lods) scene.add(l);
    setGlbPartScene({ slot: 'glasses', id: ID, label: 'LOD test' }, scene);
  }, 60_000);
  afterAll(() => vi.unstubAllGlobals());

  const config = () => {
    const c = createDefaultConfig();
    c.glasses.preset = ID;
    return c;
  };
  const glassesTris = (b: ReturnType<typeof buildCharacter>) => countTriangles(...b.meshes.filter((m) => m.userData.slot === 'glasses'));
  const opts = (triangleBudget?: number | null) => ({ materials: new MaterialFactory({ faceMaterial }), onMissingPreset: () => {}, triangleBudget });

  it('within budget: full meshes only (lod copies never shown)', () => {
    const b = buildCharacter(config(), opts());
    expect(b.budget.lod1).toEqual([]);
    expect(b.budget.over).toBe(false);
    expect(glassesTris(b)).toBe(fullTris);
    expect(b.budget.total).toBe(countTriangles(b.root));
  });

  it('over budget: the least visible slot with a lighter variant switches to it; nothing is dropped', () => {
    const full = buildCharacter(config(), opts(null));
    const limit = countTriangles(full.root) - 10;
    const b = buildCharacter(config(), opts(limit));
    expect(b.budget.lod1).toEqual(['glasses']);
    expect(glassesTris(b)).toBe(lodTris);
    expect(b.meshes.filter((m) => m.userData.slot === 'glasses').every((m) => m.userData.detail === 'lod1')).toBe(true);
    expect(b.budget.total).toBe(countTriangles(b.root));
    expect(b.budget.over).toBe(false);
    // every slot of the full build is still there
    const slots = (x: typeof b) => [...new Set(x.meshes.map((m) => m.userData.slot))].sort();
    expect(slots(b)).toEqual(slots(full));
  });

  it('impossible budget: stays complete, reports over + the slots that lack a lighter variant', () => {
    const b = buildCharacter(config(), opts(1000));
    expect(b.budget.over).toBe(true);
    // every shipped covering / head part now carries cb_lod copies (pipeline LOD): all of them downgrade
    expect(b.budget.lod1).toEqual(expect.arrayContaining(['glasses', 'hair', 'bottom', 'shoes', 'top']));
    for (const s of ['glasses', 'hair', 'bottom', 'shoes', 'top']) expect(b.budget.missingLod).not.toContain(s);
    expect(b.budget.missingLod).not.toContain('body');
    expect(b.meshes.some((m) => m.userData.slot === 'body')).toBe(true);
  });

  it('triangleBudget null = full detail everywhere', () => {
    const b = buildCharacter(config(), opts(null));
    expect(b.budget.lod1).toEqual([]);
    expect(glassesTris(b)).toBe(fullTris);
  });
});
