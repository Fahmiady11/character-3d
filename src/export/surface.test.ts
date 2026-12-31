/**
 * Tech pass Q66 export contract on the real v2 GLB parts: GGX roughness per region (roughnessFactor),
 * normal strength (normalTexture.scale), TANGENT attributes wherever a normalTexture is used, and
 * linear blend skinning limits (≤ 4 joints per vertex, weights normalised).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadGlbParts, MaterialFactory } from '../parts';
import { createDefaultConfig, type CharacterConfig } from '../config';
import { buildCharacter } from '../build/buildCharacter';
import { exportGlb } from './exportGlb';
import { exportClips } from './clips';

const PARTS_DIR = resolve(__dirname, '../../public/parts/v2');
const fetchFs = async (p: string) => {
  const b = await readFile(join(PARTS_DIR, p));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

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

interface GltfJson {
  materials: { name?: string; normalTexture?: { index: number; scale?: number }; pbrMetallicRoughness?: { roughnessFactor?: number } }[];
  meshes: { name?: string; primitives: { attributes: Record<string, number>; material?: number }[] }[];
  accessors: { count: number; type: string }[];
}

function glbJson(buf: ArrayBuffer): GltfJson {
  const dv = new DataView(buf);
  const len = dv.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, len))) as GltfJson;
}

const parse = (buf: ArrayBuffer) => new Promise<GLTF>((res, rej) => new GLTFLoader().parse(buf, '', res, rej));
const faceMaterial = new THREE.MeshBasicMaterial({ name: 'face', transparent: true });
const build = (c: CharacterConfig, mode: 'standard' | 'toon' = 'standard') =>
  buildCharacter(c, { materials: new MaterialFactory({ mode, faceMaterial }), onMissingPreset: () => {} });

beforeAll(async () => {
  stubImages();
  const errors: unknown[] = [];
  await loadGlbParts(fetchFs, (e) => errors.push(e));
  expect(errors).toEqual([]);
});
afterAll(() => vi.unstubAllGlobals());

describe('export surface (Q66)', () => {
  it('writes TANGENT (vec4, one per vertex) on every primitive whose material has a normalTexture', async () => {
    const c = createDefaultConfig();
    c.hat.preset = 'v2-cap';
    const json = glbJson(await exportGlb(build(c).root));
    let mapped = 0;
    for (const mesh of json.meshes) {
      for (const p of mesh.primitives) {
        const mat = p.material !== undefined ? json.materials[p.material] : undefined;
        if (!mat?.normalTexture) continue;
        mapped++;
        const t = p.attributes.TANGENT;
        expect(t, `${mesh.name} TANGENT`).toBeTypeOf('number');
        expect(json.accessors[t!]!.type).toBe('VEC4');
        expect(json.accessors[t!]!.count).toBe(json.accessors[p.attributes.POSITION!]!.count);
      }
    }
    expect(mapped).toBeGreaterThan(3);
  });

  it('exported tangents are unit length, orthogonal to the normal, handedness ±1', async () => {
    const gltf = await parse(await exportGlb(build(createDefaultConfig()).root));
    let checked = 0;
    gltf.scene.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh || !(m.material as THREE.MeshStandardMaterial).normalMap) return;
      const t = m.geometry.getAttribute('tangent');
      const n = m.geometry.getAttribute('normal');
      expect(t, m.name).toBeTruthy();
      const tv = new THREE.Vector3();
      const nv = new THREE.Vector3();
      for (let i = 0; i < t.count; i += 7) {
        tv.fromBufferAttribute(t as THREE.BufferAttribute, i);
        nv.fromBufferAttribute(n as THREE.BufferAttribute, i);
        expect(Math.abs(tv.length() - 1)).toBeLessThan(1e-3);
        expect(Math.abs(tv.dot(nv))).toBeLessThan(2e-2);
        expect(Math.abs(Math.abs(t.getW(i)) - 1)).toBeLessThan(1e-6);
        checked++;
      }
    });
    expect(checked).toBeGreaterThan(100);
  });

  it('exports per-region roughness (roughnessFactor) and normal strength (normalTexture.scale), also from toon preview', async () => {
    const base = createDefaultConfig();
    const ref = await parse(await exportGlb(build(base).root));
    const shirtRef = ref.scene.getObjectByName('shirt') as THREE.Mesh;
    const refScale = (shirtRef.material as THREE.MeshStandardMaterial).normalScale.x;

    const c = createDefaultConfig();
    c.top.roughness = [0.33];
    c.top.normalStrength = 0.5;
    c.skin.roughness = 0.45;
    for (const mode of ['standard', 'toon'] as const) {
      const gltf = await parse(await exportGlb(build(c, mode).root));
      const shirt = gltf.scene.getObjectByName('shirt') as THREE.Mesh;
      const mat = shirt.material as THREE.MeshStandardMaterial;
      expect(mat.roughness, mode).toBeCloseTo(0.33, 5);
      expect(mat.normalScale.x, mode).toBeCloseTo(refScale * 0.5, 4);
      const skins = new Set<number>();
      gltf.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (m?.name?.startsWith('skin_')) skins.add(+m.roughness.toFixed(4));
      });
      expect([...skins], mode).toEqual([0.45]);
    }
    // defaults: cloth 0.8, skin 0.6
    expect((shirtRef.material as THREE.MeshStandardMaterial).roughness).toBeCloseTo(0.8, 5);
  });
});

describe('linear blend skinning export (Q66)', () => {
  it('every skinned vertex has ≤ 4 joints and weights summing to 1 ± 1e-4', async () => {
    const c = createDefaultConfig();
    c.hat.preset = 'v2-cap';
    c.glasses.preset = 'v2-round';
    c.body.type = { preset: 'custom', weights: { chubby: 0.5, toddler: 0.3 } };
    c.proportions.legLength = 1.15;
    const built = build(c);
    const buf = await exportGlb(built.root, { clips: exportClips(built.clips, c) });
    const json = glbJson(buf);
    for (const mesh of json.meshes) {
      for (const p of mesh.primitives) {
        expect(p.attributes.JOINTS_1, `${mesh.name}: 5+ influences`).toBeUndefined();
        expect(p.attributes.WEIGHTS_1, `${mesh.name}: 5+ influences`).toBeUndefined();
      }
    }
    const gltf = await parse(buf);
    let verts = 0;
    gltf.scene.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      const si = m.geometry.getAttribute('skinIndex');
      const sw = m.geometry.getAttribute('skinWeight');
      expect(si.itemSize, m.name).toBe(4);
      expect(sw.itemSize, m.name).toBe(4);
      for (let i = 0; i < sw.count; i++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          const w = sw.getComponent(i, k);
          expect(w, `${m.name}[${i}] weight ≥ 0`).toBeGreaterThanOrEqual(0);
          sum += w;
        }
        if (Math.abs(sum - 1) > 1e-4) expect.fail(`${m.name} vertex ${i}: weights sum ${sum}`);
        verts++;
      }
    });
    expect(verts).toBeGreaterThan(5000);
  });
});
