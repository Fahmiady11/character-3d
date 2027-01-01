/**
 * Rig view (SPEC Q78) against a SYNTHETIC body GLB carrying the full ARKit 52 + 15 viseme morphs and the new face
 * joints (Jaw, LeftEye, RightEye; children of Head), loaded through the real GLB part path: face bones appended to
 * the skeleton, skeleton overlay groups + following the pose, face controls / sliders driving the morphs, saving
 * into config.face.weights, export carrying bones + morph names.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import '../../parts';
import { parseGlb, setGlbPartScene } from '../../parts/glb/loader';
import { createDefaultConfig, migrate, type CharacterConfig } from '../../config';
import { NONE } from '../../config/schema';
import { buildCharacter } from '../../build/buildCharacter';
import { buildSkeleton } from '../../rig/skeleton';
import { boneName } from '../../rig/bones';
import { FACE_BONE_NAMES, HAIR_INDEX_BASE, extraBoneFromName, hairSpecOf } from '../../rig/hairBones';
import { HairSpring } from '../../anim/spring';
import { ARKIT52_KEYS, FACE_SHAPE_KEYS, VISEME_KEYS, faceWeights } from '../../face/blendshapes';
import { applyFaceWeights, faceMorphMeshes, isFace3D } from '../../face/face3d';
import {
  FACE_CONTROLS, controlKeys, controlValue, controlWeights, filterShapes, formatControl, previewWeights, saveRigWeights, shapeGroup,
} from '../../face/rigControls';
import { SkeletonOverlay, boneGroup, rigSegments } from './skeletonOverlay';
import { ANCHOR_LIFT, faceAnchors, facesCamera, headSkinMatrix } from './faceAnchors';
import { exportGlb } from '../../export/exportGlb';
import { previewStore } from '../previewStore';
import { VIEW_MODES, applyViewMode } from '../viewModes';

const BODY_ID = 'zz-rig-body';
const ALL = [...ARKIT52_KEYS, ...VISEME_KEYS];

async function syntheticFaceGlb(): Promise<ArrayBuffer> {
  const rig = buildSkeleton(createDefaultConfig().proportions);
  const scene = new THREE.Group();
  scene.add(rig.root);
  rig.root.updateMatrixWorld(true);
  const head = rig.bones.Head.getWorldPosition(new THREE.Vector3());
  const face: Record<string, [number, number, number]> = { Jaw: [0, 0.02, 0.03], LeftEye: [0.05, 0.12, 0.1], RightEye: [-0.05, 0.12, 0.1] };
  const extra = FACE_BONE_NAMES.map((n) => {
    const b = new THREE.Bone();
    b.name = n === 'Jaw' ? 'mixamorigJaw' : n; // prefix tolerated
    b.position.set(...face[n]!);
    rig.bones.Head.add(b);
    return b;
  });
  rig.root.updateMatrixWorld(true);
  const bones = [...rig.skeleton.bones, ...extra];
  const skeleton = new THREE.Skeleton(bones);
  const H = bones.indexOf(rig.bones.Head);
  const mk = (name: string, material: string, at: THREE.Vector3, joint: number, morphs: readonly string[]) => {
    const g = new THREE.BoxGeometry(0.04, 0.04, 0.04, 2, 2, 2);
    g.deleteAttribute('uv');
    g.translate(at.x, at.y, at.z);
    const n = g.getAttribute('position').count;
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Array.from({ length: n * 4 }, (_, i) => (i % 4 === 0 ? joint : i % 4 === 1 ? H : 0)), 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array.from({ length: n * 4 }, (_, i) => (i % 4 === 0 ? 0.7 : i % 4 === 1 ? 0.3 : 0)), 4));
    g.morphAttributes.position = morphs.map((_, k) => new THREE.Float32BufferAttribute(
      Array.from({ length: n * 3 }, (_, i) => (i % 3 === 1 ? -0.001 * (k + 1) : 0)), 3));
    g.morphTargetsRelative = true;
    const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ name: material }));
    m.name = name;
    m.morphTargetDictionary = Object.fromEntries(morphs.map((k, i) => [k, i]));
    m.morphTargetInfluences = morphs.map(() => 0);
    m.bind(skeleton, new THREE.Matrix4());
    scene.add(m);
  };
  mk('body', 'skin', head.clone().add(new THREE.Vector3(0, 0, 0.05)), bones.indexOf(extra[0]!), ALL);
  mk('eye_L', 'eye', head.clone().add(new THREE.Vector3(0.05, 0.12, 0.1)), bones.indexOf(extra[1]!), ['eyeBlinkLeft', 'eyeLookUpLeft']);
  mk('eye_R', 'eye', head.clone().add(new THREE.Vector3(-0.05, 0.12, 0.1)), bones.indexOf(extra[2]!), ['eyeBlinkRight', 'eyeLookUpRight']);
  scene.updateMatrixWorld(true);
  return (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer;
}

function cfg(mut?: (c: CharacterConfig) => void): CharacterConfig {
  const c = createDefaultConfig();
  for (const s of ['top', 'outer', 'bottom', 'shoes', 'hair', 'hat', 'glasses', 'back', 'handheld'] as const) c[s].preset = NONE;
  c.body.preset = BODY_ID;
  mut?.(c);
  return c;
}
const build = (c = cfg()) => buildCharacter(c, { onMissingPreset: () => {} });

beforeAll(async () => {
  setGlbPartScene({ slot: 'body', id: BODY_ID, label: 'Rig body' }, await parseGlb(await syntheticFaceGlb()));
}, 30_000);

describe('blendshape key sets (Q78)', () => {
  it('ARKit 52 + 15 visemes, unique, exact names', () => {
    expect(ARKIT52_KEYS).toHaveLength(52);
    expect(VISEME_KEYS).toHaveLength(15);
    expect(new Set(FACE_SHAPE_KEYS).size).toBe(67);
    for (const k of ['eyeLookInLeft', 'jawForward', 'mouthRollUpper', 'mouthShrugLower', 'mouthPressRight', 'noseSneerLeft', 'tongueOut']) {
      expect(ARKIT52_KEYS).toContain(k);
    }
  });
});

describe('face bones Jaw / LeftEye / RightEye (Q78)', () => {
  it('name parsing: exact or mixamorig prefix; unknown → null', () => {
    expect(extraBoneFromName('Jaw')).toBe('Jaw');
    expect(extraBoneFromName('mixamorigJaw')).toBe('Jaw');
    expect(extraBoneFromName('mixamorig:LeftEye.001')).toBe('LeftEye');
    expect(extraBoneFromName('Nose')).toBeNull();
  });

  it('appended to the skeleton as children of Head, skins remapped, no hair spring / bake spec', () => {
    const b = build();
    const head = b.rig.bones.Head;
    for (const n of FACE_BONE_NAMES) {
      const bone = b.rig.hair!.bones[n]!;
      expect(bone.parent).toBe(head);
      expect(b.rig.hair!.index[n]).toBeGreaterThanOrEqual(HAIR_INDEX_BASE);
      expect(b.skeleton.bones[b.rig.hair!.index[n]!]).toBe(bone);
    }
    const jaw = b.rig.hair!.index.Jaw!;
    const body = b.meshes.find((m) => m.name === 'body')!;
    expect(body.geometry.getAttribute('skinIndex').getComponent(0, 0)).toBe(jaw);
    expect(HairSpring.create(b.rig)).toBeNull();
    expect(hairSpecOf(b.rig)).toEqual([]);
  });

  it('every ARKit / viseme morph is driven by name; visemes included', () => {
    const b = build();
    expect(isFace3D(b.meshes)).toBe(true);
    const fm = faceMorphMeshes(b.meshes);
    expect(fm.map((m) => m.name).sort()).toEqual(['body', 'eye_L', 'eye_R']);
    applyFaceWeights(fm, { viseme_aa: 0.8, mouthRollLower: 0.3, eyeBlinkLeft: 1 });
    const body = fm.find((m) => m.name === 'body')!;
    expect(body.morphTargetInfluences![body.morphTargetDictionary!.viseme_aa!]).toBeCloseTo(0.8);
    expect(body.morphTargetInfluences![body.morphTargetDictionary!.mouthRollLower!]).toBeCloseTo(0.3);
    expect(body.morphTargetInfluences![body.morphTargetDictionary!.jawOpen!]).toBe(0);
    const eye = fm.find((m) => m.name === 'eye_L')!;
    expect(eye.morphTargetInfluences![eye.morphTargetDictionary!.eyeBlinkLeft!]).toBe(1);
  });

  it('export: face bones under the Head + all 67 morph names', async () => {
    const b = build();
    const scene = await parseGlb(await exportGlb(b.root));
    const jaw = scene.getObjectByName('Jaw');
    expect(jaw?.parent?.name).toBe(boneName('Head'));
    expect(scene.getObjectByName('LeftEye')).toBeDefined();
    let body: THREE.Mesh | undefined;
    scene.traverse((o) => { if (o.name === 'body' && (o as THREE.Mesh).isMesh) body = o as THREE.Mesh; });
    expect(Object.keys(body!.morphTargetDictionary!).sort()).toEqual([...ALL].sort());
  });
});

describe('skeleton overlay', () => {
  it('groups: body / finger / hair / face', () => {
    expect(boneGroup(boneName('Spine1'))).toBe('body');
    expect(boneGroup(boneName('LeftHandIndex2'))).toBe('finger');
    expect(boneGroup('Hair_TailL_02')).toBe('hair');
    expect(boneGroup('Jaw')).toBe('face');
    expect(boneGroup('LeftEye')).toBe('face');
  });

  it('one segment per non-root bone (incl. fingers + face bones), joints follow the animated pose', () => {
    const b = build();
    const segs = rigSegments(b.skeleton);
    expect(segs).toHaveLength(b.skeleton.bones.length - 1);
    expect(segs.filter((s) => s.group === 'face')).toHaveLength(3);
    expect(segs.filter((s) => s.group === 'finger').length).toBeGreaterThanOrEqual(30);
    const ov = new SkeletonOverlay(b.skeleton);
    const jaw = b.rig.hair!.index.Jaw!;
    const rest = ov.joint(jaw).clone();
    expect(rest.distanceTo(b.rig.hair!.bones.Jaw!.getWorldPosition(new THREE.Vector3()))).toBeLessThan(1e-6);
    b.rig.bones.Neck.rotation.x = 0.6; // nod: the jaw joint must move with it
    ov.update();
    expect(ov.joint(jaw).distanceTo(rest)).toBeGreaterThan(0.01);
    expect(ov.joint(jaw).distanceTo(b.rig.hair!.bones.Jaw!.getWorldPosition(new THREE.Vector3()))).toBeLessThan(1e-6);
    // the overlay is marked so view modes skip it
    expect(ov.object.userData.cbViewOverlay).toBe(true);
    ov.dispose();
  });
});

describe('face controls + slider panel math', () => {
  const mouthL = FACE_CONTROLS.find((c) => c.id === 'mouth_L')!;

  it('every control key is an ARKit 52 name; ids unique', () => {
    expect(new Set(FACE_CONTROLS.map((c) => c.id)).size).toBe(FACE_CONTROLS.length);
    for (const c of FACE_CONTROLS) for (const k of controlKeys(c)) expect(ARKIT52_KEYS).toContain(k);
    const covered = new Set(FACE_CONTROLS.flatMap(controlKeys));
    for (const k of ['jawOpen', 'jawLeft', 'eyeLookUpLeft', 'browDownRight', 'cheekPuff', 'noseSneerLeft', 'mouthSmileLeft']) expect(covered).toContain(k);
  });

  it('drag → weight pair, round-trips through controlValue, tooltip format', () => {
    const w = controlWeights(mouthL, 0.6, -0.2);
    expect(w).toEqual({ mouthStretchLeft: 0.6, mouthDimpleLeft: 0, mouthSmileLeft: 0, mouthFrownLeft: 0.2 });
    const [u, v] = controlValue(mouthL, w);
    expect(u).toBeCloseTo(0.6);
    expect(v).toBeCloseTo(-0.2);
    expect(formatControl(mouthL, 0.6, -0.2)).toBe('mouthStretch 0.6 / smile -0.2');
    const jaw = FACE_CONTROLS.find((c) => c.id === 'jaw')!;
    expect(controlWeights(jaw, 0, -1)).toMatchObject({ jawOpen: 1, mouthClose: 0 });
    expect(controlWeights(jaw, 2, 0)).toMatchObject({ jawLeft: 1 }); // clamped
  });

  it('search + groups + preview override', () => {
    expect(filterShapes('viseme')).toEqual([...VISEME_KEYS]);
    expect(filterShapes('SMILE')).toEqual(['mouthSmileLeft', 'mouthSmileRight']);
    expect(filterShapes('')).toHaveLength(67);
    expect(shapeGroup('viseme_PP')).toBe('Visemes');
    expect(shapeGroup('jawForward')).toBe('Jaw');
    expect(shapeGroup('mouthPressLeft')).toBe('Mouth');
    expect(previewWeights({ jawOpen: 0.2, mouthSmileLeft: 0.5 }, { jawOpen: 0.9 })).toEqual({ jawOpen: 0.9, mouthSmileLeft: 0.5 });
  });

  it('previewStore overrides are preview-only and resettable', () => {
    const s = previewStore.getState();
    s.resetRig();
    s.setRigWeights({ viseme_O: 0.7, jawOpen: 0.4 });
    expect(previewStore.getState().rigWeights).toEqual({ viseme_O: 0.7, jawOpen: 0.4 });
    s.resetRig(['jawOpen']);
    expect(previewStore.getState().rigWeights).toEqual({ viseme_O: 0.7 });
    s.resetRig();
    expect(previewStore.getState().rigWeights).toEqual({});
  });

  it('save to expression: face.weights offsets reproduce the preview; migrate keeps valid keys only', () => {
    const c = cfg((x) => { x.face.expression = 'smile'; });
    const base = faceWeights(c.face);
    const overrides = { mouthSmileLeft: 0.2, viseme_aa: 0.5, jawOpen: 0 };
    const weights = saveRigWeights(c.face, overrides);
    c.face.weights = weights;
    const after = faceWeights(c.face);
    expect(after.mouthSmileLeft).toBeCloseTo(0.2);
    expect(after.viseme_aa).toBeCloseTo(0.5);
    expect(after.mouthSmileRight).toBeCloseTo(base.mouthSmileRight!);
    expect(weights.jawOpen).toBeUndefined(); // no change → no offset
    const m = migrate({ ...JSON.parse(JSON.stringify(c)), face: { ...c.face, weights: { ...weights, bogus: 1, jawOpen: 'x', mouthClose: 5 } } });
    expect(m.face.weights).toEqual({ ...weights, mouthClose: 1 });
    expect(migrate(JSON.parse(JSON.stringify(cfg()))).face.weights).toBeUndefined();
  });
});

describe('view mode', () => {
  it("'rig' is a view mode that keeps the shaded materials", () => {
    expect(VIEW_MODES).toContain('rig');
    const b = build();
    const before = b.meshes.map((m) => m.material);
    const restore = applyViewMode(b.root, 'rig');
    expect(b.meshes.map((m) => m.material)).toEqual(before);
    restore();
  });
});

describe('face control anchors (on the real features, follow the head)', () => {
  const centroid = (m: THREE.Mesh) => {
    const pos = m.geometry.getAttribute('position');
    const c = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) c.add(new THREE.Vector3().fromBufferAttribute(pos, i));
    return c.divideScalar(pos.count);
  };

  it('eye controls sit on the eye meshes; missing features fall back onto the face socket plane', () => {
    const b = build();
    const a = faceAnchors(b.meshes, b.rig);
    const eL = centroid(b.meshes.find((m) => m.name === 'eye_L')!);
    const eR = centroid(b.meshes.find((m) => m.name === 'eye_R')!);
    expect(a.gaze!.x).toBeCloseTo(0, 6);
    expect(a.gaze!.y).toBeCloseTo((eL.y + eR.y) / 2, 6);
    expect(a.lid_L!.x).toBeGreaterThan(eL.x);
    expect(a.lid_R!.x).toBeLessThan(eR.x);
    expect(Math.abs(a.lid_L!.y - eL.y)).toBeLessThan(1e-6);
    // brows from the eyes (no brow mesh), above them
    expect(a.brow_L!.y).toBeGreaterThan(eL.y);
    // no mouth mesh: socket fallback, on the socket plane (no floating in front of the face)
    b.rig.root.updateMatrixWorld(true);
    const socket = new THREE.Vector3().setFromMatrixPosition(b.rig.sockets.face.matrix).applyMatrix4(b.rig.bones.Head.matrixWorld);
    expect(a.jaw!.z).toBeCloseTo(socket.z + ANCHOR_LIFT, 6);
    expect(a.jaw!.y).toBeLessThan(socket.y);
    expect(Object.keys(a).sort()).toEqual(FACE_CONTROLS.map((c) => c.id).sort());
  });

  it('anchors are carried by the Head (turn + nod), and hide when the face turns away', () => {
    const b = build();
    const a = faceAnchors(b.meshes, b.rig);
    const hi = b.rig.sockets.face.boneIndex;
    const skin = headSkinMatrix(b.skeleton, hi);
    expect(a.gaze!.clone().applyMatrix4(skin).distanceTo(a.gaze!)).toBeLessThan(1e-6); // rest = identity
    const head = b.rig.bones.Head;
    const headPos = () => head.getWorldPosition(new THREE.Vector3());
    const d0 = a.gaze!.distanceTo(headPos());
    b.rig.bones.Neck.rotation.set(0.3, 0.8, 0); // nod + turn to the character's left
    b.rig.root.updateMatrixWorld(true);
    headSkinMatrix(b.skeleton, hi, skin);
    const g = a.gaze!.clone().applyMatrix4(skin);
    expect(g.distanceTo(headPos())).toBeCloseTo(d0, 6); // rigidly attached to the head
    expect(g.x).toBeGreaterThan(headPos().x + 0.01); // turned left: the face (and the box) moved to +X
    const front = new THREE.Vector3(Math.sin(0.8), 0.5, Math.cos(0.8)).multiplyScalar(3).add(headPos());
    const behind = headPos().clone().multiplyScalar(2).sub(front);
    expect(facesCamera(skin, g, front)).toBe(true);
    expect(facesCamera(skin, g, behind)).toBe(false);
  });
});
