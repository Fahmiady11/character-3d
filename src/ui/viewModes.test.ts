import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import * as THREE from 'three';
import { loadGlbParts, MaterialFactory } from '../parts';
import { createDefaultConfig, type CharacterConfig } from '../config';
import { buildCharacter } from '../build/buildCharacter';
import { BONE_INDEX, BONE_NAMES } from '../rig/bones';
import {
  NO_UV_COLOR, OVERLAY_KEY, applyViewMode, isFaceDecal, checkerTexture, roughnessMaterial, vertexBoneWeight, weightsMaterial, wireframeMaterial,
} from './viewModes';
import { DEFAULT_VIEW, sanitizeView } from './previewStore';
import { COZY, CYC, addThreePointLights, configureKeyShadow, createCycGeometry, shadowParams } from './lighting/cozy';

const PARTS_DIR = resolve(__dirname, '../../public/parts/v2');
const fetchFs = async (p: string) => {
  const b = await readFile(join(PARTS_DIR, p));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

beforeAll(async () => {
  class FakeImageBitmap { constructor(public width = 1024, public height = 1024) {} close() {} }
  vi.stubGlobal('ImageBitmap', FakeImageBitmap);
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('createImageBitmap', async () => new FakeImageBitmap());
  await loadGlbParts(fetchFs);
});
afterAll(() => vi.unstubAllGlobals());

const build = (c: CharacterConfig = createDefaultConfig(), mode: 'standard' | 'toon' = 'standard') =>
  buildCharacter(c, { materials: new MaterialFactory({ mode }), onMissingPreset: () => {} });

const meshesOf = (root: THREE.Object3D) => {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh && !o.userData[OVERLAY_KEY]) out.push(o as THREE.Mesh); });
  return out;
};

describe('view modes (Q66)', () => {
  it('UV checker replaces the base colour and keeps the normal map; restore puts the originals back', () => {
    const built = build();
    const before = new Map(meshesOf(built.root).map((m) => [m, m.material as THREE.MeshStandardMaterial]));
    const restore = applyViewMode(built.root, 'uv');
    let mapped = 0;
    let withUv = 0;
    for (const [m, orig] of before) {
      const mat = m.material as THREE.MeshStandardMaterial;
      if (!m.geometry.getAttribute('uv')) {
        // authored without UVs: flagged in a solid colour instead of a meaningless checker
        expect(mat.color.getHexString()).toBe(NO_UV_COLOR.slice(1));
        continue;
      }
      withUv++;
      expect(mat.map).toBe(checkerTexture());
      expect(mat.normalMap ?? null).toBe(orig.normalMap ?? null);
      if (orig.normalMap) mapped++;
    }
    expect(mapped).toBeGreaterThan(0);
    expect(withUv).toBeGreaterThan(before.size / 2);
    restore();
    for (const [m, orig] of before) expect(m.material).toBe(orig);
  });

  it('shared materials stay shared under an override (one override per original)', () => {
    const built = build();
    applyViewMode(built.root, 'normals');
    const origToOverride = new Map<string, Set<THREE.Material>>();
    for (const m of meshesOf(built.root)) {
      expect((m.material as THREE.Material).type).toBe('MeshNormalMaterial');
      const k = m.material as THREE.Material;
      (origToOverride.get(k.uuid) ?? origToOverride.set(k.uuid, new Set()).get(k.uuid)!).add(k);
    }
    expect(origToOverride.size).toBeLessThan(meshesOf(built.root).length);
  });

  it('wireframe overlay: one skinned child per mesh sharing geometry, skeleton, bind matrix and live morph weights', () => {
    const c = createDefaultConfig();
    c.body.type = { preset: 'chubby', weights: {} };
    const built = build(c);
    const meshes = meshesOf(built.root).filter((m) => m.visible);
    const restore = applyViewMode(built.root, 'wireframe');
    for (const m of meshes) {
      const o = m.children.find((k) => k.userData[OVERLAY_KEY]) as THREE.SkinnedMesh;
      expect(o, m.name).toBeTruthy();
      expect(o.geometry).toBe(m.geometry);
      expect((o.material as THREE.MeshBasicMaterial).wireframe).toBe(true);
      expect(o.castShadow).toBe(false);
      if ((m as THREE.SkinnedMesh).isSkinnedMesh) {
        expect(o.isSkinnedMesh).toBe(true);
        expect(o.skeleton).toBe((m as THREE.SkinnedMesh).skeleton);
        expect(o.bindMatrix.equals((m as THREE.SkinnedMesh).bindMatrix)).toBe(true);
      }
      if (m.morphTargetInfluences) expect(o.morphTargetInfluences).toBe(m.morphTargetInfluences);
    }
    // overlay vertices follow skinning + morphs exactly
    const body = meshes.find((m) => m.name === 'body') as THREE.SkinnedMesh;
    const wire = body.children[0] as THREE.SkinnedMesh;
    built.skeleton.bones[BONE_INDEX.LeftForeArm]!.rotation.z = 1;
    built.root.updateMatrixWorld(true);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    for (let i = 0; i < body.geometry.getAttribute('position').count; i += 97) {
      body.getVertexPosition(i, a);
      wire.getVertexPosition(i, b);
      expect(a.distanceTo(b)).toBeLessThan(1e-9);
    }
    restore();
    for (const m of meshes) expect(m.children.some((k) => k.userData[OVERLAY_KEY])).toBe(false);
  });

  it('roughness view shows the configured GGX roughness (also from the toon preview)', () => {
    const c = createDefaultConfig();
    c.top.roughness = [0.31];
    for (const mode of ['standard', 'toon'] as const) {
      const built = build(c, mode);
      applyViewMode(built.root, 'roughness');
      const shirt = built.root.getObjectByName('shirt') as THREE.Mesh;
      expect((shirt.material as THREE.MeshStandardMaterial).roughness, mode).toBeCloseTo(0.31, 5);
      const body = built.root.getObjectByName('body') as THREE.Mesh;
      expect((body.material as THREE.MeshStandardMaterial).roughness, mode).toBeCloseTo(0.6, 5);
    }
  });

  it('skin weights: heatmap material on every mesh; CPU weights per vertex sum to 1 over the bones', () => {
    const built = build();
    applyViewMode(built.root, 'weights', { bone: BONE_INDEX.Head });
    let headHits = 0;
    for (const m of meshesOf(built.root)) {
      expect((m.material as THREE.Material).customProgramCacheKey()).toBe('cb-view-weights');
      const g = m.geometry;
      for (let i = 0; i < g.getAttribute('position').count; i += 13) {
        let sum = 0;
        for (let b = 0; b < BONE_NAMES.length; b++) sum += vertexBoneWeight(g, i, b);
        expect(Math.abs(sum - 1)).toBeLessThan(1e-4);
        if (vertexBoneWeight(g, i, BONE_INDEX.Head) > 0.99) headHits++;
      }
    }
    expect(headHits).toBeGreaterThan(50);
  });

  it('shader patches hit the stock three chunks (weights, roughness, wireframe)', () => {
    const patch = (mat: THREE.Material, lib: 'lambert' | 'physical' | 'basic') => {
      const l = THREE.ShaderLib[lib];
      const shader = {
        vertexShader: l.vertexShader, fragmentShader: l.fragmentShader, uniforms: {},
      } as unknown as THREE.WebGLProgramParametersWithUniforms;
      mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
      return shader;
    };
    const src = new THREE.MeshStandardMaterial();
    const w = patch(weightsMaterial(src), 'lambert');
    expect(w.vertexShader).toContain('vCbWeight = dot( skinWeight');
    expect(w.fragmentShader).toContain('cbHeat( vCbWeight )');
    expect((w.uniforms as Record<string, unknown>).cbBone).toBeDefined();
    expect(patch(roughnessMaterial(src), 'physical').fragmentShader).toContain('vec3( pow( clamp( roughnessFactor');
    expect(patch(wireframeMaterial('#ff0000'), 'basic').vertexShader).toContain('gl_Position.z -= 0.0004');
  });
});

describe('face decal in debug views', () => {
  it('is hidden in uv / normals / roughness / weights and shown again on restore', () => {
    // rev10 body: the decals are the blush meshes (atlas bodies: the face plate)
    const faceMaterial = new THREE.MeshBasicMaterial({ name: 'face', transparent: true });
    const built = buildCharacter(createDefaultConfig(), { materials: new MaterialFactory({ faceMaterial }), onMissingPreset: () => {} });
    const decals = meshesOf(built.root).filter((m) => isFaceDecal(m));
    expect(decals.length).toBeGreaterThan(0);
    for (const mode of ['uv', 'normals', 'roughness', 'weights'] as const) {
      const restore = applyViewMode(built.root, mode);
      for (const d of decals) expect(d.visible, mode).toBe(false);
      restore();
      for (const d of decals) expect(d.visible, mode).toBe(true);
    }
  });
});

describe('view settings + lighting (Q69)', () => {
  it('sanitizeView: defaults (shaded, PCF soft 2048, DoF off) and rejects bad values', () => {
    expect(sanitizeView(null)).toEqual(DEFAULT_VIEW);
    expect(DEFAULT_VIEW).toMatchObject({ mode: 'shaded', shadows: true, shadowType: 'pcfsoft', shadowMapSize: 2048, dof: false, hairPhysics: true });
    expect(sanitizeView({ mode: 'weights', weightBone: 'Head', shadowMapSize: 4096, shadowType: 'pcf', dof: true, shadows: false, hairPhysics: false, quality: 'lite' }))
      .toEqual({ mode: 'weights', weightBone: 'Head', shadowMapSize: 4096, shadowType: 'pcf', dof: true, shadows: false, hairPhysics: false, quality: 'lite' });
    expect(sanitizeView({ mode: 'x', weightBone: 'Tail', shadowMapSize: 333, dof: 'yes', hairPhysics: 1, quality: 'ultra' })).toEqual(DEFAULT_VIEW);
  });

  it('shadow params: default = the old cozy numbers; bias shrinks with texel size; soft keeps world penumbra', () => {
    expect(shadowParams({ type: 'pcfsoft', mapSize: 2048 })).toEqual({ radius: COZY.shadowRadius, bias: COZY.shadowBias, normalBias: COZY.shadowNormalBias });
    const lo = shadowParams({ type: 'pcfsoft', mapSize: 1024 });
    const hi = shadowParams({ type: 'pcfsoft', mapSize: 4096 });
    expect(Math.abs(hi.bias)).toBeLessThan(Math.abs(lo.bias));
    expect(hi.normalBias).toBeLessThan(lo.normalBias);
    expect(hi.radius / 4096).toBeCloseTo(lo.radius / 1024, 9);
    expect(shadowParams({ type: 'pcf', mapSize: 2048 }).radius).toBeLessThan(2);
    const key = new THREE.DirectionalLight();
    configureKeyShadow(key, { type: 'pcf', mapSize: 4096 });
    expect(key.shadow.mapSize.x).toBe(4096);
  });

  it('cyc backdrop: flat floor under the stage, wall beyond the max orbit distance (5 m)', () => {
    const g = createCycGeometry(32);
    g.computeBoundingBox();
    expect(g.boundingBox!.min.y).toBeCloseTo(0, 6);
    expect(g.boundingBox!.max.y).toBe(CYC.height);
    expect(CYC.floorRadius).toBeGreaterThan(5);
    expect(CYC.y).toBeLessThan(0); // under the floor disc
    g.dispose();
  });

  it('three-point rig: key casts shadows when asked, fill and rim are dimmer than the key, rim behind', () => {
    const scene = new THREE.Scene();
    const key = addThreePointLights(scene, { type: 'pcfsoft', mapSize: 1024 });
    const lights = scene.children as THREE.DirectionalLight[];
    expect(lights.map((l) => l.name)).toEqual(['cozy-key', 'cozy-fill', 'cozy-rim']);
    expect(key.castShadow).toBe(true);
    const [, fill, rim] = lights;
    expect(fill!.intensity).toBeLessThan(key.intensity / 4);
    expect(rim!.intensity).toBeLessThan(key.intensity / 3);
    expect(rim!.position.z).toBeLessThan(0);
    expect(fill!.position.x * key.position.x).toBeLessThan(0); // opposite sides
  });
});
