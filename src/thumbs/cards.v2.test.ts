import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import * as THREE from 'three';
import { loadGlbParts, MaterialFactory } from '../parts';
import { POSE_IDS, createDefaultConfig, type CharacterConfig } from '../config';
import { ANIM_PRESETS } from '../anim';
import { buildCharacter } from '../build/buildCharacter';
import { applyHands } from '../hands';
import { applyPose, poseFitOf } from '../pose';
import { fitCamera, frameBox } from './framing';
import { snapshotFraction } from './anim';
import { createEditorStore } from '../store/editorStore';

/**
 * Animation + pose cards (1za.14 "Sit/Dance thumbnails blank"): replay renderThumbnail's camera setup on the
 * real skinned v2 character (no WebGL in node) and check that every card shows the WHOLE character, well
 * sized, for every clip snapshot and every pose — on the default and on a chubby female body.
 */

const PARTS_DIR = resolve(__dirname, '../../public/parts/v2');
const fetchFs = async (p: string) => {
  const b = await readFile(join(PARTS_DIR, p));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const FOV = 30; // renderer.ts

/** Projected NDC extent of every (sub-sampled) skinned vertex + whether all lie within near/far. */
function projectCharacter(built: ReturnType<typeof buildCharacter>, cam: THREE.PerspectiveCamera) {
  const box = new THREE.Box2(new THREE.Vector2(Infinity, Infinity), new THREE.Vector2(-Infinity, -Infinity));
  let depthOk = true;
  const v = new THREE.Vector3();
  for (const m of built.meshes) {
    const n = m.geometry.getAttribute('position').count;
    for (let i = 0; i < n; i += 7) {
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld);
      const viewZ = -v.clone().applyMatrix4(cam.matrixWorldInverse).z;
      if (viewZ < cam.near || viewZ > cam.far) depthOk = false;
      v.project(cam);
      box.expandByPoint(new THREE.Vector2(v.x, v.y));
    }
  }
  return { box, depthOk };
}

function cameraFor(built: ReturnType<typeof buildCharacter>) {
  built.root.updateMatrixWorld(true);
  const frame = fitCamera(frameBox(built, 'body'), 'body', FOV, 1.08);
  const cam = new THREE.PerspectiveCamera(FOV, 1, frame.near, frame.far);
  cam.position.copy(frame.position);
  cam.lookAt(frame.target);
  cam.updateMatrixWorld(true);
  return cam;
}

function expectFramed(built: ReturnType<typeof buildCharacter>, tag: string) {
  const { box, depthOk } = projectCharacter(built, cameraFor(built));
  expect(depthOk, `${tag}: clipped by near/far`).toBe(true);
  expect(box.min.x, tag).toBeGreaterThan(-1);
  expect(box.max.x, tag).toBeLessThan(1);
  expect(box.min.y, tag).toBeGreaterThan(-1);
  expect(box.max.y, tag).toBeLessThan(1);
  // fills the card (a blank / tiny card would fail here)
  expect(Math.max(box.max.x - box.min.x, box.max.y - box.min.y), `${tag}: too small`).toBeGreaterThan(1.4);
}

const variants: [string, (c: CharacterConfig) => void][] = [
  ['default', () => {}],
  ['chubby female', (c) => { c.body.type = { preset: 'chubby', weights: {} }; c.body.frame = { preset: 'female', weights: {} }; }],
];

describe('animation + pose cards frame the whole v2 character', () => {
  beforeAll(async () => {
    class FakeImageBitmap { constructor(public width = 1024, public height = 1024) {} close() {} }
    vi.stubGlobal('ImageBitmap', FakeImageBitmap);
    vi.stubGlobal('self', globalThis);
    vi.stubGlobal('createImageBitmap', async () => new FakeImageBitmap());
    await loadGlbParts(fetchFs);
  }, 60_000);
  afterAll(() => vi.unstubAllGlobals());

  it('every animation snapshot (incl. sit and dance)', () => {
    for (const [name, mod] of variants) {
      for (const a of ANIM_PRESETS) {
        const config = createDefaultConfig();
        mod(config);
        const built = buildCharacter(config, { materials: new MaterialFactory({ faceMaterial: new THREE.MeshBasicMaterial() }) });
        const clip = built.clips.find((c) => c.name === a.id)!;
        expect(clip, a.id).toBeDefined();
        const mixer = new THREE.AnimationMixer(built.root);
        mixer.clipAction(clip).play();
        mixer.setTime(clip.duration * snapshotFraction(a.id));
        expectFramed(built, `${name} anim ${a.id}`);
        mixer.stopAllAction();
        built.skeleton.dispose();
      }
    }
  });

  it('every pose card', () => {
    for (const [name, mod] of variants) {
      const config = createDefaultConfig();
      mod(config);
      const built = buildCharacter(config, { materials: new MaterialFactory({ faceMaterial: new THREE.MeshBasicMaterial() }) });
      for (const id of POSE_IDS) {
        built.skeleton.pose();
        applyPose(built.skeleton, id, { dims: built.rig.dims, fit: poseFitOf(config.body) });
        applyHands(built.skeleton, config.hands);
        expectFramed(built, `${name} pose ${id}`);
      }
      built.skeleton.dispose();
    }
  });

  it('the editor previews in Standard mode by default (clay look)', () => {
    const store = createEditorStore({ storage: null, unloadTarget: null });
    expect(store.getState().previewMode).toBe('standard');
  });
});
