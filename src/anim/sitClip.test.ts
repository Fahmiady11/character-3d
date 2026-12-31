/**
 * The Animate `sit` CLIP (not only the static pose preset) keeps the hands resting palm-down on the thighs, on the
 * real skinned v2 character for every body variant, at several times through the breathing loop. Same probe and
 * limits as src/pose/poseMesh.test.ts (regression: the clip had its own older arm keys, hands floating in mid-air).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import * as THREE from 'three';
import { loadGlbParts, MaterialFactory } from '../parts';
import { createDefaultConfig, type CharacterConfig } from '../config';
import { buildCharacter, type BuiltCharacter } from '../build/buildCharacter';
import { applyHands } from '../hands';
import { SkinProbe, SIDES, type RegionId } from '../test/skinProbe';
import { LIMITS } from '../pose/poseLimits';
import { restHandHeight, sitHandRest } from '../pose/sitHand';

const PARTS_DIR = resolve(__dirname, '../../public/parts/v2');
const fetchFs = async (p: string) => {
  const b = await readFile(join(PARTS_DIR, p));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

const VARIANTS: [string, (c: CharacterConfig) => void][] = [
  ['male', () => {}],
  ['female', (c) => { c.body.frame = { preset: 'female', weights: {} }; }],
  ['slender', (c) => { c.body.type = { preset: 'slender', weights: {} }; }],
  ['muscular', (c) => { c.body.type = { preset: 'muscular', weights: {} }; }],
  ['chubby', (c) => { c.body.type = { preset: 'chubby', weights: {} }; }],
  ['toddler', (c) => { c.body.type = { preset: 'toddler', weights: {} }; }],
  ['chubby+female', (c) => { c.body.type = { preset: 'chubby', weights: {} }; c.body.frame = { preset: 'female', weights: {} }; }],
  ['custom 0.5 chubby/0.5 female', (c) => {
    c.body.type = { preset: 'custom', weights: { chubby: 0.5 } };
    c.body.frame = { preset: 'custom', weights: { female: 0.5 } };
  }],
];
const ARM: RegionId[] = ['upperLeft', 'foreLeft', 'handLeft', 'upperRight', 'foreRight', 'handRight'];

interface Case { name: string; config: CharacterConfig; built: BuiltCharacter; probe: SkinProbe; handH: Record<'Left' | 'Right', number> }
let cases: Case[] = [];

describe('Animate sit clip: hands rest palm-down on the thighs (every body, through the loop)', () => {
  beforeAll(async () => {
    class FakeImageBitmap { constructor(public width = 1024, public height = 1024) {} close() {} }
    vi.stubGlobal('ImageBitmap', FakeImageBitmap);
    vi.stubGlobal('self', globalThis);
    vi.stubGlobal('createImageBitmap', async () => new FakeImageBitmap());
    await loadGlbParts(fetchFs);
    cases = VARIANTS.map(([name, mod]) => {
      const config = createDefaultConfig();
      mod(config);
      const built = buildCharacter(config, { materials: new MaterialFactory({ faceMaterial: new THREE.MeshBasicMaterial() }) });
      const probe = new SkinProbe(built, built.meshes.filter((m) => ['body', 'shirt', 'pants'].includes(m.name)));
      return { name, config, built, probe, handH: restHandHeight(built, probe, config.hands) };
    });
  }, 60_000);

  afterAll(() => vi.unstubAllGlobals());

  it('samples the clip and checks the sit contact limits', () => {
    for (const c of cases) {
      const clip = c.built.clips.find((k) => k.name === 'sit');
      expect(clip, `${c.name}: sit clip`).toBeDefined();
      for (const time of [0, 0.5, 1, 1.5]) {
        c.built.skeleton.pose();
        const mixer = new THREE.AnimationMixer(c.built.root);
        mixer.clipAction(clip!).play();
        mixer.setTime(time);
        applyHands(c.built.skeleton, c.config.hands);
        c.built.root.updateMatrixWorld(true);
        const S = c.probe.sample(1, ARM);
        const P = c.probe.profiles;
        for (const s of SIDES) {
          const tag = `${c.name} t=${time} ${s}`;
          const hand = S[`hand${s}`];
          const fore = S[`fore${s}`];
          expect.soft(c.probe.trunkDepth(hand), `${tag}: hand in trunk`).toBeLessThanOrEqual(LIMITS.trunk);
          expect.soft(c.probe.trunkDepth(fore), `${tag}: forearm in trunk`).toBeLessThanOrEqual(LIMITS.sitForearmTrunk);
          expect.soft(P.head.maxDepth([...hand, ...fore]), `${tag}: arm too close to the head`).toBeLessThanOrEqual(LIMITS.head);
          expect.soft(Math.max(P.thighLeft.maxDepth(fore), P.thighRight.maxDepth(fore)), `${tag}: forearm in thigh`).toBeLessThanOrEqual(LIMITS.thigh);
          const d = P[`thigh${s}`].maxDepth(hand);
          expect.soft(d, `${tag}: hand hovers over the thigh`).toBeGreaterThan(LIMITS.sitHandMin);
          expect.soft(d, `${tag}: hand sunk into the thigh`).toBeLessThanOrEqual(LIMITS.sitHandMax);
          const { up, centre } = sitHandRest(c.built, P[`thigh${s}`], hand, s);
          expect.soft(up, `${tag}: palm not facing down`).toBeGreaterThanOrEqual(LIMITS.sitPalmUp);
          expect.soft(centre, `${tag}: hand floats above the thigh`).toBeGreaterThan(-(c.handH[s] + LIMITS.sitHandLift));
        }
        mixer.stopAllAction();
        mixer.uncacheRoot(c.built.root);
      }
    }
  });
});
