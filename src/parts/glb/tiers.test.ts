/**
 * Quality tiers (SPEC Q77, docs/ARCHITECTURE.md "Quality tiers") against SYNTHETIC GLBs (no shipped part has a HI copy
 * yet), exported with GLTFExporter and loaded through the real manifest path (`loadGlbParts`):
 * - body: STD grid (`_vid` = vertex id) + HI grid (2× denser, `cb_lod = 'hi'`, `_CB_SRC_INDEX` = STD vertex id) + an
 *   STD-only eye mesh (no HI counterpart → kept in HI builds), shared `head_square` morph;
 * - top: STD + HI + LITE boxes, covering the upper half of the body grid (`coverBody`);
 * - hair: STD / HI / LITE × `cb_variant` nohat/hat, HI weighted partly to a hair bone (Hair_Bang_01);
 * - hat: STD + HI.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import '..';
import { loadGlbParts } from './loader';
import { templateFromScene, parseLod, meshKey } from './template';
import { templateMeshes, tierTriangles } from './build';
import { createDefaultConfig, type CharacterConfig } from '../../config';
import { NONE, type MeshSlotId } from '../../config/schema';
import { buildCharacter, countTriangles } from '../../build/buildCharacter';
import { buildSkeleton } from '../../rig/skeleton';
import { boneName } from '../../rig/bones';
import { HAIR_INDEX_BASE } from '../../rig/hairBones';
import { DOWNGRADE_ORDER, HI_BUDGET, budgetMessage, tierLabel } from '../budget';
import { exportGlb } from '../../export/exportGlb';
import { exportBuildOptions } from '../../export/quality';
import { parseGlb } from './loader';
import { DEFAULT_VIEW, sanitizeView } from '../../ui/previewStore';

const N = 9; // STD body grid N×N vertices; HI = (2N-1)²
const M = 2 * N - 1;
const COVER_ROWS = 4; // top covers STD rows iy < COVER_ROWS

interface MeshSpec {
  name: string;
  geometry: THREE.BufferGeometry;
  material: string;
  /** [bone name, weight] (≤ 4). */
  weights: [string, number][];
  userData?: Record<string, unknown>;
  morph?: string;
}

const rig0 = () => {
  const rig = buildSkeleton(createDefaultConfig().proportions);
  rig.root.updateMatrixWorld(true);
  return rig;
};

async function glb(specs: MeshSpec[], withHairBone = false): Promise<ArrayBuffer> {
  const rig = rig0();
  const scene = new THREE.Group();
  scene.add(rig.root);
  const bones = [...rig.skeleton.bones];
  if (withHairBone) {
    const b = new THREE.Bone();
    b.name = 'Hair_Bang_01';
    b.position.set(0, 0.25, 0.14);
    rig.bones.Head.add(b);
    bones.push(b);
  }
  rig.root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  for (const s of specs) {
    const g = s.geometry;
    const n = g.getAttribute('position').count;
    const si: number[] = [];
    const sw: number[] = [];
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 4; k++) {
        const w = s.weights[k];
        si.push(w ? bones.findIndex((b) => b.name === w[0]) : 0);
        sw.push(w ? w[1] : 0);
      }
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    if (s.morph) {
      g.morphAttributes.position = [new THREE.Float32BufferAttribute(new Array(n * 3).fill(0).map((_, i) => (i % 3 === 0 ? 0.002 : 0)), 3)];
      g.morphTargetsRelative = true;
    }
    const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ name: s.material, color: '#c0a080' }));
    m.name = s.name;
    if (s.morph) {
      m.morphTargetDictionary = { [s.morph]: 0 };
      m.morphTargetInfluences = [0];
    }
    Object.assign(m.userData, s.userData ?? {});
    m.bind(skeleton, new THREE.Matrix4());
    scene.add(m);
  }
  scene.updateMatrixWorld(true);
  return (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer;
}

const spine = (): [string, number][] => [[boneName('Spine1'), 1]];
const head = (): [string, number][] => [[boneName('Head'), 1]];

function grid(n: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(0.3, 0.3, n - 1, n - 1);
  g.translate(0, 0.45, 0.12);
  g.deleteAttribute('uv');
  return g;
}
/** Row of a STD vertex id (PlaneGeometry: row-major, ix fastest). */
const rowOf = (vid: number) => Math.floor(vid / N);
/** STD vertex a HI grid vertex derives from (nearest; ties → lower index). */
const srcOf = (i: number) => (Math.floor(i / M) >> 1) * N + ((i % M) >> 1);

function box(size: number, seg: number, y: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(size, size, size, seg, seg, seg);
  g.translate(0, y, 0);
  g.deleteAttribute('uv');
  return g;
}
/** `n` triangles (indexed soup of distinct tiny triangles). */
function tris(n: number, y: number): THREE.BufferGeometry {
  const pos: number[] = [];
  for (let t = 0; t < n; t++) pos.push(t * 1e-3, y, 0, t * 1e-3 + 5e-4, y, 0, t * 1e-3, y + 5e-4, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(Array.from({ length: n * 3 }, (_, i) => i));
  g.computeVertexNormals();
  return g;
}
const triCount = (g: THREE.BufferGeometry) => g.index!.count / 3;

// ---- synthetic parts -------------------------------------------------------------------------------------------
const BODY_STD = grid(N);
const BODY_HI = grid(M);
BODY_STD.setAttribute('_vid', new THREE.Float32BufferAttribute(Array.from({ length: N * N }, (_, i) => i), 1));
BODY_HI.setAttribute('_cb_src_index', new THREE.Float32BufferAttribute(Array.from({ length: M * M }, (_, i) => srcOf(i)), 1));
const EYE = box(0.02, 1, 0.75);

const TOP = { std: 100, hi: 400, lite: 40 };
const HAIR = { std: 200, hi: 800, lite: 60, hatStd: 50, hatHi: 150 };
const HAT = { std: 120, hi: 480 };

const coverRuns = [0, COVER_ROWS * N]; // STD ids 0 .. COVER_ROWS*N-1 (rows iy < COVER_ROWS)

const FILES: Record<string, () => Promise<ArrayBuffer>> = {
  'body/zz-body.glb': () => glb([
    { name: 'body', geometry: BODY_STD.clone(), material: 'skin', weights: spine(), morph: 'head_square' },
    { name: 'body_hi', geometry: BODY_HI.clone(), material: 'skin', weights: spine(), morph: 'head_square', userData: { cb_lod: 'hi' } },
    { name: 'eye', geometry: EYE.clone(), material: 'eye', weights: head() },
  ]),
  'top/zz-top.glb': () => glb([
    { name: 'top', geometry: tris(TOP.std, 0.5), material: 'main', weights: spine() },
    { name: 'top_hi', geometry: tris(TOP.hi, 0.5), material: 'main', weights: spine(), userData: { cb_lod: 'hi' } },
    { name: 'top_lod1', geometry: tris(TOP.lite, 0.5), material: 'main', weights: spine(), userData: { cb_lod: 1 } },
  ]),
  'hair/zz-hair.glb': () => glb([
    { name: 'hair', geometry: tris(HAIR.std, 0.8), material: 'hair', weights: head(), morph: 'glasses_tuck', userData: { cb_variant: 'nohat' } },
    { name: 'hair_hi', geometry: tris(HAIR.hi, 0.8), material: 'hair', weights: [[boneName('Head'), 0.5], ['Hair_Bang_01', 0.5]], morph: 'glasses_tuck', userData: { cb_variant: 'nohat', cb_lod: 'hi' } },
    { name: 'hair_lod1', geometry: tris(HAIR.lite, 0.8), material: 'hair', weights: head(), morph: 'glasses_tuck', userData: { cb_variant: 'nohat', cb_lod: 1 } },
    { name: 'under', geometry: tris(HAIR.hatStd, 0.8), material: 'hair', weights: head(), morph: 'glasses_tuck', userData: { cb_variant: 'hat' } },
    { name: 'under_hi', geometry: tris(HAIR.hatHi, 0.8), material: 'hair', weights: head(), morph: 'glasses_tuck', userData: { cb_variant: 'hat', cb_lod: 'hi' } },
  ], true),
  'hat/zz-hat.glb': () => glb([
    { name: 'cap', geometry: tris(HAT.std, 0.9), material: 'main', weights: head() },
    { name: 'cap_hi', geometry: tris(HAT.hi, 0.9), material: 'main', weights: head(), userData: { cb_lod: 'hi' } },
  ]),
};

const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o)).buffer as ArrayBuffer;
const MANIFEST: Record<string, unknown> = {
  'manifest.json': { version: 3, slots: ['body', 'top', 'hair', 'hat'] },
  'body/manifest.json': { version: 3, slot: 'body', parts: [{ id: 'zz-body', label: 'Tier body', file: 'zz-body.glb' }] },
  'top/manifest.json': { version: 3, slot: 'top', parts: [{ id: 'zz-top', label: 'Tier top', file: 'zz-top.glb', coverBody: coverRuns }] },
  'hair/manifest.json': { version: 3, slot: 'hair', parts: [{ id: 'zz-hair', label: 'Tier hair', file: 'zz-hair.glb' }] },
  'hat/manifest.json': { version: 3, slot: 'hat', parts: [{ id: 'zz-hat', label: 'Tier hat', file: 'zz-hat.glb' }] },
};

function cfg(mut?: (c: CharacterConfig) => void): CharacterConfig {
  const c = createDefaultConfig();
  for (const s of ['top', 'outer', 'bottom', 'shoes', 'hair', 'hat', 'glasses', 'back', 'handheld'] as const) c[s].preset = NONE;
  c.body.preset = 'zz-body';
  c.top.preset = 'zz-top';
  c.hair.preset = 'zz-hair';
  mut?.(c);
  return c;
}
type Q = 'hi' | 'std' | 'lite';
const build = (c: CharacterConfig, quality?: Q, triangleBudget?: number | null) =>
  buildCharacter(c, { onMissingPreset: () => {}, quality, triangleBudget });
const slotTris = (b: ReturnType<typeof build>, s: MeshSlotId) => countTriangles(...b.meshes.filter((m) => m.userData.slot === s));
const named = (b: ReturnType<typeof build>, n: string) => b.meshes.find((m) => m.name === n);

/** Body triangles left after culling STD ids of rows < COVER_ROWS, for a grid geometry + its vertex → STD id map. */
function expectedBodyTris(g: THREE.BufferGeometry, vidOf: (i: number) => number, covered: boolean): number {
  const idx = g.index!.array;
  let n = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const hidden = [idx[t]!, idx[t + 1]!, idx[t + 2]!].every((v) => rowOf(vidOf(v)) < COVER_ROWS);
    if (!(covered && hidden)) n++;
  }
  return n;
}

beforeAll(async () => {
  const n = await loadGlbParts(async (p) => (p in MANIFEST ? enc(MANIFEST[p]) : FILES[p]!()), (e, f) => { throw new Error(`${f}: ${e}`); });
  expect(n).toBe(4);
}, 60_000);

describe('cb_lod parsing + template keeps all tiers', () => {
  it('parseLod: hi (any case) / 1 / absent', () => {
    expect(parseLod('hi')).toBe('hi');
    expect(parseLod('HI')).toBe('hi');
    expect(parseLod(1)).toBe(1);
    expect(parseLod('1')).toBe(1);
    expect(parseLod(0)).toBeUndefined();
    expect(parseLod(undefined)).toBeUndefined();
    expect(parseLod('lite')).toBeUndefined();
  });

  it('meshKey pairs tier copies by name (suffixes stripped) + variant, cb_key wins', () => {
    expect(meshKey('hair_hi', 'nohat')).toBe(meshKey('hair', 'nohat'));
    expect(meshKey('hair_lod1_x.001', undefined)).toBe(meshKey('hair', undefined));
    expect(meshKey('under_hi', 'hat')).not.toBe(meshKey('under', 'nohat'));
    expect(meshKey('whatever', undefined, 'body')).toBe('|body');
  });

  it('hair template: STD/HI/LITE × hat/nohat; per-tier triangles per hat state', async () => {
    const tpl = templateFromScene(await parseGlb(await FILES['hair/zz-hair.glb']!()), 'hair');
    expect(tpl.meshes.map((m) => [m.name, m.lod ?? 'std', m.variant])).toEqual([
      ['hair', 'std', 'nohat'], ['hair_hi', 'hi', 'nohat'], ['hair_lod1', 1, 'nohat'], ['under', 'std', 'hat'], ['under_hi', 'hi', 'hat'],
    ]);
    const noHat = { config: cfg() };
    const withHat = { config: cfg((c) => { c.hat.preset = 'zz-hat'; }) };
    expect(tierTriangles(tpl, noHat, 'hi')).toBe(HAIR.hi);
    expect(tierTriangles(tpl, noHat, 'std')).toBe(HAIR.std);
    expect(tierTriangles(tpl, noHat, 'lite')).toBe(HAIR.lite);
    expect(tierTriangles(tpl, withHat, 'hi')).toBe(HAIR.hatHi);
    expect(tierTriangles(tpl, withHat, 'std')).toBe(HAIR.hatStd);
    // hat variant has no LITE copy: the part has lod1 copies, so the lite build is lod1-only (as before Q77)
    expect(tierTriangles(tpl, withHat, 'lite')).toBe(0);
    expect(templateMeshes(tpl, { ...withHat, detail: 'hi' }).map((m) => m.name)).toEqual(['under_hi']);
  });

  it('body template: HI keeps STD-only meshes (eye); cb_src_index → _vid; HI without the tier → null', async () => {
    const tpl = templateFromScene(await parseGlb(await FILES['body/zz-body.glb']!()), 'body');
    const hi = templateMeshes(tpl, { config: cfg(), detail: 'hi' });
    expect(hi.map((m) => m.name)).toEqual(['body_hi', 'eye']);
    const g = hi[0]!.geometry;
    expect(g.getAttribute('_cb_src_index')).toBeUndefined();
    const vid = g.getAttribute('_vid');
    expect(vid.count).toBe(M * M);
    for (let i = 0; i < vid.count; i++) expect(vid.getX(i)).toBe(srcOf(i));
    expect(hi[0]!.morphNames).toEqual(['head_square']);
    expect(tierTriangles(tpl, { config: cfg() }, 'lite')).toBeNull();
  });

  it('cb_src_index as an extras array works too; a wrong length throws', async () => {
    const scene = await parseGlb(await FILES['body/zz-body.glb']!());
    let hiMesh: THREE.Mesh | undefined;
    scene.traverse((o) => { if (o.name === 'body_hi') hiMesh = o as THREE.Mesh; });
    hiMesh!.geometry.deleteAttribute('_cb_src_index');
    hiMesh!.userData.cb_src_index = Array.from({ length: M * M }, (_, i) => srcOf(i));
    const tpl = templateFromScene(scene, 'body');
    const vid = tpl.meshes.find((m) => m.lod === 'hi')!.geometry.getAttribute('_vid');
    expect(vid.getX(M * M - 1)).toBe(N * N - 1);
    hiMesh!.userData.cb_src_index = [1, 2, 3];
    expect(() => templateFromScene(scene, 'body')).toThrow(/cb_src_index/);
  });
});

describe('tier selection + fallback in buildCharacter', () => {
  it('default quality is STD (thumbnails, tests): no HI meshes', () => {
    const b = build(cfg());
    expect(b.budget.tier).toBe('std');
    expect(slotTris(b, 'top')).toBe(TOP.std);
    expect(slotTris(b, 'hair')).toBe(HAIR.std);
    expect(named(b, 'body')).toBeDefined();
    expect(named(b, 'body_hi')).toBeUndefined();
  });

  it('HI: every part with a HI copy builds HI; STD-only meshes kept; report slotTier', () => {
    const b = build(cfg(), 'hi');
    expect(slotTris(b, 'top')).toBe(TOP.hi);
    expect(slotTris(b, 'hair')).toBe(HAIR.hi);
    expect(named(b, 'body_hi')).toBeDefined();
    expect(named(b, 'body')).toBeUndefined();
    expect(named(b, 'eye')).toBeDefined(); // face3d region without a HI copy
    expect(b.budget.slotTier).toEqual({ body: 'hi', top: 'hi', hair: 'hi' });
    expect(b.budget.lod1).toEqual([]);
    expect(b.budget.limit).toBe(HI_BUDGET);
    expect(tierLabel(b.budget)).toBe('High');
    expect(b.meshes.filter((m) => m.userData.slot === 'top').every((m) => m.userData.detail === 'hi')).toBe(true);
  });

  it('HI falls back to STD per part when the part has no HI copy (procedural shoes)', () => {
    const b = build(cfg((c) => { c.shoes.preset = 'sneakers'; }), 'hi');
    expect(b.budget.slotTier!.shoes).toBe('std');
    expect(b.budget.slotTier!.top).toBe('hi');
    expect(tierLabel(b.budget)).toBe('High (mixed)');
    expect(b.budget.missingLod).toEqual([]);
  });

  it('LITE: lod1 copies where shipped, STD elsewhere (body has no LITE)', () => {
    const b = build(cfg(), 'lite');
    expect(slotTris(b, 'top')).toBe(TOP.lite);
    expect(slotTris(b, 'hair')).toBe(HAIR.lite);
    expect(named(b, 'body')).toBeDefined();
    expect(b.budget.slotTier).toEqual({ body: 'std', top: 'lite', hair: 'lite' });
  });

  it('hat on: hair swaps to its hat variant at every tier', () => {
    const c = cfg((x) => { x.hat.preset = 'zz-hat'; });
    expect(slotTris(build(c, 'hi'), 'hair')).toBe(HAIR.hatHi);
    expect(slotTris(build(c, 'std'), 'hair')).toBe(HAIR.hatStd);
    expect(slotTris(build(c, 'hi'), 'hat')).toBe(HAT.hi);
  });

  it('hair bones survive on HI (template-level joints, HI mesh weighted to Hair_Bang_01)', () => {
    const b = build(cfg(), 'hi');
    expect(Object.keys(b.rig.hair?.bones ?? {})).toEqual(['Hair_Bang_01']);
    const hi = named(b, 'hair_hi')!;
    const hairIdx = b.skeleton.bones.findIndex((x) => x.name === 'Hair_Bang_01');
    expect(hairIdx).toBeGreaterThanOrEqual(HAIR_INDEX_BASE);
    const si = hi.geometry.getAttribute('skinIndex');
    expect([0, 1, 2, 3].map((k) => si.getComponent(0, k))).toContain(hairIdx);
    expect(hi.skeleton).toBe(b.skeleton);
  });

  it('morph targets carried on HI meshes and set from the config', () => {
    const b = build(cfg((c) => { c.head.shape.preset = 'square'; }), 'hi');
    const body = named(b, 'body_hi')!;
    expect(body.morphTargetDictionary).toEqual({ head_square: 0 });
    expect(body.morphTargetInfluences![0]).toBeGreaterThan(0);
  });
});

describe('HI budget: drop to STD in the downgrade order', () => {
  const full = () => build(cfg((c) => { c.hat.preset = 'zz-hat'; }), 'hi', null);

  it('over the limit: hat (before hair, before top) drops to STD first; body never', () => {
    const f = full();
    const total = countTriangles(f.root);
    const c = cfg((x) => { x.hat.preset = 'zz-hat'; });
    const one = build(c, 'hi', total - 1);
    expect(one.budget.lod1).toEqual(['hat']);
    expect(one.budget.slotTier!.hat).toBe('std');
    expect(slotTris(one, 'hat')).toBe(HAT.std);
    expect(one.budget.over).toBe(false);
    expect(budgetMessage(one.budget)).toMatch(/^Standard detail used for hat/);
    expect(tierLabel(one.budget)).toBe('High (mixed)');

    const two = build(c, 'hi', total - (HAT.hi - HAT.std) - 1);
    expect(two.budget.lod1).toEqual(['hat', 'hair']);
    const all = build(c, 'hi', 10);
    expect(all.budget.lod1).toEqual(DOWNGRADE_ORDER.filter((s) => ['hat', 'hair', 'top'].includes(s)));
    expect(all.budget.over).toBe(true);
    expect(all.budget.slotTier!.body).toBe('hi');
    expect(slotTris(all, 'top')).toBe(TOP.std); // HI → STD, never further to LITE
    expect(all.budget.total).toBe(countTriangles(all.root));
  });

  it('default HI limit is HI_BUDGET (synthetic character is well under it: no drop)', () => {
    expect(build(cfg((c) => { c.hat.preset = 'zz-hat'; }), 'hi').budget.lod1).toEqual([]);
  });

  it('STD keeps the old behaviour: over budget → LITE copies', () => {
    const c = cfg();
    const total = countTriangles(build(c, 'std', null).root);
    const b = build(c, 'std', total - 1);
    expect(b.budget.lod1).toEqual(['hair']);
    expect(b.budget.slotTier!.hair).toBe('lite');
  });
});

describe('cover culling on the HI body (cb_src_index → STD cover ids)', () => {
  it('top off: whole body, both tiers', () => {
    const c = cfg((x) => { x.top.preset = NONE; });
    expect(slotTris(build(c, 'std'), 'body')).toBe(triCount(BODY_STD) + triCount(EYE));
    expect(slotTris(build(c, 'hi'), 'body')).toBe(triCount(BODY_HI) + triCount(EYE));
  });

  it('top on: STD culls by _vid, HI culls by the translated STD ids', () => {
    const std = build(cfg(), 'std');
    const hi = build(cfg(), 'hi');
    const expStd = expectedBodyTris(BODY_STD, (i) => i, true);
    const expHi = expectedBodyTris(BODY_HI, srcOf, true);
    expect(expStd).toBeLessThan(triCount(BODY_STD));
    expect(expHi).toBeLessThan(triCount(BODY_HI));
    expect(named(std, 'body')!.geometry.index!.count / 3).toBe(expStd);
    expect(named(hi, 'body_hi')!.geometry.index!.count / 3).toBe(expHi);
    // the culled area matches: same fraction of the grid (HI quadrants inherit their STD corner)
    expect(Math.abs(expHi / triCount(BODY_HI) - expStd / triCount(BODY_STD))).toBeLessThan(0.1);
    expect(named(hi, 'body_hi')!.geometry.getAttribute('_vid')).toBeUndefined();
  });
});

describe('export tiers', () => {
  const trisOfGlb = async (buf: ArrayBuffer) => {
    const scene = await parseGlb(buf);
    let n = 0;
    let morphs = 0;
    let skinned = 0;
    scene.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      n += m.geometry.index ? m.geometry.index.count / 3 : m.geometry.getAttribute('position').count / 3;
      if (m.morphTargetDictionary && Object.keys(m.morphTargetDictionary).length) morphs++;
      if (m.isSkinnedMesh) skinned++;
    });
    let hairBone = false;
    scene.traverse((o) => { if (o.name === 'Hair_Bang_01') hairBone = true; });
    return { n, morphs, skinned, hairBone };
  };

  it('exportBuildOptions: High ignores the budget; Standard/Lite keep it unless ignored', () => {
    expect(exportBuildOptions('hi', false)).toEqual({ quality: 'hi', triangleBudget: null });
    expect(exportBuildOptions('std', false)).toEqual({ quality: 'std' });
    expect(exportBuildOptions('lite', false)).toEqual({ quality: 'lite' });
    expect(exportBuildOptions('std', true)).toEqual({ quality: 'std', triangleBudget: null });
  });

  it('High exports HI meshes + morphs + skins + hair bones, even over HI_BUDGET', async () => {
    const c = cfg((x) => { x.shoes.preset = 'sneakers'; });
    const hi = buildCharacter(c, { onMissingPreset: () => {}, ...exportBuildOptions('hi', false) });
    expect(hi.budget.limit).toBe(Infinity);
    expect(hi.budget.slotTier).toMatchObject({ body: 'hi', top: 'hi', hair: 'hi', shoes: 'std' });
    const out = await trisOfGlb(await exportGlb(hi.root));
    expect(out.n).toBe(countTriangles(hi.root));
    expect(out.morphs).toBeGreaterThan(0);
    expect(out.skinned).toBe(hi.meshes.length);
    expect(out.hairBone).toBe(true);

    const std = buildCharacter(c, { onMissingPreset: () => {}, ...exportBuildOptions('std', false) });
    const outStd = await trisOfGlb(await exportGlb(std.root));
    expect(outStd.n).toBe(countTriangles(std.root));
    expect(out.n).toBeGreaterThan(outStd.n);
  }, 30_000);
});

describe('viewport quality setting', () => {
  it('defaults to High, persisted value validated', () => {
    expect(DEFAULT_VIEW.quality).toBe('hi');
    expect(sanitizeView({ quality: 'lite' }).quality).toBe('lite');
    expect(sanitizeView({ quality: 'ultra' }).quality).toBe('hi');
  });
});

describe('glasses tuck (SPEC Q76b)', () => {
  const tuck = (b: ReturnType<typeof build>) => b.meshes.filter((m) => m.userData.slot === 'hair')
    .map((m) => [m.name, m.morphTargetInfluences![m.morphTargetDictionary!.glasses_tuck!]]);

  it('glasses worn → glasses_tuck = 1 on every hair tier / variant; off → 0', () => {
    for (const q of ['hi', 'std', 'lite'] as const) {
      for (const hat of [NONE, 'zz-hat']) {
        const on = build(cfg((c) => { c.glasses.preset = 'v2-round'; c.hat.preset = hat; }), q);
        const off = build(cfg((c) => { c.hat.preset = hat; }), q);
        expect(tuck(on).length).toBe(q === 'lite' && hat !== NONE ? 0 : 1); // synthetic hat variant has no LITE copy
        expect(tuck(on).every(([, v]) => v === 1)).toBe(true);
        expect(tuck(off).every(([, v]) => v === 0)).toBe(true);
      }
    }
  });

  it('only hair: other parts / hair without the key are untouched (no-op)', () => {
    const b = build(cfg((c) => { c.glasses.preset = 'v2-round'; c.hair.preset = 'short'; }), 'hi');
    expect(b.meshes.some((m) => m.morphTargetDictionary && 'glasses_tuck' in m.morphTargetDictionary)).toBe(false);
    expect(named(b, 'body_hi')!.morphTargetDictionary).toEqual({ head_square: 0 });
  });
});
