import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as THREE from 'three';
import { loadGlbParts, MaterialFactory } from '../parts';
import { POSE_IDS, createDefaultConfig, type CharacterConfig, type PoseId } from '../config';
import { buildCharacter, type BuiltCharacter } from '../build/buildCharacter';
import { applyHands } from '../hands';
import { SkinProbe, SIDES, centroid, type RegionId } from '../test/skinProbe';
import { POSE_FIT_KEYS, POSE_PRESETS, applyPose, poseFitOf } from './index';
import { LIMITS } from './poseLimits';
import { restHandHeight, sitHandRest } from './sitHand';

/**
 * Pose presets measured on the REAL skinned v2 character (body + tee + trousers from public/parts/v2,
 * three's own linear-blend skinning with the body morphs): no Blender, no renderer.
 * Units: metres. A "depth" > 0 means penetration, < 0 an air gap (see src/test/skinProbe.ts).
 */

const PARTS_DIR = resolve(__dirname, '../../public/parts/v2');
const fetchFs = async (p: string) => {
  const b = await readFile(join(PARTS_DIR, p));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

/** Every body type, both frames, and a mixed custom blend (fit deltas scale with the morph weights). */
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

/**
 * Clearances (src/pose/poseLimits.ts, rev10 re-fit): limbs rest ON the clothed shell, never in it (trunk / thighs
 * ≤ 0), keep ≥ 3 mm from the bare head, and the free-hanging stand arms keep ≥ 3 mm from the body.
 */
const TOUCH = LIMITS.trunk;
const SIT_FOREARM_TRUNK = LIMITS.sitForearmTrunk;

const ARM: RegionId[] = ['upperLeft', 'foreLeft', 'handLeft', 'upperRight', 'foreRight', 'handRight'];
const REPORT = process.env.POSE_REPORT; // write measurements to this file (authoring aid)

interface Case { name: string; config: CharacterConfig; built: BuiltCharacter; probe: SkinProbe; handH: Record<'Left' | 'Right', number> }
let cases: Case[] = [];

function pose(c: Case, id: PoseId) {
  c.built.skeleton.pose();
  applyPose(c.built.skeleton, id, { dims: c.built.rig.dims, fit: poseFitOf(c.config.body) });
  applyHands(c.built.skeleton, c.config.hands);
  c.built.root.updateMatrixWorld(true);
  return c.probe.sample(1, ARM);
}

const cm = (m: number) => `${(m * 100).toFixed(1)}cm`;

describe('pose presets on the skinned v2 character (no limb through the body)', () => {
  beforeAll(async () => {
    class FakeImageBitmap { constructor(public width = 1024, public height = 1024) {} close() {} }
    vi.stubGlobal('ImageBitmap', FakeImageBitmap);
    vi.stubGlobal('self', globalThis);
    vi.stubGlobal('createImageBitmap', async () => new FakeImageBitmap());
    const errors: unknown[] = [];
    await loadGlbParts(fetchFs, (e) => errors.push(e));
    expect(errors).toEqual([]);
    cases = VARIANTS.map(([name, mod]) => {
      const config = createDefaultConfig();
      mod(config);
      const built = buildCharacter(config, { materials: new MaterialFactory({ faceMaterial: new THREE.MeshBasicMaterial() }) });
      const meshes = built.meshes.filter((m) => ['body', 'shirt', 'pants'].includes(m.name));
      expect(meshes.length, `${name}: v2 body + standard tee + trousers`).toBe(3);
      const probe = new SkinProbe(built, meshes);
      return { name, config, built, probe, handH: restHandHeight(built, probe, config.hands) };
    });
  }, 60_000);

  afterAll(() => vi.unstubAllGlobals());

  it('fit deltas only use known morph keys and stay small corrections', () => {
    for (const id of POSE_IDS) {
      for (const [k, bones] of Object.entries(POSE_PRESETS[id].fit ?? {})) {
        expect(POSE_FIT_KEYS as readonly string[], `${id}.fit.${k}`).toContain(k);
        for (const e of Object.values(bones ?? {})) for (const x of e) expect(Math.abs(x), `${id}.fit.${k}`).toBeLessThanOrEqual(30);
      }
    }
  });

  it('hands and forearms stay out of the trunk, head and thighs (every pose × body)', () => {
    for (const c of cases) for (const id of POSE_IDS) {
      const S = pose(c, id);
      const P = c.probe.profiles;
      for (const s of SIDES) {
        const hand = S[`hand${s}`];
        const fore = S[`fore${s}`];
        const tag = `${c.name} ${id} ${s}`;
        const trunkH = c.probe.trunkDepth(hand);
        const trunkF = c.probe.trunkDepth(fore);
        const head = P.head.maxDepth([...hand, ...fore]);
        const thighF = Math.max(P.thighLeft.maxDepth(fore), P.thighRight.maxDepth(fore));
        const thighH = Math.max(P.thighLeft.maxDepth(hand), P.thighRight.maxDepth(hand));
        if (REPORT) appendFileSync(REPORT, `${tag}: trunk h${cm(trunkH)} f${cm(trunkF)} head ${cm(head)} thigh h${cm(thighH)} f${cm(thighF)}\n`);
        expect.soft(trunkH, `${tag}: hand in trunk`).toBeLessThanOrEqual(TOUCH);
        expect.soft(trunkF, `${tag}: forearm in trunk`).toBeLessThanOrEqual(id === 'sit' ? SIT_FOREARM_TRUNK : TOUCH);
        expect.soft(head, `${tag}: arm too close to the head`).toBeLessThanOrEqual(LIMITS.head);
        expect.soft(thighF, `${tag}: forearm in thigh`).toBeLessThanOrEqual(LIMITS.thigh);
        if (id !== 'sit') expect.soft(thighH, `${tag}: hand in thigh`).toBeLessThanOrEqual(LIMITS.thigh);
      }
    }
  });

  it('sit: both hands REST on the thighs (palm down, contact, not hovering) for every body type', () => {
    for (const c of cases) {
      const S = pose(c, 'sit');
      for (const s of SIDES) {
        const d = c.probe.profiles[`thigh${s}`].maxDepth(S[`hand${s}`]);
        if (REPORT) appendFileSync(REPORT, `${c.name} sit ${s}: hand-thigh ${cm(d)}\n`);
        expect.soft(d, `${c.name} ${s}: hand hovers over the thigh`).toBeGreaterThan(LIMITS.sitHandMin);
        expect.soft(d, `${c.name} ${s}: hand sunk into the thigh`).toBeLessThanOrEqual(LIMITS.sitHandMax);
        // the hand LIES on the thigh: palm down and flat, not a fingertip grazing it while the palm floats (rev11 review)
        const { up, centre } = sitHandRest(c.built, c.probe.profiles[`thigh${s}`], S[`hand${s}`], s);
        if (REPORT) appendFileSync(REPORT, `${c.name} sit ${s}: palm up ${up.toFixed(2)} centroid ${cm(centre)}\n`);
        expect.soft(up, `${c.name} ${s}: palm not facing down onto the thigh`).toBeGreaterThanOrEqual(LIMITS.sitPalmUp);
        expect.soft(centre, `${c.name} ${s}: hand floats above the thigh`).toBeGreaterThan(-(c.handH[s] + LIMITS.sitHandLift));
      }
    }
  });

  it('arms_crossed reads as crossed arms, not clasped hands', () => {
    for (const c of cases) {
      const S = pose(c, 'arms_crossed');
      const P = c.probe.profiles;
      const lh = centroid(S.handLeft), rh = centroid(S.handRight);
      const lf = centroid(S.foreLeft), rf = centroid(S.foreRight);
      if (REPORT) appendFileSync(REPORT, `${c.name} arms_crossed: lh.x ${cm(lh.x)} rh.x ${cm(rh.x)} hands ${cm(lh.distanceTo(rh))} lf.y-rf.y ${cm(lf.y - rf.y)} ff ${cm(Math.max(P.foreRight.maxDepth(S.foreLeft), P.foreLeft.maxDepth(S.foreRight)))}\n`);
      // each hand crosses the midline to the OPPOSITE side (a clasp meets in the middle)
      expect.soft(lh.x, `${c.name}: left hand past the midline`).toBeLessThan(-0.02);
      expect.soft(rh.x, `${c.name}: right hand past the midline`).toBeGreaterThan(0.02);
      expect.soft(lh.distanceTo(rh), `${c.name}: hands apart`).toBeGreaterThan(0.09);
      // forearms stacked across the chest: left on top, both in front of the trunk, not through each other
      expect.soft(lf.y - rf.y, `${c.name}: left forearm above right`).toBeGreaterThan(0.02);
      expect.soft(Math.min(lf.z, rf.z), `${c.name}: forearms in front of the chest`).toBeGreaterThan(0.08);
      expect.soft(Math.max(P.foreRight.maxDepth(S.foreLeft), P.foreLeft.maxDepth(S.foreRight)), `${c.name}: forearm through forearm`).toBeLessThan(LIMITS.foreFore);
    }
  });

  it('stand keeps the arms close to the body; hands_on_hips puts the hands on the waist; wave clears the head', () => {
    for (const c of cases) {
      let S = pose(c, 'stand');
      for (const s of SIDES) {
        const near = Math.max(c.probe.trunkDepth(S[`hand${s}`]), c.probe.trunkDepth(S[`fore${s}`]));
        expect.soft(near, `${c.name} stand ${s}: arm hangs away from the body`).toBeGreaterThan(LIMITS.standFar);
        expect.soft(near, `${c.name} stand ${s}: arm touches the body (keep ≥ 3 mm)`).toBeLessThanOrEqual(LIMITS.clear);
      }
      S = pose(c, 'hands_on_hips');
      const hipsY = c.built.rig.bones.Hips.getWorldPosition(new THREE.Vector3()).y;
      for (const s of SIDES) {
        const d = c.probe.trunkDepth(S[`hand${s}`]);
        expect.soft(d, `${c.name} hands_on_hips ${s}: hand off the waist`).toBeGreaterThan(LIMITS.restMin);
        const y = centroid(S[`hand${s}`]).y;
        expect.soft(y, `${c.name} hands_on_hips ${s}: hand at waist height`).toBeGreaterThan(hipsY);
        expect.soft(y, `${c.name} hands_on_hips ${s}: hand at waist height`).toBeLessThan(hipsY + 0.15);
      }
      S = pose(c, 'wave');
      const head = c.built.rig.bones.Head.getWorldPosition(new THREE.Vector3());
      const rh = centroid(S.handRight);
      expect.soft(rh.y, `${c.name} wave: hand raised to head height`).toBeGreaterThan(head.y + c.built.rig.dims.headHeight * 0.3);
      expect.soft(c.probe.profiles.head.maxDepth(S.handRight), `${c.name} wave: hand clear of the head`).toBeLessThan(LIMITS.waveHead);
    }
  });
});
