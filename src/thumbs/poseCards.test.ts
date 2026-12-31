/**
 * Pose / animation cards on the real rev10 body (no WebGL: the card POSING is checked, rendering is not):
 * pose cards show the fitted pose values (src/pose), Sit / Dance cards show their snapshot frame, and every
 * card has the feet planted on the floor like the viewport and export.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import * as THREE from 'three';
import { loadGlbParts, MaterialFactory } from '../parts';
import { POSE_IDS, createDefaultConfig, type CharacterConfig } from '../config';
import { buildCharacter, type BuiltCharacter } from '../build/buildCharacter';
import { poseBones, poseFitOf, poseQuaternion } from '../pose';
import { BONE_INDEX, boneName } from '../rig/bones';
import { isFace3D } from '../face';
import { poseForThumbnail } from './renderer';
import { snapshotFraction } from './anim';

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

const build = (c: CharacterConfig) => buildCharacter(c, { materials: new MaterialFactory(), onMissingPreset: () => {} });

function soleMin(built: BuiltCharacter): number {
  const feet = new Set([BONE_INDEX.LeftFoot, BONE_INDEX.LeftToeBase, BONE_INDEX.RightFoot, BONE_INDEX.RightToeBase]);
  const v = new THREE.Vector3();
  let min = Infinity;
  for (const m of built.meshes) {
    const g = m.geometry;
    const si = g.getAttribute('skinIndex');
    const sw = g.getAttribute('skinWeight');
    for (const i of new Set<number>(g.index ? Array.from(g.index.array) : [])) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (feet.has(Math.round(si.getComponent(i, k)))) w += sw.getComponent(i, k);
      if (w >= 0.5) min = Math.min(min, m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).y);
    }
  }
  return min;
}

describe('pose & animation cards (rev10)', () => {
  it('pose cards use the fitted pose values (arms) and plant the feet, on the 3D-face body', () => {
    for (const type of ['neutral', 'chubby'] as const) {
      const c = createDefaultConfig();
      c.body.type = { preset: type, weights: {} };
      for (const pose of POSE_IDS) {
        const built = build(c);
        expect(isFace3D(built.meshes)).toBe(true);
        poseForThumbnail(built, { config: c, pose });
        for (const bone of poseBones(pose).filter((b) => /Arm|Hand|Shoulder|Spine|Head/.test(b))) {
          const want = poseQuaternion(pose, bone, new THREE.Quaternion(), poseFitOf(c.body));
          const got = built.skeleton.getBoneByName(boneName(bone))!.quaternion;
          expect(got.angleTo(want), `${type} ${pose} ${bone}`).toBeLessThan(1e-6);
        }
        expect(Math.abs(soleMin(built)), `${type} ${pose}: sole on the floor`).toBeLessThan(0.002);
      }
    }
  });

  it('Sit / Dance cards show their snapshot frame with the feet planted', () => {
    const c = createDefaultConfig();
    for (const clip of ['sit', 'dance'] as const) {
      const built = build(c);
      const restHips = built.rig.bones.Hips.position.y;
      poseForThumbnail(built, { config: c, clip, clipFraction: snapshotFraction(clip) });
      expect(Math.abs(soleMin(built)), `${clip}: sole on the floor`).toBeLessThan(0.002);
      if (clip === 'sit') expect(built.rig.bones.Hips.position.y).toBeLessThan(restHips - built.rig.dims.upperLeg * 0.6);
      // the clip really drove the skeleton (not left at rest)
      const maxAngle = Math.max(...built.skeleton.bones.map((b) => b.quaternion.angleTo(new THREE.Quaternion())));
      expect(maxAngle, `${clip}: skeleton posed`).toBeGreaterThan(0.3);
    }
  });
});
