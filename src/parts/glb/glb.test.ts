import { afterAll, describe, expect, it, beforeAll, vi } from 'vitest';
import { TRIANGLE_BUDGET } from '../budget';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  getPreset, isGlbPartLoaded, listPresets, loadGlbParts, MaterialFactory, V2_PARTS, type GlbManifest, type GlbSlotFragment,
} from '..';
import { ACCENT_SHADE } from './build';
import { glbFace3D } from './loader';
import { ARKIT_KEYS, isFace3D } from '../../face';
import {
  BODY_FRAMES, BODY_TYPES, GESTURE_IDS, HEAD_SHAPES, NONE, PROPORTION_RANGE, createDefaultConfig, type CharacterConfig,
} from '../../config';
import { buildCharacter, countTriangles } from '../../build/buildCharacter';
import { computeDims } from '../../rig';
import { exportGlb } from '../../export/exportGlb';
import { exportClips } from '../../export/clips';
import { applyHandPose } from '../../hands';

const PARTS_DIR = resolve(__dirname, '../../../public/parts/v2');
const RIG_JSON = resolve(__dirname, '../../../tools/blender/rig.json');
const fetchFs = async (p: string) => {
  const b = await readFile(join(PARTS_DIR, p));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const faceMaterial = new THREE.MeshBasicMaterial({ name: 'face', transparent: true });
const build = (c: CharacterConfig) => buildCharacter(c, {
  materials: new MaterialFactory({ faceMaterial }),
  onMissingPreset: (s, id) => { throw new Error(`missing ${s}/${id}`); },
});
type Built = ReturnType<typeof build>;
const bySlot = (built: Built, slot: string) => built.meshes.filter((m) => m.userData.slot === slot);
const named = (built: Built, name: string) => built.meshes.find((m) => m.name === name)!;
const trisOf = (meshes: THREE.Mesh[]) => meshes.reduce((n, m) => n + m.geometry.index!.count / 3, 0);
const parse = (buf: ArrayBuffer) => new Promise<GLTF>((res, rej) => new GLTFLoader().parse(buf, '', res, rej));

/** JSON chunk of a binary glTF. */
interface GltfJson {
  materials?: { name?: string; normalTexture?: { index: number; scale?: number } }[];
  images?: { bufferView?: number; uri?: string; mimeType?: string }[];
}
const glbJson = (buf: ArrayBuffer): GltfJson =>
  JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, new DataView(buf).getUint32(12, true)))) as GltfJson;

/** Node has no image decoding: fake ImageBitmap/OffscreenCanvas so GLTFLoader keeps textures and GLTFExporter writes them. */
function stubImages() {
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
  class FakeImageBitmap { constructor(public width = 1024, public height = 1024) {} close() {} }
  class FakeOffscreenCanvas {
    constructor(public width: number, public height: number) {}
    getContext() { return new Proxy({}, { get: () => () => ({ data: new Uint8ClampedArray(this.width * this.height * 4) }), set: () => true }); }
    async convertToBlob(o?: { type?: string }) {
      return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: o?.type ?? 'image/png' });
    }
  }
  vi.stubGlobal('ImageBitmap', FakeImageBitmap);
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('createImageBitmap', async () => new FakeImageBitmap());
}
/** The standard set (SPEC Q56): every part ships a baked normal map (Q53b). */
const STANDARD_SET = ['body/v2-chibi', 'top/v2-tshirt', 'bottom/v2-jeans', 'shoes/v2-sneakers', 'hat/v2-cap', 'glasses/v2-round'];

/** Bind-pose (rest) world position of every vertex incl. morphs, via three's own skinning. */
function world(m: THREE.SkinnedMesh): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  const n = m.geometry.getAttribute('position').count;
  for (let i = 0; i < n; i++) out.push(m.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(m.matrixWorld));
  return out;
}
const boxOf = (ms: THREE.SkinnedMesh[]) => new THREE.Box3().setFromPoints(ms.flatMap(world));

/** Catalog contract (tools/blender/v2/contract.py BUDGET) - per part, hair = the heavier variant. */
const BUDGET: Record<string, number> = {
  body: 12800 /* Q70: rev10 3D face + hands fix */, top: 3000, bottom: 3000, shoes: 2400, outer: 2500, hair: 5000, hat: 2200, glasses: 1500, back: 2000, handheld: 1000,
};

/** Per-preset overrides (contract.py PART_BUDGET): SPEC Q71 hoodie. */
const PART_BUDGET: Record<string, number> = { 'v2-hoodie': 3500, 'v2-button-up': 3500 };   // Q71, Q71b

describe('v2 GLB parts (public/parts/v2, loaded from disk)', () => {
  let manifest: GlbManifest;
  let frags: GlbSlotFragment[];
  let entries: { slot: string; id: string; triangles?: number; variants?: Record<string, number> }[];

  beforeAll(async () => {
    manifest = JSON.parse(await readFile(join(PARTS_DIR, 'manifest.json'), 'utf8')) as GlbManifest;
    frags = await Promise.all(manifest.slots!.map(async (s) =>
      JSON.parse(await readFile(join(PARTS_DIR, s, 'manifest.json'), 'utf8')) as GlbSlotFragment));
    entries = frags.flatMap((f) => f.parts.map((p) => ({ ...p, slot: f.slot })));
    // before loading, v2 presets render their procedural fallback
    expect(build(createDefaultConfig()).meshes.length).toBeGreaterThan(10);
    stubImages();
    const errors: unknown[] = [];
    const n = await loadGlbParts(fetchFs, (e) => errors.push(e));
    expect(errors).toEqual([]);
    expect(n).toBe(entries.length);
  });

  afterAll(() => vi.unstubAllGlobals());

  it('standard set ships embedded normal maps; builder materials use them, colours stay region-driven', async () => {
    for (const key of STANDARD_SET) {
      const [slot, id] = key.split('/') as [string, string];
      const json = glbJson(await fetchFs(`${slot}/${id}.glb`));
      expect(json.materials?.some((m) => m.normalTexture), key).toBe(true);
      expect(json.images?.length, key).toBeGreaterThan(0);
      for (const im of json.images ?? []) expect(im.bufferView, `${key}: embedded image`).toBeTypeOf('number');
    }
    const c = createDefaultConfig();
    c.hat.preset = 'v2-cap';
    c.glasses.preset = 'v2-round';
    c.top.colors = ['#ff0000'];
    const built = build(c);
    for (const slot of ['body', 'top', 'bottom', 'shoes', 'hat', 'glasses']) {
      const ms = bySlot(built, slot);
      const mapped = ms.filter((m) => (m.material as THREE.MeshStandardMaterial).normalMap);
      expect(mapped.length, slot).toBeGreaterThan(0);
      for (const m of mapped) expect(m.geometry.getAttribute('uv'), `${slot}:${m.name} uv`).toBeTruthy();
    }
    const shirt = named(built, 'shirt').material as THREE.MeshStandardMaterial;
    expect(shirt.normalMap).toBeTruthy();
    expect(shirt.color.getHexString()).toBe('ff0000');
  });

  it('catalog manifest: slot list + one fragment per slot (owned by one category), matching V2_PARTS', async () => {
    expect([...manifest.slots!].sort()).toEqual(['back', 'body', 'bottom', 'glasses', 'hair', 'handheld', 'hat', 'outer', 'shoes', 'top']);
    for (const f of frags) expect(manifest.slots).toContain(f.slot);
    const ids = entries.map((p) => `${p.slot}/${p.id}`);
    for (const p of V2_PARTS) expect(ids, `${p.slot}/${p.id}`).toContain(`${p.slot}/${p.id}`);
    expect(manifest.morphs).toEqual({ body: BODY_TYPES.slice(1), head: HEAD_SHAPES.slice(1), frame: BODY_FRAMES.slice(1) });
  });

  it('every part is within its slot budget; cover ids were computed against the exported body', () => {
    for (const p of entries) {
      const cap = PART_BUDGET[p.id] ?? BUDGET[p.slot]!;
      expect(p.triangles, `${p.slot}/${p.id}`).toBeLessThanOrEqual(cap);
      for (const t of Object.values(p.variants ?? {})) expect(t).toBeLessThanOrEqual(cap);
    }
    const bodyHash = frags.find((f) => f.slot === 'body')!.bodyHash;
    expect(bodyHash).toMatch(/^[0-9a-f]{12}$/);
    for (const f of frags) {
      if (f.parts.some((p) => p.coverBody)) expect(f.bodyHash, `${f.slot}: re-export after a body change`).toBe(bodyHash);
    }
  });

  it('rig dims match tools/blender/rig.json (the base body is modelled at them)', async () => {
    const rig = JSON.parse(await readFile(RIG_JSON, 'utf8')) as { dims: Record<string, number> };
    const d = computeDims(createDefaultConfig().proportions) as unknown as Record<string, number>;
    for (const [k, v] of Object.entries(rig.dims)) expect(v, `rig.json ${k} is stale`).toBeCloseTo(d[k]!, 5);
  });

  it('registers every v2 part as a loaded "glb" preset and hides the legacy presets of covered slots', () => {
    for (const p of V2_PARTS) {
      expect(getPreset(p.slot, p.id)?.source).toBe('glb');
      expect(isGlbPartLoaded(p.slot, p.id)).toBe(true);
    }
    for (const slot of ['body', 'top', 'bottom', 'shoes', 'hair', 'hat', 'glasses'] as const) {
      expect(listPresets(slot).every((p) => p.source === 'glb'), slot).toBe(true);
    }
    for (const slot of ['back', 'handheld', 'outer'] as const) expect(listPresets(slot), slot).toEqual([]);
  });

  it('default character: smooth-skinned (not rigid) to the 52-bone skeleton, ~1 m, under the 26.5k budget', () => {
    const built = build(createDefaultConfig());
    expect(built.skeleton.bones).toHaveLength(52);
    const body = named(built, 'body');
    expect(body.userData.slot).toBe('body');
    const idx = body.geometry.getAttribute('skinIndex');
    const w = body.geometry.getAttribute('skinWeight');
    const used = new Set<number>();
    let blended = 0;
    for (let i = 0; i < idx.count; i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += w.getComponent(i, k);
        if (w.getComponent(i, k) > 0) used.add(idx.getComponent(i, k));
      }
      if (w.getComponent(i, 1) > 0.05) blended++;
      expect(sum).toBeCloseTo(1, 3);
    }
    expect(used.size).toBeGreaterThan(45); // body + all finger bones
    expect(blended / idx.count).toBeGreaterThan(0.2); // smooth weights, not rigid
    for (const m of built.meshes) {
      expect(m.isSkinnedMesh).toBe(true);
      expect(m.skeleton).toBe(built.skeleton);
      const mat = m.material as THREE.MeshStandardMaterial;
      if ((m.material as THREE.Material) !== faceMaterial) expect(mat.flatShading).toBe(false);
    }
    const box = boxOf(built.meshes);
    expect(box.max.y).toBeGreaterThan(0.9);
    expect(box.max.y).toBeLessThan(1.1);
    expect(box.min.y).toBeGreaterThan(-0.01);
    const tris = countTriangles(built.root);
    expect(tris).toBeGreaterThan(15000); // really the v2 parts, not the fallbacks
    expect(tris).toBeLessThanOrEqual(TRIANGLE_BUDGET);
  });

  it('layer contract: the body is complete, covered skin is culled only under equipped v2 layers', () => {
    const bare = createDefaultConfig();
    bare.top.preset = NONE;
    bare.bottom.preset = NONE;
    bare.shoes.preset = NONE;
    const full = trisOf(bySlot(build(bare), 'body'));
    const dressed = trisOf(bySlot(build(createDefaultConfig()), 'body'));
    const tee = createDefaultConfig();
    tee.bottom.preset = NONE;
    tee.shoes.preset = NONE;
    const teeOnly = trisOf(bySlot(build(tee), 'body'));
    expect(dressed).toBeLessThan(full - 1000);
    expect(teeOnly).toBeLessThan(full);
    expect(teeOnly).toBeGreaterThan(dressed);
  });

  it('rev10 3D face (Q67): eye / catchlight / brow / mouth / tongue / blush meshes, no atlas plate, picker colours', () => {
    expect(glbFace3D('body', 'v2-chibi')).toBe(true);
    const c = createDefaultConfig();
    c.face.eyes.color = '#102030';
    c.face.cheeks.color = '#ff7788';
    const built = build(c);
    expect(isFace3D(built.meshes)).toBe(true);
    const regions = new Set(bySlot(built, 'body').map((m) => m.userData.region));
    for (const r of ['skin', 'eye', 'eye_hl', 'brow', 'mouth', 'tongue', 'blush']) expect(regions.has(r), r).toBe(true);
    expect(regions.has('face')).toBe(false);
    expect((named(built, 'eye_L').material as THREE.MeshStandardMaterial).color.getHexString()).toBe('102030');
    expect((named(built, 'eye_hl_L').material as THREE.MeshStandardMaterial).color.getHexString()).toBe('ffffff');
    expect((named(built, 'blush_L').material as THREE.MeshStandardMaterial).color.getHexString()).toBe('ff7788');
    // every ARKit key exists somewhere on the body GLB
    const keys = new Set(bySlot(built, 'body').flatMap((m) => Object.keys(m.morphTargetDictionary ?? {})));
    for (const k of ARKIT_KEYS) expect(keys.has(k), k).toBe(true);
  });

  it('morph targets are driven by config: body type, head shape (all layers follow)', () => {
    const c = createDefaultConfig();
    c.body.type = { preset: 'chubby', weights: {} };
    c.head.shape = { preset: 'custom', weights: { square: 0.5 } };
    c.hat.preset = 'v2-cap';
    c.glasses.preset = 'v2-round';
    const built = build(c);
    const inf = (m: THREE.Mesh, n: string) => m.morphTargetInfluences![m.morphTargetDictionary![n]!];
    const body = named(built, 'body');
    expect(Object.keys(body.morphTargetDictionary!).sort())
      .toEqual([...BODY_TYPES.slice(1).map((t) => `body_${t}`), ...HEAD_SHAPES.slice(1).map((h) => `head_${h}`),
        ...BODY_FRAMES.slice(1).map((f) => `frame_${f}`), 'jawOpen', 'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight'].sort());
    expect(inf(body, 'body_chubby')).toBe(1);
    expect(inf(body, 'frame_female')).toBe(0);   // default frame = male (basis)
    expect(inf(body, 'body_slender')).toBe(0);
    expect(inf(body, 'head_square')).toBe(0.5);
    expect(inf(named(built, 'shirt'), 'body_chubby')).toBe(1);
    for (const slot of ['hair', 'hat', 'glasses']) {
      for (const m of bySlot(built, slot)) expect(inf(m, 'head_square'), `${slot}:${m.name}`).toBe(0.5);
    }
    // chubby belly really grows (morph applied by three's skinning path)
    const depth = (cfg: CharacterConfig) => boxOf([named(build(cfg), 'shirt')]).getSize(new THREE.Vector3()).z;
    expect(depth(c)).toBeGreaterThan(depth(createDefaultConfig()) + 0.01);
  });

  it('body frame (Q58): female drives frame_female on the body and every layer that carries the key', () => {
    const c = createDefaultConfig();
    c.body.frame = { preset: 'female', weights: {} };
    c.hat.preset = 'v2-cap';
    c.glasses.preset = 'v2-round';
    const built = build(c);
    const inf = (m: THREE.Mesh, n: string) => m.morphTargetInfluences![m.morphTargetDictionary![n]!];
    expect(inf(named(built, 'body'), 'frame_female')).toBe(1);
    // covering layers must follow the frame (transferred key), or the body shows through on the female frame
    for (const slot of ['top', 'bottom', 'shoes']) {
      for (const m of bySlot(built, slot)) expect(m.morphTargetDictionary?.frame_female, `${slot}:${m.name}`).toBeDefined();
    }
    c.body.frame = { preset: 'custom', weights: { female: 0.4 } };
    expect(inf(named(build(c), 'body'), 'frame_female')).toBe(0.4);
  });

  it('a hat swaps the hair to its under-hat variant (no morph squashing): rounded locks below the band', () => {
    const plain = build(createDefaultConfig());
    expect(bySlot(plain, 'hair').map((m) => m.name)).toEqual(['hair']);
    const c = createDefaultConfig();
    c.hat.preset = 'v2-cap';
    const capped = build(c);
    const hair = bySlot(capped, 'hair');
    expect(hair.map((m) => m.name)).toEqual(['hair_hat']);
    expect(hair[0]!.morphTargetDictionary?.hat).toBeUndefined();
    // the variant really shows hair under the cap: well below the cap rim at the back and as a fringe in front
    const cap = boxOf(bySlot(capped, 'hat'));
    const hb = boxOf(hair);
    expect(hb.min.y).toBeLessThan(cap.min.y - 0.03);
    expect(hb.max.z).toBeGreaterThan(0.12); // fringe at the forehead
    // the variant is no heavier than the plain hair (tri budget counts the heavier one)
    expect(trisOf(hair)).toBeLessThanOrEqual(trisOf(bySlot(plain, 'hair')) + 50);
    // hair stays inside the cap crown: no hair vertex above the band outside the crown's radius
    capped.root.updateMatrixWorld(true);
    const crown = boxOf(bySlot(capped, 'hat').filter((m) => !/brim/.test(m.name)));
    for (const v of hair.flatMap(world)) {
      if (v.y > crown.min.y + 0.02) {
        expect(Math.abs(v.x)).toBeLessThan(crown.max.x);
        expect(v.y).toBeLessThan(crown.max.y);
      }
    }
  });

  it('every head shape keeps hair off the face features', () => {
    for (const shape of HEAD_SHAPES) {
      const c = createDefaultConfig();
      c.head.shape = { preset: shape, weights: {} };
      const built = build(c);
      built.root.updateMatrixWorld(true);
      // rev10: the 3D face features (eyes, brows, mouth) replace the atlas plate as the reference surface
      const plate = ['eye_L', 'eye_R', 'brow_L', 'brow_R', 'mouth'].flatMap((n) => world(named(built, n)));
      const fb = new THREE.Box3().setFromPoints(plate);
      // eye/brow/mouth zone: x within the eyes, y from the mouth to just above the brows
      const zone = (v: THREE.Vector3) => Math.abs(v.x) < 0.1 && v.y > 0.67 && v.y < 0.83;
      const skinZ = (v: THREE.Vector3) => {
        let best = Infinity, z = -Infinity;
        for (const p of plate) {
          const d = (p.x - v.x) ** 2 + (p.y - v.y) ** 2;
          if (d < best) { best = d; z = p.z; }
        }
        return z;
      };
      const intruders = bySlot(built, 'hair').flatMap(world).filter((v) => zone(v) && v.z > skinZ(v) - 0.004);
      expect(fb.isEmpty()).toBe(false);
      expect(intruders.length, `${shape}: hair vertices over the face`).toBe(0);
    }
  });

  it('proportion sliders act on bones and the skinned meshes follow', () => {
    const size = (c: CharacterConfig, name: string) => boxOf([named(build(c), name)]).getSize(new THREE.Vector3());
    const base = createDefaultConfig();
    const big = createDefaultConfig();
    big.proportions.headSize = PROPORTION_RANGE.headSize.max;
    big.proportions.legLength = PROPORTION_RANGE.legLength.max;
    expect(size(big, 'hair').x / size(base, 'hair').x).toBeCloseTo(PROPORTION_RANGE.headSize.max, 1);
    expect(size(big, 'pants').y / size(base, 'pants').y).toBeGreaterThan(1.1);
    const tall = createDefaultConfig();
    tall.proportions.height = 1.2;
    expect(boxOf(build(tall).meshes).max.y / boxOf(build(base).meshes).max.y).toBeCloseTo(1.2, 2);
    for (const k of [0, 1]) {
      const c = createDefaultConfig();
      for (const p of Object.keys(c.proportions) as (keyof typeof c.proportions)[]) {
        c.proportions[p] = k ? PROPORTION_RANGE[p].max : PROPORTION_RANGE[p].min;
      }
      expect(countTriangles(build(c).root)).toBeLessThanOrEqual(TRIANGLE_BUDGET);
    }
  });

  it('TRUE worst case stays within the 26.5k budget (Q70) (every visible preset combination, after the budget fitter)', () => {
    // Slots interact only through the body cover-culling (covering layers) and hair's under-hat variant, so
    // enumerate every covering-layer combination x hat on/off exhaustively, and take the heaviest preset of
    // each remaining slot (its triangles do not depend on anything else).
    const rig = build(createDefaultConfig()).rig;
    const c0 = createDefaultConfig();
    const own = (slot: OptSlot, id: string, cfg: CharacterConfig) => {
      const p = listPresets(slot).find((q) => q.id === id)!;
      const g = new THREE.Group();
      p.build({ rig, config: cfg, materials: new MaterialFactory({ faceMaterial }) }, { ...cfg[slot], preset: id }).forEach((m) => g.add(m));
      return countTriangles(g);
    };
    type OptSlot = 'top' | 'outer' | 'bottom' | 'shoes' | 'hair' | 'hat' | 'glasses' | 'back' | 'handheld';
    const heaviest = (slot: OptSlot, cfg: CharacterConfig) => {
      let best = { id: NONE as string, tris: 0 };
      for (const p of listPresets(slot)) {
        const t = own(slot, p.id, { ...cfg, [slot]: { ...cfg[slot], preset: p.id } });
        if (t > best.tris) best = { id: p.id, tris: t };
      }
      return best.id;
    };
    const options = (slot: OptSlot) => [NONE as string, ...listPresets(slot).map((p) => p.id)];
    const combos: CharacterConfig[] = [];
    for (const hat of [NONE as string, heaviest('hat', c0)]) {
      for (const top of options('top')) for (const outer of options('outer')) for (const bottom of options('bottom')) for (const shoes of options('shoes')) {
        const c = structuredClone(c0);
        Object.assign(c.hat, { preset: hat });
        c.top.preset = top; c.outer.preset = outer; c.bottom.preset = bottom; c.shoes.preset = shoes;
        for (const s of ['hair', 'glasses', 'back', 'handheld'] as const) c[s].preset = heaviest(s, c);
        combos.push(c);
      }
    }
    expect(combos.length).toBeGreaterThan(8);
    let worst = { tris: 0, fitted: 0, desc: '', cfg: c0, report: null as ReturnType<typeof build>['budget'] | null };
    for (const c of combos) {
      const free = countTriangles(buildCharacter(c, { materials: new MaterialFactory({ faceMaterial }), triangleBudget: null }).root);
      if (free <= worst.tris) continue;
      const fitted = build(c);
      const desc = (['top', 'outer', 'bottom', 'shoes', 'hair', 'hat', 'glasses', 'back', 'handheld'] as const).map((s) => `${s}=${c[s].preset}`).join(' ');
      worst = { tris: free, fitted: countTriangles(fitted.root), desc, cfg: c, report: fitted.budget };
    }
    // the fitter's report agrees with what was actually built
    expect(worst.report!.total).toBe(worst.fitted);
    expect.soft(worst.fitted, `worst combo ${worst.desc}: ${worst.tris} full -> ${worst.fitted} fitted; lod1 [${worst.report!.lod1}]`
      + ` still missing a lighter variant: [${worst.report!.missingLod}]`).toBeLessThanOrEqual(TRIANGLE_BUDGET);
    // body types / frames do not change the count
    for (const type of BODY_TYPES) for (const frame of BODY_FRAMES) {
      const c = structuredClone(worst.cfg);
      c.body.type = { preset: type, weights: {} };
      c.body.frame = { preset: frame, weights: {} };
      expect(countTriangles(build(c).root), `${type}/${frame}`).toBe(worst.fitted);
    }
  });

  it('recolours by material region', () => {
    const c = createDefaultConfig();
    c.skin.color = '#123456';
    c.top.colors = ['#ff0000'];
    c.hair.colors = ['#00ff00'];
    c.bottom.colors = ['#0000ff'];
    const built = build(c);
    const colorOf = (name: string) => (named(built, name).material as THREE.MeshStandardMaterial).color.getHexString();
    expect(colorOf('body')).toBe('123456');
    expect(colorOf('shirt')).toBe('ff0000');
    expect(colorOf('hair')).toBe('00ff00');
    expect(colorOf('pants')).toBe('0000ff');
    expect(colorOf('pcuff_L')).toBe('0000ff');   // Q62 default trousers: rolled cuffs in the same cloth (main region)
    c.bottom.preset = 'v2-jeans';                // jeans: lighter inside-out denim cuffs (accent region)
    expect((named(build(c), 'pcuff_L').material as THREE.MeshStandardMaterial).color.getHexString())
      .toBe(new THREE.Color('#0000ff').multiplyScalar(ACCENT_SHADE).getHexString());
  });

  it('hand gestures pose the finger bones (default relaxed) and layer over clips', () => {
    const built = build(createDefaultConfig());
    const idx1 = built.rig.bones.LeftHandIndex2;
    expect(idx1.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.1); // relaxed = curled a bit
    applyHandPose(built.skeleton, 'L', 'fist');
    const fistAngle = idx1.quaternion.angleTo(new THREE.Quaternion());
    expect(fistAngle).toBeGreaterThan(0.8);
    // body clips never key finger bones
    for (const clip of built.clips) {
      for (const t of clip.tracks) expect(t.name, clip.name).not.toMatch(/Hand(Thumb|Index|Middle|Ring|Pinky)/);
    }
    const mixer = new THREE.AnimationMixer(built.root);
    mixer.clipAction(built.clips.find((k) => k.name === 'walk')!).play();
    mixer.update(0.3);
    expect(idx1.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(fistAngle, 5);
  });

  it('export round-trip: 52 bones, skinned meshes with morph targets, gesture + pose clips', async () => {
    const c = createDefaultConfig();
    c.hat.preset = 'v2-cap';
    c.glasses.preset = 'v2-round';
    c.body.type = { preset: 'muscular', weights: {} };
    const built = build(c);
    const clips = exportClips(built.clips, c);
    const buf = await exportGlb(built.root, { clips });
    const json = glbJson(buf);
    for (const name of ['shirt', 'body']) {
      const src = built.meshes.find((m) => m.name === name)!.material as THREE.Material;
      expect(json.materials!.find((m) => m.name === src.name)?.normalTexture, `${name} normalTexture`).toBeDefined();
    }
    const gltf = await parse(buf);
    const bones = new Set<string>();
    const meshes: THREE.SkinnedMesh[] = [];
    gltf.scene.traverse((o) => {
      if ((o as THREE.Bone).isBone) bones.add(o.name);
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh);
    });
    expect(bones.size).toBe(52);
    for (const b of built.skeleton.bones) expect(bones.has(b.name), b.name).toBe(true);
    expect(meshes.length).toBe(built.meshes.length);
    const body = meshes.find((m) => m.name === 'body')!;
    expect(body.skeleton.bones).toHaveLength(52);
    expect(Object.keys(body.morphTargetDictionary ?? {})).toContain('body_muscular');
    expect(body.morphTargetInfluences![body.morphTargetDictionary!.body_muscular!]).toBe(1);
    expect(meshes.some((m) => m.name === 'hair_hat')).toBe(true); // hat on -> under-hat hair variant exported
    expect(meshes.some((m) => m.name === 'hair')).toBe(false);
    const names = gltf.animations.map((a) => a.name);
    for (const side of ['L', 'R']) for (const g of GESTURE_IDS) expect(names).toContain(`hand_${side}_${g}`);
    expect(names).toContain('walk');
    expect(names).toContain('pose_stand');
    const peace = gltf.animations.find((a) => a.name === 'hand_R_peace')!;
    expect(peace.tracks).toHaveLength(15);
    for (const t of peace.tracks) expect(bones.has(THREE.PropertyBinding.parseTrackName(t.name).nodeName)).toBe(true);
  });
});
