/**
 * Foot planting (Q68a) on the real skinned v2 character: in the stand pose and every exported (baked) clip the
 * soles stay on the floor — lowest skinned foot vertex within 2 mm of y = 0 on grounded frames, never more than
 * 2 mm below it on airborne frames — for every body frame × body type × leg length.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import * as THREE from 'three';
import { loadGlbParts, MaterialFactory } from '../parts';
import { BODY_FRAMES, BODY_TYPES, createDefaultConfig, type CharacterConfig } from '../config';
import { buildCharacter, type BuiltCharacter } from '../build/buildCharacter';
import { exportClips } from '../export/clips';
import { BONE_INDEX } from '../rig/bones';
import { flatQuaternion, groundInfo, isAirborne, sampleClip } from './ground';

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

/** Skinned foot vertices (mostly Foot/ToeBase weighted, referenced by the index) of every mesh. */
function footProbe(built: BuiltCharacter) {
  const feet = new Set([BONE_INDEX.LeftFoot, BONE_INDEX.LeftToeBase, BONE_INDEX.RightFoot, BONE_INDEX.RightToeBase]);
  const sel: { m: THREE.SkinnedMesh; i: number }[] = [];
  for (const m of built.meshes) {
    const g = m.geometry;
    const si = g.getAttribute('skinIndex');
    const sw = g.getAttribute('skinWeight');
    const used = new Set<number>(g.index ? Array.from(g.index.array) : []);
    for (const i of used) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (feet.has(Math.round(si.getComponent(i, k)))) w += sw.getComponent(i, k);
      if (w >= 0.5) sel.push({ m, i });
    }
  }
  const v = new THREE.Vector3();
  return () => {
    built.root.updateMatrixWorld(true);
    let min = Infinity;
    for (const { m, i } of sel) min = Math.min(min, m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).y);
    return min;
  };
}

const COMBOS: { frame: (typeof BODY_FRAMES)[number]; type: (typeof BODY_TYPES)[number]; leg: number }[] = [];
for (const frame of BODY_FRAMES) for (const type of BODY_TYPES) for (const leg of [0.85, 1, 1.2]) COMBOS.push({ frame, type, leg });

describe('foot planting (Q68a)', () => {
  it('stand pose: both soles on the floor (±2 mm) and both feet flat, for every frame × type × leg length', () => {
    for (const { frame, type, leg } of COMBOS) {
      const c = createDefaultConfig();
      c.body.frame = { preset: frame, weights: {} };
      c.body.type = { preset: type, weights: {} };
      c.proportions.legLength = leg;
      c.pose.preset = 'stand';
      const built = build(c);
      const clips = exportClips(built.clips, c, new Set(), { ground: groundInfo(built.meshes, built.rig) });
      const pose = clips.find((k) => k.name === 'pose_stand')!;
      sampleClip(pose, 0, (n) => built.skeleton.getBoneByName(n));
      const min = footProbe(built)();
      const label = `${frame}/${type}/leg ${leg}`;
      expect(Math.abs(min), `${label}: sole min y ${min}`).toBeLessThan(0.002);
      for (const b of [BONE_INDEX.LeftFoot, BONE_INDEX.RightFoot]) {
        const q = built.skeleton.bones[b]!.getWorldQuaternion(new THREE.Quaternion());
        expect(q.angleTo(flatQuaternion(q)), `${label}: foot flat`).toBeLessThan(1e-3);
      }
    }
  }, 60_000);

  it('every baked clip keeps the soles on the floor (grounded ±2 mm, airborne ≥ −2 mm) for every combo', () => {
    let frames = 0;
    for (const { frame, type, leg } of COMBOS) {
      const c = createDefaultConfig();
      c.body.frame = { preset: frame, weights: {} };
      c.body.type = { preset: type, weights: {} };
      c.proportions.legLength = leg;
      const built = build(c);
      const probe = footProbe(built);
      const ground = groundInfo(built.meshes, built.rig);
      const clips = exportClips(built.clips, c, undefined, { ground }).filter((k) => !k.name.startsWith('hand_'));
      for (const clip of clips) {
        const n = clip.duration > 0 ? Math.round(clip.duration * 30) : 1;
        for (let s = 0; s < n; s++) {
          const t = (clip.duration * s) / n;
          built.skeleton.pose();
          sampleClip(clip, t, (nm) => built.skeleton.getBoneByName(nm));
          const min = probe();
          const label = `${frame}/${type}/leg ${leg} ${clip.name}@${t.toFixed(2)}`;
          if (isAirborne(clip.name, t)) expect(min, `${label}: sinks ${min}`).toBeGreaterThan(-0.002);
          else expect(Math.abs(min), `${label}: sole min y ${min}`).toBeLessThan(0.002);
          frames++;
        }
      }
    }
    expect(frames).toBeGreaterThan(COMBOS.length * 60);
  }, 120_000);

  it('baking keeps every other track and rewrites only Hips.position + leg/foot rotations', () => {
    const c = createDefaultConfig();
    const built = build(c);
    const walk = built.clips.find((k) => k.name === 'walk')!;
    const baked = exportClips([walk], c, undefined, { ground: groundInfo(built.meshes, built.rig) })[0]!;
    expect(baked.name).toBe('walk');
    expect(baked.duration).toBe(walk.duration);
    for (const t of walk.tracks) {
      if (/(UpLeg|Leg|Foot)\.quaternion$|Hips\.position$/.test(t.name)) continue;
      expect(baked.tracks.find((b) => b.name === t.name), t.name).toBe(t);
    }
    expect(baked.tracks.some((t) => t.name.endsWith('LeftFoot.quaternion'))).toBe(true);
  });
});
