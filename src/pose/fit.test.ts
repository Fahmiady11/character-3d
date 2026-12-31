/**
 * Pose re-fit tool (authoring aid, skipped unless POSE_FIT=1): coordinate descent over the arm Euler angles of
 * every pose preset (base + per-morph fit deltas), measured on the real skinned v2 character with the same probe
 * as poseMesh.test.ts. Writes the fitted values to $POSE_FIT_OUT (default /tmp/pose-fit.json).
 *
 *   POSE_FIT=1 npx vitest run src/pose/fit.test.ts
 *
 * Options (env): POSE_FIT_ONLY=sit,… · POSE_FIT_LOAD=<json> warm start · POSE_FIT_REPORT=1 measure only ·
 * POSE_FIT_RANDOM=<n> stochastic iterations · POSE_FIT_REG=<w> pull towards the reference · POSE_FIT_SHOULDERS=1 ·
 * bounds vs the reference: POSE_FIT_MAXBASE=<deg> (base), POSE_FIT_MAXBASE_DIST=<deg> (base forearm/hand),
 * POSE_FIT_MAXDELTA=<deg> (per-morph deltas) · POSE_FIT_INIT=<json> reference (default: the start values) ·
 * staged fits: POSE_FIT_PARAMS=base|<morph>,… and POSE_FIT_CASES=<variant name>,…
 * rev11 recipe (cb-pose): bounded full fit (MAXBASE=10 MAXDELTA=20 RANDOM=3000), then sit from a palms-down warm
 * start in stages (base on male → muscular → slender,toddler → chubby,female on their 4 variants → joint polish).
 */
import { describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { writeFileSync, appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as THREE from 'three';
import { loadGlbParts, MaterialFactory } from '../parts';
import { POSE_IDS, createDefaultConfig, type CharacterConfig, type PoseId } from '../config';
import { buildCharacter, type BuiltCharacter } from '../build/buildCharacter';
import { applyHands } from '../hands';
import { SkinProbe, SIDES, centroid, type RegionId } from '../test/skinProbe';
import { restHandHeight, sitHandRest } from './sitHand';
import { POSE_FIT_KEYS, POSE_PRESETS, applyPose, poseFitOf, type Euler3, type PoseFitKey } from './index';
import type { BodyBoneId } from '../rig/bones';
import { LIMITS } from './poseLimits';

const RUN = !!process.env.POSE_FIT;
const OUT = process.env.POSE_FIT_OUT ?? '/tmp/pose-fit.json';
const LOG = '/tmp/pose-fit.log';
const ONLY = process.env.POSE_FIT_ONLY?.split(',') as PoseId[] | undefined;
/** Start from a previous fit (JSON written by this tool). */
const LOAD = process.env.POSE_FIT_LOAD;
/** Only print the per-term measurements (no fitting). */
const REPORT_ONLY = !!process.env.POSE_FIT_REPORT;
/** Hard bounds on how far a fit may move a value from its start (degrees): base angles / per-morph deltas. */
const MAX_BASE = Number(process.env.POSE_FIT_MAXBASE ?? Infinity);
const MAX_DELTA = Number(process.env.POSE_FIT_MAXDELTA ?? Infinity);
/** Optional wider base bound for the forearm / hand bones (e.g. re-orienting the sit palms). */
const MAX_BASE_DIST = Number(process.env.POSE_FIT_MAXBASE_DIST ?? MAX_BASE);
/** Bounds/regularisation reference (JSON written by this tool; default: the values the fit starts from). */
const INIT = process.env.POSE_FIT_INIT;
/** Staged fitting: only these variants count (names as in VARIANTS) / only these parameter groups move ('base', morph keys). */
const ONLY_CASES = process.env.POSE_FIT_CASES?.split(',');
const ONLY_PARAMS = process.env.POSE_FIT_PARAMS?.split(',');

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
const ARM_BONES: BodyBoneId[] = ['LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand'];

interface Case { name: string; config: CharacterConfig; built: BuiltCharacter; probe: SkinProbe; fit: Partial<Record<PoseFitKey, number>>; handH: Record<'Left' | 'Right', number> }

function sample(c: Case, id: PoseId) {
  c.built.skeleton.pose();
  applyPose(c.built.skeleton, id, { dims: c.built.rig.dims, fit: poseFitOf(c.config.body) });
  applyHands(c.built.skeleton, c.config.hands);
  c.built.root.updateMatrixWorld(true);
  return c.probe.sample(1, ARM);
}

/** Violation in mm of `x ≤ lim` (target slightly inside by `margin`). */
let terms: string[] | null = null;
const over = (x: number, lim: number, margin = 0.001) => {
  terms?.push(`${(x * 1000).toFixed(1)}≤${(lim * 1000).toFixed(0)}`);
  return Math.max(0, (x - (lim - margin)) * 1000);
};
const under = (x: number, lim: number, margin = 0.001) => {
  terms?.push(`${(x * 1000).toFixed(1)}≥${(lim * 1000).toFixed(0)}`);
  return Math.max(0, ((lim + margin) - x) * 1000);
};

/** Same metrics as poseMesh.test.ts, as a squared-violation loss (mm²). */
export function poseLoss(c: Case, id: PoseId): number {
  const S = sample(c, id);
  const P = c.probe.profiles;
  let v = 0;
  const add = (mm: number) => { v += mm * mm; };
  for (const s of SIDES) {
    const hand = S[`hand${s}`];
    const fore = S[`fore${s}`];
    add(over(c.probe.trunkDepth(hand), LIMITS.trunk));
    add(over(c.probe.trunkDepth(fore), id === 'sit' ? LIMITS.sitForearmTrunk : LIMITS.trunk));
    add(over(P.head.maxDepth([...hand, ...fore]), LIMITS.head));
    add(over(Math.max(P.thighLeft.maxDepth(fore), P.thighRight.maxDepth(fore)), LIMITS.thigh));
    if (id !== 'sit') add(over(Math.max(P.thighLeft.maxDepth(hand), P.thighRight.maxDepth(hand)), LIMITS.thigh));
  }
  if (id === 'sit' && terms) {
    for (const s of SIDES) terms.push(`[${s} fore torso ${(P.torso.maxDepth(S[`fore${s}`]) * 1000).toFixed(1)} pelvis ${(P.pelvis.maxDepth(S[`fore${s}`]) * 1000).toFixed(1)}]`);
  }
  if (id === 'sit') {
    for (const s of SIDES) {
      const d = P[`thigh${s}`].maxDepth(S[`hand${s}`]);
      add(under(d, LIMITS.sitHandMin, 0.002));
      add(over(d, LIMITS.sitHandMax, 0.001));
      const { up, centre } = sitHandRest(c.built, P[`thigh${s}`], S[`hand${s}`], s);
      terms?.push(`up${up.toFixed(2)}`);
      add(Math.max(0, LIMITS.sitPalmUp + 0.03 - up) * 100);
      add(under(centre, -(c.handH[s] + LIMITS.sitHandLift), 0.002));
    }
  }
  if (id === 'arms_crossed') {
    const lh = centroid(S.handLeft), rh = centroid(S.handRight);
    const lf = centroid(S.foreLeft), rf = centroid(S.foreRight);
    add(over(lh.x, -0.02, 0.005));
    add(under(rh.x, 0.02, 0.005));
    add(under(lh.distanceTo(rh), 0.09, 0.005));
    add(under(lf.y - rf.y, 0.02, 0.003));
    add(under(Math.min(lf.z, rf.z), 0.08, 0.003));
    add(over(Math.max(P.foreRight.maxDepth(S.foreLeft), P.foreLeft.maxDepth(S.foreRight)), LIMITS.foreFore));
  }
  if (id === 'stand') {
    for (const s of SIDES) {
      const near = Math.max(c.probe.trunkDepth(S[`hand${s}`]), c.probe.trunkDepth(S[`fore${s}`]));
      add(under(near, LIMITS.standFar, 0.003));
      add(over(near, LIMITS.clear));
    }
  }
  if (id === 'hands_on_hips') {
    const hipsY = c.built.rig.bones.Hips.getWorldPosition(new THREE.Vector3()).y;
    for (const s of SIDES) {
      add(under(c.probe.trunkDepth(S[`hand${s}`]), LIMITS.restMin, 0.002));
      const y = centroid(S[`hand${s}`]).y;
      add(under(y, hipsY, 0.01));
      add(over(y, hipsY + 0.15, 0.01));
    }
  }
  if (id === 'wave') {
    const head = c.built.rig.bones.Head.getWorldPosition(new THREE.Vector3());
    const rh = centroid(S.handRight);
    add(under(rh.y, head.y + c.built.rig.dims.headHeight * 0.3, 0.01));
    add(over(P.head.maxDepth(S.handRight), LIMITS.waveHead, 0.002));
  }
  return v;
}

type PosePresetJson = { bones?: Partial<Record<BodyBoneId, Euler3>>; fit?: Partial<Record<PoseFitKey, Partial<Record<BodyBoneId, Euler3>>>> };
type Param = { bone: BodyBoneId; comp: 0 | 1 | 2; key: 'base' | PoseFitKey };

function get(id: PoseId, p: Param): number {
  const pr = POSE_PRESETS[id];
  const e = p.key === 'base' ? pr.bones[p.bone] : pr.fit?.[p.key]?.[p.bone];
  return e ? e[p.comp] : 0;
}
function set(id: PoseId, p: Param, v: number): void {
  const pr = POSE_PRESETS[id];
  let e: Euler3 | undefined;
  if (p.key === 'base') e = pr.bones[p.bone] ??= [0, 0, 0];
  else {
    pr.fit ??= {};
    const f = pr.fit[p.key] ??= {};
    e = f[p.bone] ??= [0, 0, 0];
  }
  e[p.comp] = Math.round(v);
}

describe.skipIf(!RUN)('pose re-fit (POSE_FIT=1)', () => {
  it('fits every pose', async () => {
    class FakeImageBitmap { constructor(public width = 1024, public height = 1024) {} close() {} }
    vi.stubGlobal('ImageBitmap', FakeImageBitmap);
    vi.stubGlobal('self', globalThis);
    vi.stubGlobal('createImageBitmap', async () => new FakeImageBitmap());
    await loadGlbParts(fetchFs);
    const cases: Case[] = VARIANTS.map(([name, mod]) => {
      const config = createDefaultConfig();
      mod(config);
      const built = buildCharacter(config, { materials: new MaterialFactory({ faceMaterial: new THREE.MeshBasicMaterial() }) });
      const meshes = built.meshes.filter((m) => ['body', 'shirt', 'pants'].includes(m.name));
      const probe = new SkinProbe(built, meshes);
      return { name, config, built, probe, fit: poseFitOf(config.body), handH: restHandHeight(built, probe, config.hands) };
    });
    writeFileSync(LOG, '');
    if (LOAD) {
      const j = JSON.parse(await readFile(LOAD, 'utf8')) as Record<PoseId, { bones: object; fit?: object }>;
      for (const id of POSE_IDS) if (j[id]) Object.assign(POSE_PRESETS[id], structuredClone(j[id]));
    }
    if (REPORT_ONLY) {
      for (const id of ONLY ?? POSE_IDS) for (const c of cases) {
        terms = [];
        const l = poseLoss(c, id);
        appendFileSync(LOG, `${id} ${c.name}: ${l.toFixed(2)} | ${terms.join(' ')}\n`);
      }
      terms = null;
      return;
    }
    for (const id of ONLY ?? POSE_IDS) {
      const init = new Map<string, number>();
      const params: Param[] = [];
      for (const key of ['base', ...POSE_FIT_KEYS] as const) {
        if (ONLY_PARAMS && !ONLY_PARAMS.includes(key)) continue;
        const extra = (process.env.POSE_FIT_EXTRA?.split(',') ?? []) as BodyBoneId[];
        for (const bone of [...ARM_BONES, ...(key === 'base' ? extra : [])]) {
          // shoulders only where the pose already uses them
          if (bone.endsWith('Shoulder') && !POSE_PRESETS[id].bones[bone] && !process.env.POSE_FIT_SHOULDERS) continue;
          for (const comp of [0, 1, 2] as const) params.push({ bone, comp, key });
        }
      }
      const ref = INIT ? (JSON.parse(await readFile(INIT, 'utf8')) as Record<PoseId, PosePresetJson>)[id] : undefined;
      for (const p of params) {
        const e = ref && (p.key === 'base' ? ref.bones?.[p.bone] : ref.fit?.[p.key]?.[p.bone]);
        init.set(`${p.key}.${p.bone}.${p.comp}`, ref ? (e ? e[p.comp] : 0) : get(id, p));
      }
      const fitCases = ONLY_CASES ? cases.filter((c) => ONLY_CASES.includes(c.name)) : cases;
      const affected = (p: Param) => (p.key === 'base' ? fitCases : fitCases.filter((c) => (c.fit[p.key as PoseFitKey] ?? 0) > 0));
      const inBounds = (p: Param, v: number) =>
        Math.abs(v - init.get(`${p.key}.${p.bone}.${p.comp}`)!) <= (p.key === 'base' ? (/ForeArm|Hand/.test(p.bone) ? MAX_BASE_DIST : MAX_BASE) : MAX_DELTA) && (p.key === 'base' || Math.abs(v) <= 30);
      const reg = (p: Param, v: number) => Number(process.env.POSE_FIT_REG ?? 0.02) * (v - init.get(`${p.key}.${p.bone}.${p.comp}`)!) ** 2;
      const lossOf = (cs: Case[]) => cs.reduce((s, c) => s + poseLoss(c, id), 0);
      let total = lossOf(fitCases);
      appendFileSync(LOG, `${id}: start ${total.toFixed(2)}\n`);
      for (const step of [6, 3, 2, 1]) {
        for (let sweep = 0; sweep < (step === 1 ? 12 : 6); sweep++) {
          let improved = false;
          for (const p of params) {
            const cs = affected(p);
            if (!cs.length) continue;
            const v0 = get(id, p);
            const base = lossOf(cs) + reg(p, v0);
            let best = base;
            let bestV = v0;
            for (const dv of [step, -step]) {
              const v = v0 + dv;
              if (!inBounds(p, v)) continue;
              set(id, p, v);
              const l = lossOf(cs) + reg(p, v);
              if (l < best - 1e-6) { best = l; bestV = v; }
            }
            set(id, p, bestV);
            if (bestV !== v0) improved = true;
          }
          total = lossOf(fitCases);
          appendFileSync(LOG, `${id}: step ${step} sweep ${sweep} loss ${total.toFixed(3)}\n`);
          if (!improved || total < 1e-9) break;
        }
        if (total < 1e-9) break;
      }
      // stochastic phase: random multi-parameter moves escape the profile's piecewise-flat plateaus
      const rnd = Number(process.env.POSE_FIT_RANDOM ?? 0);
      let seed = 12345;
      const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
      for (let it = 0; it < rnd && total > 1e-9; it++) {
        const k = 1 + Math.floor(rand() * 3);
        const picks = Array.from({ length: k }, () => params[Math.floor(rand() * params.length)]!);
        const old = picks.map((p) => get(id, p));
        const regSum = () => picks.reduce((s2, p) => s2 + reg(p, get(id, p)), 0);
        const before = total + regSum();
        picks.forEach((p, i) => {
          const v = old[i]! + Math.round((rand() * 2 - 1) * 8);
          if (inBounds(p, v)) set(id, p, v);
        });
        const after = lossOf(fitCases) + regSum();
        if (after < before - 1e-6) total = lossOf(fitCases);
        else picks.forEach((p, i) => set(id, p, old[i]!));
        if (it % 200 === 0) appendFileSync(LOG, `${id}: random ${it} loss ${total.toFixed(3)}\n`);
      }
      // prune zero fit entries
      for (const f of Object.values(POSE_PRESETS[id].fit ?? {})) {
        for (const [b, e] of Object.entries(f ?? {})) if (e && e.every((x) => x === 0)) delete (f as Record<string, unknown>)[b];
      }
      appendFileSync(LOG, `${id}: final ${total.toFixed(3)} ${cases.map((c) => `${c.name}=${poseLoss(c, id).toFixed(2)}`).join(' ')}\n`);
    }
    writeFileSync(OUT, JSON.stringify(Object.fromEntries(POSE_IDS.map((id) => [id, { bones: POSE_PRESETS[id].bones, fit: POSE_PRESETS[id].fit }])), null, 1));
    expect(true).toBe(true);
  }, 3_600_000);
});
