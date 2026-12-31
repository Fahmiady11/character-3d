import { afterEach, describe, expect, it, vi } from 'vitest';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createDefaultConfig } from '../config';
import { MaterialFactory } from '../parts/materials';
import { drawFaceAtlas, EXPRESSION_NAMES } from '../face';
import { buildCharacter } from '../build/buildCharacter';
import { exportGlb } from './exportGlb';
import { exportClips, exportExtras } from './clips';
import { GESTURE_QUATS } from '../hands';
import { boneName } from '../rig/bones';
import * as handHelper from '../../public/hand-pose-helper.js';
import { toStandard } from './materials';
import { kindRoughness } from '../parts/materials';

function heightOf(o: THREE.Object3D): number {
  o.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(o, true);
  return box.max.y - box.min.y;
}

/** Minimal OffscreenCanvas + createImageBitmap so GLTFExporter writes and GLTFLoader reads an image in node. */
function stubImageGlobals() {
  class FakeOffscreenCanvas {
    constructor(public width: number, public height: number) {}
    getContext() {
      return new Proxy({}, { get: () => () => undefined, set: () => true });
    }
    async convertToBlob(o?: { type?: string }) {
      return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: o?.type ?? 'image/png' });
    }
  }
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 512, height: 256, close() {} }));
  return (w: number, h: number) => new FakeOffscreenCanvas(w, h) as unknown as HTMLCanvasElement;
}

function parse(buf: ArrayBuffer): Promise<GLTF> {
  return new Promise((resolve, reject) => new GLTFLoader().parse(buf, '', resolve, reject));
}

describe('exportGlb', () => {
  it('round-trips: bones, skinned meshes, clips, standard materials', async () => {
    const built = buildCharacter(createDefaultConfig(), { materialMode: 'toon' });
    const buf = await exportGlb(built.root, { clips: built.clips });
    expect(new TextDecoder().decode(new Uint8Array(buf, 0, 4))).toBe('glTF');

    const gltf = await parse(buf);
    const boneNames = new Set<string>();
    let skinned = 0;
    gltf.scene.traverse((o) => {
      if ((o as THREE.Bone).isBone) boneNames.add(o.name);
      const m = o as THREE.SkinnedMesh;
      if (m.isSkinnedMesh) {
        skinned++;
        const mat = m.material as THREE.MeshStandardMaterial;
        expect(mat.isMeshStandardMaterial).toBe(true);
        // per-region GGX roughness (Q66) survives the toon preview: kind default unless overridden
        expect(mat.roughness, mat.name).toBeCloseTo(kindRoughness(mat.name.split('_')[0]), 5);
        expect(mat.metalness).toBe(0);
      }
    });
    for (const b of built.skeleton.bones) expect(boneNames.has(b.name), b.name).toBe(true);
    expect(skinned).toBe(built.meshes.length);
    expect(gltf.animations.map((a) => a.name).sort()).toEqual(built.clips.map((c) => c.name).sort());
    for (const clip of gltf.animations) {
      for (const t of clip.tracks) {
        expect(boneNames.has(THREE.PropertyBinding.parseTrackName(t.name).nodeName)).toBe(true);
      }
    }
    // preview materials untouched
    expect((built.meshes[0]!.material as THREE.Material).type).toBe('MeshToonMaterial');
  });

  it('scale option scales the exported model (scale 2 -> ~2x height)', async () => {
    const built = buildCharacter(createDefaultConfig());
    const h1 = heightOf((await parse(await exportGlb(built.root))).scene);
    const h2 = heightOf((await parse(await exportGlb(built.root, { scale: 2 }))).scene);
    expect(h1).toBeGreaterThan(0.5);
    expect(h2 / h1).toBeCloseTo(2, 2);
    expect(built.root.scale.x).toBe(1); // preview untouched
  });

  it('stores the picked hand gestures; applyConfiguredHandPose restores them; pose clip follows the body fit', async () => {
    const config = createDefaultConfig();
    config.hands = { L: { gesture: 'peace' }, R: { gesture: 'grip' } };
    config.pose = { preset: 'sit' };
    config.body.type = { preset: 'chubby', weights: {} };
    const built = buildCharacter(config, { onMissingPreset: () => {} });
    const clips = exportClips(built.clips, config);
    const gltf = await parse(await exportGlb(built.root, { clips, extras: exportExtras(config) }));
    const model = gltf.scene;
    // exported in rest pose: flat fingers until the helper applies the stored gestures
    const idx = model.getObjectByName(boneName('LeftHandIndex1'))!;
    expect(idx.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);
    expect(handHelper.applyConfiguredHandPose(model)).toBe(2);
    expect(handHelper.getHandPose(model, 'L')).toBe('peace');
    expect(handHelper.getHandPose(model, 'R')).toBe('grip');
    expect(idx.quaternion.angleTo(new THREE.Quaternion(...GESTURE_QUATS.peace.LeftHandIndex1))).toBeLessThan(0.01);
    expect(handHelper.applyConfiguredHandPose(new THREE.Group())).toBe(0);
    // the pose clip is fitted to the exported (chubby) body, not the basis body
    const neutral = exportClips(built.clips, { ...config, body: createDefaultConfig().body });
    const arm = (cs: THREE.AnimationClip[]) => cs.find((c) => c.name === 'pose_sit')!.tracks.find((t) => t.name === `${boneName('LeftArm')}.quaternion`)!.values;
    const loaded = gltf.animations.find((c) => c.name === 'pose_sit')!.tracks.find((t) => t.name.endsWith('LeftArm.quaternion'))!.values;
    expect(Array.from(loaded).map((v) => +v.toFixed(5))).toEqual(Array.from(arm(clips)).map((v) => +v.toFixed(5)));
    expect(new THREE.Quaternion(...arm(clips)).angleTo(new THREE.Quaternion(...arm(neutral)))).toBeGreaterThan(0.05);
  });

  describe('face atlas round-trip', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('face-helper picks the same cell offsets on the loaded GLB as in the editor', async () => {
      const canvas = stubImageGlobals();
      const cfg = createDefaultConfig();
      const atlas = drawFaceAtlas(cfg.face, { canvasFactory: canvas });
      expect(atlas.headless).toBe(false);
      expect(atlas.texture.flipY).toBe(true);
      const before: Record<string, [number, number]> = {};
      for (const n of EXPRESSION_NAMES) {
        atlas.setExpression(atlas.material, n);
        before[n] = [atlas.texture.offset.x, atlas.texture.offset.y];
      }
      atlas.setExpression(atlas.material, 'neutral');

      const built = buildCharacter(cfg, { materials: new MaterialFactory({ mode: 'toon', faceMaterial: atlas.material }) });
      const gltf = await parse(await exportGlb(built.root, { clips: built.clips }));
      const url = pathToFileURL(resolve(__dirname, '../../public/face-helper.js')).href;
      const helper = await import(/* @vite-ignore */ url);

      const faces = helper.findFaceMeshes(gltf.scene) as THREE.Mesh[];
      expect(faces.length).toBeGreaterThan(0);
      const mat = faces[0]!.material as THREE.MeshStandardMaterial;
      expect(mat.map, 'loaded face texture').toBeTruthy();
      expect(mat.map!.flipY).toBe(false);
      expect(mat.userData.faceAtlas.flipY).toBe(true);
      // As loaded (KHR_texture_transform) == editor's neutral cell.
      expect(mat.map!.offset.x).toBeCloseTo(before.neutral![0]);
      expect(mat.map!.offset.y).toBeCloseTo(before.neutral![1]);

      for (const n of EXPRESSION_NAMES) {
        expect(helper.setExpression(gltf.scene, n)).toBe(true);
        expect(mat.map!.offset.x, n).toBeCloseTo(before[n]![0]);
        expect(mat.map!.offset.y, n).toBeCloseTo(before[n]![1]);
      }
      // Preview material's atlas info was not mutated by export.
      expect(atlas.material.userData.faceAtlas.flipY).toBeUndefined();
    });
  });

  describe('normal maps (SPEC Q53b)', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('round-trip keeps the baked normal map as glTF normalTexture (+ scale) and adds tangents', async () => {
      const canvas = stubImageGlobals();
      const built = buildCharacter(createDefaultConfig(), { materialMode: 'toon' });
      const nm = new THREE.Texture(canvas(64, 64));
      nm.needsUpdate = true;
      const target = built.meshes[0]!;
      // as GLTFLoader hands them out for meshes without tangents: y negated (the exporter then writes the
      // pixels unchanged)
      target.material = new THREE.MeshPhysicalMaterial({ color: 0x336699, normalMap: nm, normalScale: new THREE.Vector2(0.8, -0.8) });
      const buf = await exportGlb(built.root, { clips: built.clips });
      const json = glbJson(buf);
      const withNormal = json.materials.filter((m) => m.normalTexture);
      expect(withNormal.length).toBe(1);
      expect(withNormal[0]!.normalTexture!.scale ?? 1).toBeCloseTo(0.8, 5);
      expect(json.images?.length).toBeGreaterThan(0);
      const gltf = await parse(buf);
      const loaded: THREE.MeshStandardMaterial[] = [];
      gltf.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (m?.normalMap) loaded.push(m);
      });
      expect(loaded.length).toBeGreaterThan(0);
      expect(loaded[0]!.normalScale.x).toBeCloseTo(0.8, 5);
      // exported with TANGENT (Q66), so the loader keeps the glTF convention: positive y
      expect(loaded[0]!.normalScale.y).toBeCloseTo(0.8, 5);
      expect(loaded[0]!.color.getHex()).toBe(0x336699); // colour untouched by the relief map
    });
  });

  it('toStandard keeps colour and sets smooth clay roughness 0.7', () => {
    const m = toStandard(new THREE.MeshToonMaterial({ color: 0xff0000 }));
    expect(m.color.getHex()).toBe(0xff0000);
    expect(m.flatShading).toBe(false);
    expect(m.roughness).toBe(0.7);
  });

  it('toStandard keeps the normal map and its scale', () => {
    const nm = new THREE.Texture();
    const m = toStandard(new THREE.MeshPhysicalMaterial({ normalMap: nm, normalScale: new THREE.Vector2(0.5, 0.5) }));
    expect(m.normalMap).toBe(nm);
    expect(m.normalScale.x).toBe(0.5);
    expect(toStandard(new THREE.MeshToonMaterial()).normalMap).toBeNull();
  });
});

/** JSON chunk of a binary glTF. */
function glbJson(buf: ArrayBuffer): { materials: { name?: string; normalTexture?: { index: number; scale?: number } }[]; images?: unknown[] } {
  const len = new DataView(buf).getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, len)));
}
