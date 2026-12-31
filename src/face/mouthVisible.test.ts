/**
 * The 3D-face mouth renders on the REAL v2 body (public/parts/v2): for every mouth preset × head shape the mouth mesh
 * is visible, opaque enough to read, faces a front camera with its rendered side, and lies in front of the head skin.
 *
 * Regression (rev11): the authored mouth strip is wound / normalled facing INTO the head (−Z), so with a FrontSide
 * material every triangle was back-face culled from the front — the live app showed no mouth at all.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import * as THREE from 'three';
import { loadGlbParts, MaterialFactory } from '../parts';
import { HEAD_SHAPES, createDefaultConfig } from '../config';
import { buildCharacter, type BuiltCharacter } from '../build/buildCharacter';
import { PRESET_OFFSETS } from './blendshapes';

const PARTS_DIR = resolve(__dirname, '../../public/parts/v2');
const fetchFs = async (p: string) => {
  const b = await readFile(join(PARTS_DIR, p));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

const MOUTHS = Object.keys(PRESET_OFFSETS.mouth);

function meshesOf(built: BuiltCharacter, pred: (m: THREE.Mesh) => boolean): THREE.SkinnedMesh[] {
  const out: THREE.SkinnedMesh[] = [];
  built.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && pred(o as THREE.Mesh)) out.push(o as THREE.SkinnedMesh); });
  return out;
}

/** Posed world positions (skinning + morphs), as three renders them. */
function skinned(m: THREE.SkinnedMesh): THREE.Vector3[] {
  m.skeleton?.update();
  const n = m.geometry.getAttribute('position').count;
  return Array.from({ length: n }, (_, i) => m.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(m.matrixWorld));
}

function triangles(m: THREE.Mesh): [number, number, number][] {
  const idx = m.geometry.index;
  const n = idx ? idx.count / 3 : m.geometry.getAttribute('position').count / 3;
  return Array.from({ length: n }, (_, t) => [0, 1, 2].map((k) => (idx ? idx.getX(3 * t + k) : 3 * t + k)) as [number, number, number]);
}

const visibleChain = (o: THREE.Object3D | null): boolean => !o || (o.visible && visibleChain(o.parent));

describe('3D face mouth is visible on the v2 body (every mouth preset × head shape)', () => {
  beforeAll(async () => {
    class FakeImageBitmap { constructor(public width = 1024, public height = 1024) {} close() {} }
    vi.stubGlobal('ImageBitmap', FakeImageBitmap);
    vi.stubGlobal('self', globalThis);
    vi.stubGlobal('createImageBitmap', async () => new FakeImageBitmap());
    const errors: unknown[] = [];
    await loadGlbParts(fetchFs, (e) => errors.push(e));
    expect(errors).toEqual([]);
  }, 60_000);

  afterAll(() => vi.unstubAllGlobals());

  it('mouth presets exist', () => expect(MOUTHS.length).toBeGreaterThan(0));

  for (const mouthPreset of MOUTHS) for (const shape of HEAD_SHAPES) {
    it(`${mouthPreset} × ${shape}`, () => {
      const config = createDefaultConfig();
      config.face.mouth.preset = mouthPreset;
      config.head.shape = { preset: shape, weights: {} };
      const built = buildCharacter(config, { materials: new MaterialFactory({ faceMaterial: new THREE.MeshBasicMaterial() }) });
      built.root.updateMatrixWorld(true);
      const mouths = meshesOf(built, (m) => m.userData.region === 'mouth');
      expect(mouths.length, 'mouth mesh present').toBeGreaterThan(0);
      const [body] = meshesOf(built, (m) => m.name === 'body');
      expect(body, 'body mesh').toBeDefined();

      // head skin (front half above the neck) as a ray target
      const BP = skinned(body!);
      const head: number[] = [];
      const yMin = Math.min(...mouths.flatMap((m) => skinned(m).map((p) => p.y))) - 0.05;
      for (const [a, b, c] of triangles(body!)) {
        const t = [BP[a]!, BP[b]!, BP[c]!];
        if (t.some((p) => p.y > yMin && p.z > 0)) for (const p of t) head.push(p.x, p.y, p.z);
      }
      const hg = new THREE.BufferGeometry();
      hg.setAttribute('position', new THREE.Float32BufferAttribute(head, 3));
      const headMesh = new THREE.Mesh(hg, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      const rc = new THREE.Raycaster();

      for (const m of mouths) {
        const tag = `${mouthPreset} × ${shape} ${m.name}`;
        const mat = m.material as THREE.Material;
        expect(visibleChain(m), `${tag}: mesh hidden`).toBe(true);
        expect(mat.visible, `${tag}: material hidden`).toBe(true);
        expect(mat.opacity, `${tag}: opacity`).toBeGreaterThanOrEqual(0.5);
        expect(mat.colorWrite, `${tag}: colorWrite`).toBe(true);

        const P = skinned(m);
        // rendered side faces a camera in front of the face (+Z): FrontSide needs CCW-from-front winding
        let lit = 0;
        let facing = 0;
        for (const [a, b, c] of triangles(m)) {
          const nz = new THREE.Vector3().crossVectors(P[b]!.clone().sub(P[a]!), P[c]!.clone().sub(P[a]!)).z;
          if (Math.abs(nz) < 1e-12) continue;
          facing++;
          if (mat.side === THREE.DoubleSide || (mat.side === THREE.FrontSide ? nz > 0 : nz < 0)) lit++;
        }
        expect(facing, `${tag}: no front-facing area`).toBeGreaterThan(0);
        expect(lit / facing, `${tag}: triangles culled when seen from the front`).toBeGreaterThanOrEqual(0.9);

        // every vertex lies in front of the head skin along the view ray
        let behind = 0;
        let worst = Infinity;
        for (const p of P) {
          rc.set(new THREE.Vector3(p.x, p.y, p.z + 0.5), new THREE.Vector3(0, 0, -1));
          const hit = rc.intersectObject(headMesh)[0];
          if (!hit) continue;
          const gap = p.z - hit.point.z;
          worst = Math.min(worst, gap);
          if (gap <= 0) behind++;
        }
        expect(behind, `${tag}: vertices behind the skin (worst gap ${(worst * 1000).toFixed(2)} mm)`).toBe(0);
      }
    });
  }
});
