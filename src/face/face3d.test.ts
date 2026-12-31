/**
 * 3D face (Q67) against a SYNTHETIC rev10-style body GLB (cb-s1 hasn't published rev10 yet): eye / brow / mouth
 * meshes with ARKit morphs + a legacy face plate, exported with GLTFExporter, loaded through the real GLB path.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import '../parts';
import { MaterialFactory, blushFalloffTexture } from '../parts/materials';
import { parseGlb, setGlbPartScene, glbFace3D } from '../parts/glb/loader';
import { createDefaultConfig, type CharacterConfig } from '../config';
import { buildCharacter } from '../build/buildCharacter';
import { buildSkeleton } from '../rig/skeleton';
import { exportGlb } from '../export/exportGlb';
import { exportClips, exportExtras } from '../export/clips';
import * as faceHelper from '../../public/face-helper.js';
import {
  ARKIT_KEYS, BLINK_PERIOD, EXPRESSION_WEIGHTS, blinkWeight, faceWeights, presetOffsets, type ArkitKey,
} from './blendshapes';
import { EXPRESSION_NAMES } from './expressions';
import { applyFaceWeights, isFace3D } from './face3d';

const FACE_KEYS: ArkitKey[] = ['eyeBlinkLeft', 'eyeBlinkRight', 'eyeWideLeft', 'eyeWideRight', 'browInnerUp', 'jawOpen', 'mouthSmileLeft', 'mouthSmileRight'];

/** A small box mesh skinned 100 % to Head, with the given morph names (each a small +Y delta). */
function headMesh(name: string, material: string, at: THREE.Vector3, skeleton: THREE.Skeleton, morphs: string[]): THREE.SkinnedMesh {
  const g = new THREE.BoxGeometry(0.02, 0.02, 0.02).toNonIndexed();
  g.translate(at.x, at.y, at.z);
  const n = g.getAttribute('position').count;
  const head = skeleton.bones.findIndex((b) => b.name === 'mixamorigHead');
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(n * 4).fill(0).map((_, i) => (i % 4 === 0 ? head : 0)), 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Array(n * 4).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
  g.morphAttributes.position = morphs.map(() => new THREE.Float32BufferAttribute(new Array(n * 3).fill(0).map((_, i) => (i % 3 === 1 ? 0.002 : 0)), 3));
  g.morphTargetsRelative = true;
  const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ name: material, color: '#777777' }));
  m.name = name;
  m.morphTargetDictionary = Object.fromEntries(morphs.map((k, i) => [k, i]));
  m.morphTargetInfluences = morphs.map(() => 0);
  return m;
}

async function syntheticBodyGlb(): Promise<ArrayBuffer> {
  const rig = buildSkeleton(createDefaultConfig().proportions);
  const scene = new THREE.Group();
  scene.add(rig.root);
  const head = rig.bones.Head.getWorldPosition(new THREE.Vector3());
  const at = (x: number, y: number, z: number) => head.clone().add(new THREE.Vector3(x, y, z));
  const meshes = [
    headMesh('body', 'skin', at(0, 0.1, 0), rig.skeleton, ['body_chubby', 'jawOpen', 'cheekPuff']),
    headMesh('eye_L', 'eye', at(0.04, 0.12, 0.15), rig.skeleton, FACE_KEYS),
    headMesh('eye_R', 'eye.001', at(-0.04, 0.12, 0.15), rig.skeleton, FACE_KEYS),
    headMesh('brow_L', 'brow', at(0.04, 0.16, 0.15), rig.skeleton, ['browInnerUp', 'browDownLeft']),
    headMesh('mouth', 'mouth', at(0, 0.06, 0.15), rig.skeleton, ['jawOpen', 'mouthSmileLeft', 'mouthSmileRight']),
    headMesh('tongue', 'tongue', at(0, 0.05, 0.14), rig.skeleton, ['tongueOut']),
    headMesh('eye_hl_L', 'eye_hl', at(0.045, 0.125, 0.16), rig.skeleton, ['eyeBlinkLeft']),
    headMesh('blush_L', 'blush', at(0.07, 0.08, 0.14), rig.skeleton, ['cheekSquintLeft']),
    headMesh('face', 'face', at(0, 0.1, 0.16), rig.skeleton, []),
  ];
  for (const m of meshes) {
    m.bind(rig.skeleton, new THREE.Matrix4());
    scene.add(m);
  }
  scene.updateMatrixWorld(true);
  return (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer;
}

const parse = (buf: ArrayBuffer) => new Promise<GLTF>((res, rej) => new GLTFLoader().parse(buf, '', res, rej));
const glbJson = (buf: ArrayBuffer) => JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, new DataView(buf).getUint32(12, true)))) as {
  meshes: { name?: string; extras?: { targetNames?: string[] } }[];
};
const faceMaterial = new THREE.MeshBasicMaterial({ name: 'face', transparent: true });
const build = (c: CharacterConfig) => buildCharacter(c, { materials: new MaterialFactory({ faceMaterial }), onMissingPreset: () => {} });

describe('blendshape data (Q67)', () => {
  it('25 ARKit keys; every expression is a weight set over them; weights in 0..1', () => {
    expect(ARKIT_KEYS.length).toBe(25);
    expect(Object.keys(EXPRESSION_WEIGHTS).sort()).toEqual([...EXPRESSION_NAMES].sort());
    for (const [name, w] of Object.entries(EXPRESSION_WEIGHTS)) {
      for (const [k, v] of Object.entries(w)) {
        expect((ARKIT_KEYS as readonly string[]).includes(k), `${name}.${k}`).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
    expect(EXPRESSION_WEIGHTS.blink).toEqual({ eyeBlinkLeft: 1, eyeBlinkRight: 1 });
    // atlas wink closes the image-right eye = character's left
    expect(EXPRESSION_WEIGHTS.wink!.eyeBlinkLeft).toBeGreaterThan(0.9);
    expect(EXPRESSION_WEIGHTS.wink!.eyeBlinkRight).toBeUndefined();
  });

  it('feature presets become offsets; faceWeights adds + clamps', () => {
    const face = createDefaultConfig().face;
    expect(presetOffsets({ ...face, eyes: { ...face.eyes, preset: 'round' } }).eyeWideLeft).toBeCloseTo(0.2);
    expect(presetOffsets({ ...face, brows: { ...face.brows, preset: 'straight' } }).browDownRight).toBeCloseTo(0.15);
    const w = faceWeights({ ...face, mouth: { ...face.mouth, preset: 'smile' } }, 'laugh');
    expect(w.mouthSmileLeft).toBe(1); // 1 + 0.15 clamped
    expect(faceWeights(face, 'neutral').eyeBlinkLeft).toBeUndefined();
  });

  it('blink: 0..1, closes fully once per period, otherwise open', () => {
    let peaks = 0;
    let prev = 0;
    for (let t = 0; t < BLINK_PERIOD * 3; t += 0.01) {
      const b = blinkWeight(t);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(1);
      if (b > 0.9 && prev <= 0.9) peaks++;
      prev = b;
    }
    expect(peaks).toBe(4); // 3 blinks + one double blink
    expect(blinkWeight(BLINK_PERIOD * 0.5)).toBe(0);
  });
});

describe('3D face path on a synthetic rev10 body', () => {
  it('blush (Q67b): cheeks colour, shared radial falloff map, soft decal, opacity by expression, none hides', () => {
    const c = createDefaultConfig();
    c.face.cheeks.color = '#ff8899';
    const mat = (cfg: CharacterConfig) => build(cfg).meshes.find((m) => m.name === 'blush_L')?.material as THREE.MeshStandardMaterial | undefined;
    const m = mat(c)!;
    expect(m.color.getHexString()).toBe('ff8899');
    expect(m.map).toBe(blushFalloffTexture());
    expect(m.transparent).toBe(true);
    expect(m.depthWrite).toBe(false);
    expect(m.polygonOffset).toBe(true);
    const tex = blushFalloffTexture();
    const a = (x: number, y: number) => (tex.image.data as Uint8Array)[(y * 64 + x) * 4 + 3]!;
    expect(a(32, 32)).toBe(255);
    expect(a(0, 32)).toBe(0);
    expect(a(16, 32)).toBeGreaterThan(0);
    expect(a(16, 32)).toBeLessThan(255);
    const laugh = { ...c, face: { ...c.face, expression: 'laugh' } };
    const tired = { ...c, face: { ...c.face, expression: 'tired' } };
    expect(mat(laugh)!.opacity).toBeGreaterThan(mat(tired)!.opacity);
    expect(mat({ ...c, face: { ...c.face, cheeks: { ...c.face.cheeks, preset: 'none' } } })).toBeUndefined();
  });

  beforeAll(async () => {
    vi.stubGlobal('self', globalThis);
    class FakeImageBitmap { constructor(public width = 64, public height = 64) {} close() {} }
    class FakeOffscreenCanvas {
      constructor(public width: number, public height: number) {}
      getContext() { return new Proxy({}, { get: () => () => ({ data: new Uint8ClampedArray(this.width * this.height * 4) }), set: () => true }); }
      async convertToBlob(o?: { type?: string }) {
        return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: o?.type ?? 'image/png' });
      }
    }
    vi.stubGlobal('ImageBitmap', FakeImageBitmap);
    vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    vi.stubGlobal('createImageBitmap', async () => new FakeImageBitmap());
    setGlbPartScene({ slot: 'body', id: 'v2-chibi', label: 'Chibi' }, await parseGlb(await syntheticBodyGlb()));
  });
  afterAll(() => vi.unstubAllGlobals());

  it('feature-detects the 3D face, drops the atlas plate, colours eye/brow/mouth from the face pickers', () => {
    expect(glbFace3D('body', 'v2-chibi')).toBe(true);
    const c = createDefaultConfig();
    c.face.eyes.color = '#112233';
    c.face.brows.color = '#445566';
    c.face.mouth.color = '#778899';
    const built = build(c);
    expect(isFace3D(built.meshes)).toBe(true);
    const by = (n: string) => built.meshes.find((m) => m.name === n)!;
    expect(built.meshes.some((m) => m.userData.region === 'face')).toBe(false);
    const eye = by('eye_L').material as THREE.MeshPhysicalMaterial;
    expect(eye.color.getHexString()).toBe('112233');
    expect(eye.clearcoat).toBe(1);
    expect(eye.roughness).toBeLessThan(0.3);
    // catchlight: fixed white emissive, ignores the eye colour
    const hl = by('eye_hl_L').material as THREE.MeshStandardMaterial;
    expect(hl.color.getHexString()).toBe('ffffff');
    expect(hl.emissive.getHexString()).toBe('ffffff');
    expect(hl.emissiveIntensity).toBe(1);
    expect((by('brow_L').material as THREE.MeshStandardMaterial).color.getHexString()).toBe('445566');
    expect((by('mouth').material as THREE.MeshStandardMaterial).color.getHexString()).toBe('778899');
    c.face.brows.preset = 'none';
    expect(build(c).meshes.some((m) => m.name === 'brow_L')).toBe(false);
  });

  it('the configured expression drives the morphs at build; applyFaceWeights leaves body morphs alone', () => {
    const c = createDefaultConfig();
    c.face.expression = 'surprised';
    c.body.type = { preset: 'chubby', weights: {} };
    const built = build(c);
    const eye = built.meshes.find((m) => m.name === 'eye_L')!;
    const w = faceWeights(c.face);
    expect(eye.morphTargetInfluences![eye.morphTargetDictionary!.eyeWideLeft!]).toBeCloseTo(w.eyeWideLeft!, 6);
    const body = built.meshes.find((m) => m.name === 'body')!;
    expect(body.morphTargetInfluences![body.morphTargetDictionary!.jawOpen!]).toBeCloseTo(w.jawOpen!, 6);
    applyFaceWeights(built.meshes, {});
    expect(body.morphTargetInfluences![body.morphTargetDictionary!.jawOpen!]).toBe(0);
    expect(body.morphTargetInfluences![body.morphTargetDictionary!.body_chubby!]).toBe(1);
  });

  it('export keeps targetNames, adds the face_blink clip + expression sets; face-helper switches them on the GLB', async () => {
    const c = createDefaultConfig();
    const built = build(c);
    const clips = exportClips(built.clips, c, new Set(), { meshes: built.meshes });
    const blink = clips.find((k) => k.name === 'face_blink')!;
    expect(blink).toBeTruthy();
    expect(blink.duration).toBeCloseTo(BLINK_PERIOD, 5);
    expect(blink.tracks.some((t) => t.name === 'eye_L.morphTargetInfluences[eyeBlinkLeft]')).toBe(true);
    const buf = await exportGlb(built.root, { clips, extras: exportExtras(c, built.meshes) });
    const json = glbJson(buf);
    const eyeJson = json.meshes.find((m) => m.name === 'eye_L' || m.extras?.targetNames?.includes('eyeWideLeft'))!;
    expect(eyeJson.extras!.targetNames).toEqual(expect.arrayContaining(['eyeBlinkLeft', 'eyeWideLeft', 'browInnerUp']));
    const mats = (JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, new DataView(buf).getUint32(12, true)))) as {
      materials: { name?: string; alphaMode?: string; pbrMetallicRoughness?: { baseColorTexture?: unknown } }[];
    }).materials;
    const blushMat = mats.find((m) => m.name?.startsWith('blush_'))!;
    expect(blushMat.alphaMode).toBe('BLEND');
    const hlMat = mats.find((m) => m.name?.startsWith('eye_hl_')) as { emissiveFactor?: number[] } | undefined;
    expect(hlMat?.emissiveFactor).toEqual([1, 1, 1]); // catchlight stays self-lit in the GLB
    expect((mats.find((m) => m.name?.startsWith('skin_')) as { emissiveFactor?: number[] }).emissiveFactor).toBeUndefined(); // falloff survives export as baseColorTexture alpha
    expect(blushMat.pbrMetallicRoughness?.baseColorTexture).toBeDefined();
    const gltf = await parse(buf);
    expect(gltf.animations.some((a) => a.name === 'face_blink')).toBe(true);
    const model = gltf.scene;
    expect(faceHelper.setExpression(model, 'surprised')).toBe(true);
    expect(faceHelper.getExpression(model)).toBe('surprised');
    let eye: THREE.Mesh | undefined;
    model.traverse((o) => { if ((o as THREE.Mesh).morphTargetDictionary?.eyeWideLeft !== undefined && !eye) eye = o as THREE.Mesh; });
    expect(eye!.morphTargetInfluences![eye!.morphTargetDictionary!.eyeWideLeft!]).toBeCloseTo(faceWeights(c.face, 'surprised').eyeWideLeft!, 5);
    expect(faceHelper.setExpression(model, 'nope')).toBe(false);
  });
});
