/**
 * Hair bones + secondary motion (SPEC Q74) against a SYNTHETIC hair GLB (no shipped hair has bones yet): a scalp cap
 * weighted to Head, two 3-bone twin-tails and a 2-bone bang chain, graded weights, a head-shape morph and a lod1 copy,
 * exported with GLTFExporter and loaded through the real GLB part path.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import '../parts';
import { parseGlb, setGlbPartScene } from '../parts/glb/loader';
import { createDefaultConfig, type CharacterConfig } from '../config';
import { buildCharacter } from '../build/buildCharacter';
import { buildSkeleton } from '../rig/skeleton';
import { BONE_NAMES, boneName } from '../rig/bones';
import {
  HAIR_BONE_NAMES, HAIR_BONE_PARENT, HAIR_CHAINS, HAIR_INDEX_BASE, hairSpecOf, type HairBoneName,
} from '../rig/hairBones';
import { HAIR_SPRING_DEFAULTS, HairSpring, bakeHairClip } from './spring';
import { exportClips } from '../export/clips';
import { exportGlb } from '../export/exportGlb';
import { groundInfo } from '../ik/ground';
import { ANIM_PRESETS } from '.';

const HAIR_ID = 'synthetic-twintails';

/** Authored hair joint offsets from the Head joint (default rig): tails behind the ears hanging down, bang in front. */
const JOINTS: Partial<Record<HairBoneName, [number, number, number]>> = {
  Hair_TailL_01: [0.13, 0.12, -0.08], Hair_TailL_02: [0.15, 0.06, -0.09], Hair_TailL_03: [0.16, 0.0, -0.09],
  Hair_TailR_01: [-0.13, 0.12, -0.08], Hair_TailR_02: [-0.15, 0.06, -0.09], Hair_TailR_03: [-0.16, 0.0, -0.09],
  Hair_Bang_01: [0, 0.27, 0.14], Hair_Bang_02: [0, 0.22, 0.165],
};
/** Joints present in this twin-tail fixture (no ponytail chain). */
const FIXTURE_BONES = HAIR_BONE_NAMES.filter((n) => JOINTS[n]);
const J = (n: HairBoneName) => JOINTS[n]!;

/** Vertex box at `at` (head-relative) with weights { boneIndex: w }. */
function box(at: [number, number, number], size: number, w: Record<number, number>) {
  const g = new THREE.BoxGeometry(size, size, size).toNonIndexed();
  g.translate(...at);
  const n = g.getAttribute('position').count;
  const entries = Object.entries(w).map(([k, v]) => [Number(k), v] as const);
  const si: number[] = [];
  const sw: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 4; k++) { si.push(entries[k]?.[0] ?? 0); sw.push(entries[k]?.[1] ?? 0); }
  }
  return { pos: Array.from(g.getAttribute('position').array as Float32Array), si, sw };
}

function hairMesh(skeleton: THREE.Skeleton, head: THREE.Vector3, lod: boolean): THREE.SkinnedMesh {
  const idx = (n: string) => skeleton.bones.findIndex((b) => b.name === n);
  const H = idx(boneName('Head'));
  const parts = [box([0, 0.2, -0.02], 0.2, { [H]: 1 })]; // scalp cap: 100 % Head
  for (const side of ['L', 'R'] as const) {
    const j = HAIR_CHAINS[`Tail${side}`].map((n) => J(n));
    const b = HAIR_CHAINS[`Tail${side}`].map((n) => idx(n));
    // bead tie at the root: 100 % Head; then weights grade from Head towards the tip
    parts.push(box(j[0]!, 0.03, { [H]: 1 }));
    parts.push(box([j[0]![0], j[0]![1] - 0.03, j[0]![2]], 0.04, { [H]: 0.5, [b[0]!]: 0.5 }));
    parts.push(box([j[1]![0], j[1]![1] - 0.02, j[1]![2]], 0.045, { [b[0]!]: 0.3, [b[1]!]: 0.7 }));
    parts.push(box([j[2]![0], j[2]![1] - 0.03, j[2]![2]], 0.035, { [b[1]!]: 0.2, [b[2]!]: 0.8 }));
  }
  parts.push(box([0, 0.25, 0.15], 0.03, { [H]: 0.4, [idx('Hair_Bang_01')]: 0.6 }));
  parts.push(box([0, 0.2, 0.17], 0.025, { [idx('Hair_Bang_01')]: 0.3, [idx('Hair_Bang_02')]: 0.7 }));
  const used = lod ? parts.filter((_, i) => i % 2 === 0 || i === 1) : parts;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(used.flatMap((p) => p.pos), 3));
  g.translate(head.x, head.y, head.z);
  g.computeVertexNormals();
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(used.flatMap((p) => p.si), 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(used.flatMap((p) => p.sw), 4));
  const n = g.getAttribute('position').count;
  g.morphAttributes.position = [new THREE.Float32BufferAttribute(new Array(n * 3).fill(0).map((_, i) => (i % 3 === 0 ? 0.004 : 0)), 3)];
  g.morphTargetsRelative = true;
  const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ name: 'hair', color: '#c9c9cc' }));
  m.name = lod ? 'hair_lod1' : 'hair';
  m.morphTargetDictionary = { head_square: 0 };
  m.morphTargetInfluences = [0];
  if (lod) m.userData.cb_lod = 1;
  return m;
}

async function syntheticHairGlb(): Promise<ArrayBuffer> {
  const rig = buildSkeleton(createDefaultConfig().proportions);
  const scene = new THREE.Group();
  scene.add(rig.root);
  rig.root.updateMatrixWorld(true);
  const head = rig.bones.Head.getWorldPosition(new THREE.Vector3());
  const hairBones = new Map<string, THREE.Bone>();
  for (const n of FIXTURE_BONES) {
    const b = new THREE.Bone();
    b.name = n;
    const parent = HAIR_BONE_PARENT[n] === 'Head' ? rig.bones.Head : hairBones.get(HAIR_BONE_PARENT[n])!;
    const p = HAIR_BONE_PARENT[n];
    const from = p === 'Head' ? [0, 0, 0] : J(p);
    b.position.set(J(n)[0] - from[0]!, J(n)[1] - from[1]!, J(n)[2] - from[2]!);
    parent.add(b);
    hairBones.set(n, b);
  }
  rig.root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton([...rig.skeleton.bones, ...hairBones.values()]);
  for (const lod of [false, true]) {
    const m = hairMesh(skeleton, head, lod);
    m.bind(skeleton, new THREE.Matrix4());
    scene.add(m);
  }
  scene.updateMatrixWorld(true);
  return (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer;
}

const parse = (buf: ArrayBuffer) => new Promise<GLTF>((res, rej) => new GLTFLoader().parse(buf, '', res, rej));

function withHair(mut?: (c: CharacterConfig) => void): CharacterConfig {
  const c = createDefaultConfig();
  c.hair.preset = HAIR_ID;
  mut?.(c);
  return c;
}
const build = (c: CharacterConfig, triangleBudget?: number | null) => buildCharacter(c, { onMissingPreset: () => {}, triangleBudget });
const hairOf = (b: ReturnType<typeof build>) => b.meshes.filter((m) => m.userData.slot === 'hair');
const world = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());

beforeAll(async () => {
  setGlbPartScene({ slot: 'hair', id: HAIR_ID, label: 'Synthetic twin-tails' }, await parseGlb(await syntheticHairGlb()));
});

describe('hair bone contract (Q74)', () => {
  it('template skin index base = the 52 rig bones; chains follow the parent map', () => {
    expect(HAIR_INDEX_BASE).toBe(BONE_NAMES.length);
    for (const chain of Object.values(HAIR_CHAINS)) {
      expect(HAIR_BONE_PARENT[chain[0]]).toBe('Head');
      for (let i = 1; i < chain.length; i++) expect(HAIR_BONE_PARENT[chain[i]!]).toBe(chain[i - 1]);
    }
  });

  it('no hair bones → skeleton unchanged (52 bones, no rig.hair, no spring)', () => {
    const b = build(createDefaultConfig());
    expect(b.skeleton.bones.length).toBe(BONE_NAMES.length);
    expect(b.rig.hair).toBeUndefined();
    expect(HairSpring.create(b.rig)).toBeNull();
    expect(hairSpecOf(b.rig)).toEqual([]);
  });

  it('merges the hair bones into the character skeleton: names, parents, authored rest, identity bind at rest', () => {
    const b = build(withHair());
    const names = b.skeleton.bones.map((x) => x.name);
    expect(names.slice(0, BONE_NAMES.length)).toEqual(BONE_NAMES.map(boneName));
    expect(names.slice(BONE_NAMES.length).sort()).toEqual([...FIXTURE_BONES].sort());
    expect(b.skeleton.boneInverses.length).toBe(names.length);
    expect(b.skeleton.boneMatrices!.length).toBe(names.length * 16);
    b.root.updateMatrixWorld(true);
    const head = world(b.rig.bones.Head);
    for (const n of FIXTURE_BONES) {
      const bone = b.rig.hair!.bones[n]!;
      const p = HAIR_BONE_PARENT[n];
      expect(bone.parent!.name).toBe(p === 'Head' ? boneName('Head') : p);
      expect(bone.quaternion.angleTo(new THREE.Quaternion())).toBe(0);
      const rel = world(bone).sub(head);
      expect(rel.distanceTo(new THREE.Vector3(...J(n))), n).toBeLessThan(1e-5);
    }
    // rest pose: every bone matrix (incl. hair) is identity → mesh renders as authored
    b.skeleton.pose();
    b.skeleton.update();
    for (let i = 0; i < names.length; i++) {
      const m = new THREE.Matrix4().fromArray(b.skeleton.boneMatrices!, i * 16);
      expect(m.equals(new THREE.Matrix4()) || m.elements.every((v, k) => Math.abs(v - new THREE.Matrix4().elements[k]!) < 1e-6), names[i]).toBe(true);
    }
  });

  it('hair mesh skin weights reference the merged bones (graded, sum 1); rotating a tail bone moves only the tail', () => {
    const b = build(withHair());
    const [hair] = hairOf(b);
    expect(hair!.skeleton).toBe(b.skeleton);
    const si = hair!.geometry.getAttribute('skinIndex');
    const sw = hair!.geometry.getAttribute('skinWeight');
    const used = new Set<string>();
    for (let i = 0; i < si.count; i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(i, k);
        sum += w;
        if (w > 0) {
          const j = si.getComponent(i, k);
          expect(j).toBeLessThan(b.skeleton.bones.length);
          used.add(b.skeleton.bones[j]!.name);
        }
      }
      expect(sum).toBeCloseTo(1, 5);
    }
    for (const n of FIXTURE_BONES) expect(used.has(n), n).toBe(true);
    expect(used.has(boneName('Head'))).toBe(true);

    const skinned = () => {
      b.root.updateMatrixWorld(true);
      b.skeleton.update();
      const pos = hair!.geometry.getAttribute('position');
      return Array.from({ length: pos.count }, (_, i) => hair!.applyBoneTransform(i, new THREE.Vector3().fromBufferAttribute(pos, i)));
    };
    b.skeleton.pose();
    const rest = skinned();
    b.rig.hair!.bones.Hair_TailL_01!.quaternion.setFromEuler(new THREE.Euler(0, 0, 0.6));
    const moved = skinned();
    const tailIdx = b.skeleton.bones.indexOf(b.rig.hair!.bones.Hair_TailL_01!);
    let scalpStill = 0;
    let tailMoved = 0;
    for (let i = 0; i < rest.length; i++) {
      const d = rest[i]!.distanceTo(moved[i]!);
      const onTailL = [0, 1, 2, 3].some((k) => sw.getComponent(i, k) > 0 && si.getComponent(i, k) >= tailIdx && si.getComponent(i, k) <= tailIdx + 2);
      if (!onTailL) { expect(d).toBeLessThan(1e-7); scalpStill++; } else if (d > 1e-3) tailMoved++;
    }
    expect(scalpStill).toBeGreaterThan(0);
    expect(tailMoved).toBeGreaterThan(0);
  });

  it('hair bones follow the proportions (Head deform), with morphs and the lod1 copy', () => {
    const big = build(withHair((c) => { c.proportions.headSize = 1.2; c.head.shape = { preset: 'square', weights: {} }; }));
    const base = build(withHair());
    const rel = (b: typeof base, n: HairBoneName) => { b.root.updateMatrixWorld(true); return world(b.rig.hair!.bones[n]!).sub(world(b.rig.bones.Head)); };
    const r0 = rel(base, 'Hair_TailL_03');
    const r1 = rel(big, 'Hair_TailL_03');
    expect(r1.length() / r0.length()).toBeGreaterThan(1.1);
    const [hair] = hairOf(big);
    expect(hair!.morphTargetDictionary?.head_square).toBe(0);
    // lod1 under a tiny budget: still skinned to the merged hair bones
    const lod = build(withHair(), 100);
    expect(lod.budget.lod1).toContain('hair');
    const [lh] = hairOf(lod);
    expect(lh!.name).toBe('hair_lod1');
    const si = lh!.geometry.getAttribute('skinIndex');
    let hairRefs = 0;
    for (let i = 0; i < si.count * 4; i++) if (si.array[i]! >= BONE_NAMES.length) hairRefs++;
    expect(hairRefs).toBeGreaterThan(0);
    expect(Math.max(...Array.from(si.array as Uint16Array))).toBeLessThan(lod.skeleton.bones.length);
  });
});

/** Angle (rad) of every hair bone from its rest rotation. */
const hairAngles = (b: ReturnType<typeof build>) => FIXTURE_BONES.map((n) => b.rig.hair!.bones[n]!.quaternion.angleTo(new THREE.Quaternion()));
/** Distance of the simulated tail tip from its rigid-follow goal. */
const tipLag = (s: HairSpring, id = 'TailL') => {
  const ch = s.chains.find((c) => c.id === id)!;
  return ch.p[ch.p.length - 1]!.distanceTo(ch.g1[ch.g1.length - 1]!);
};

describe('hair spring (Q74)', () => {
  it('head static → stays settled exactly at rest', () => {
    const b = build(withHair());
    const s = HairSpring.create(b.rig)!;
    expect(s.chains.map((c) => c.id)).toEqual(['TailL', 'TailR', 'Bang']);
    for (let i = 0; i < 180; i++) s.step(1 / 60);
    for (const a of hairAngles(b)) expect(a).toBeLessThan(1e-6);
  });

  it('head turn → the tails lag behind, bounce, then decay back to rest; body bones untouched', () => {
    const b = build(withHair());
    const s = HairSpring.create(b.rig)!;
    const head = b.rig.bones.Head;
    s.step(1 / 60);
    const body = () => BONE_NAMES.map((n) => b.rig.bones[n].quaternion.toArray().join());
    const lags: number[] = [];
    // yaw the head 35° over 0.5 s (a brisk look-around), then hold for 3 s
    for (let f = 1; f <= 60 * 3.5; f++) {
      const t = f / 60;
      head.quaternion.setFromEuler(new THREE.Euler(0, THREE.MathUtils.degToRad(35) * Math.min(1, t / 0.5), 0));
      const before = body();
      s.step(1 / 60);
      expect(body()).toEqual(before);
      lags.push(tipLag(s));
    }
    const peak = Math.max(...lags);
    const peakAt = lags.indexOf(peak);
    expect(peak).toBeGreaterThan(0.005); // visibly lags (≥ 5 mm at the tip of a ~13 cm tail)
    expect(peak).toBeLessThan(0.05); // subtle
    expect(lags[14]!).toBeGreaterThan(0.001); // lagging while the head is still turning
    expect(peakAt).toBeLessThan(60); // peaks within the first second
    expect(lags[lags.length - 1]!).toBeLessThan(peak * 0.02); // decayed
    for (const a of hairAngles(b)) expect(a).toBeLessThan(0.01);
    for (const a of hairAngles(b)) expect(Number.isFinite(a)).toBe(true);
  });

  it('segments never deviate more than maxAngle from the rigid-follow direction (violent head snap)', () => {
    const b = build(withHair());
    const s = HairSpring.create(b.rig)!;
    const head = b.rig.bones.Head;
    s.step(1 / 60);
    for (let f = 0; f < 120; f++) {
      head.quaternion.setFromEuler(new THREE.Euler(f % 20 < 10 ? 1.2 : -1.2, f % 14 < 7 ? 1.0 : -1.0, 0));
      s.step(1 / 60);
      for (const ch of s.chains) {
        for (let i = 1; i < ch.p.length; i++) {
          const rigid = ch.g1[i]!.clone().sub(ch.g1[i - 1]!);
          const sim = ch.p[i]!.clone().sub(ch.p[i - 1]!);
          expect(sim.length()).toBeCloseTo(rigid.length(), 6);
          expect(rigid.angleTo(sim)).toBeLessThanOrEqual(HAIR_SPRING_DEFAULTS[ch.id].maxAngle + 1e-5);
        }
      }
    }
    for (const a of hairAngles(b)) expect(Number.isFinite(a)).toBe(true);
  });

  it('frame-rate independent (30 vs 144 fps give the same motion)', () => {
    const run = (fps: number) => {
      const b = build(withHair());
      const s = HairSpring.create(b.rig)!;
      s.step(0);
      const out: number[] = [];
      const frames = Math.round(fps * 1.2);
      for (let f = 1; f <= frames; f++) {
        const t = f / fps;
        b.rig.bones.Head.quaternion.setFromEuler(new THREE.Euler(0.4 * Math.sin(t * 5), 0, 0));
        s.step(1 / fps);
        if (Math.abs(t * 6 - Math.round(t * 6)) < 1e-6) out.push(tipLag(s));
      }
      return out;
    };
    const a = run(30);
    const c = run(144);
    expect(a.length).toBe(c.length);
    for (let i = 0; i < a.length; i++) expect(Math.abs(a[i]! - c[i]!)).toBeLessThan(0.003);
  });
});

describe('baked hair motion in the export (Q74)', () => {
  it('every body clip + pose clip gets hair tracks: no NaN, loop-continuous, settled start; hand clips untouched', () => {
    const c = withHair();
    const b = build(c);
    const specs = hairSpecOf(b.rig);
    expect(specs.map((x) => x.name)).toEqual([...FIXTURE_BONES]);
    const clips = exportClips(b.clips, c, undefined, { ground: groundInfo(b.meshes, b.rig), hair: specs });
    const hairTrack = (clip: THREE.AnimationClip, n: string) => clip.tracks.find((t) => t.name === `${n}.quaternion`);
    for (const a of ANIM_PRESETS) {
      const clip = clips.find((k) => k.name === a.id)!;
      expect(clip.userData.hairBaked).toBe(true);
      for (const n of FIXTURE_BONES) {
        const tr = hairTrack(clip, n)!;
        expect(tr, `${a.id} ${n}`).toBeDefined();
        const v = tr.values;
        expect(Array.from(v).every(Number.isFinite), `${a.id} ${n} NaN`).toBe(true);
        expect(tr.times.length).toBe(Math.round(clip.duration * 30) + 1);
        const q = (i: number) => new THREE.Quaternion().fromArray(v, i * 4);
        const last = tr.times.length - 1;
        for (let k = 0; k < 4; k++) expect(Math.abs(v[k]! - v[last * 4 + k]!), `${a.id} ${n} loop seam`).toBeLessThan(1e-6);
        // no pop at the seam: the wrap step is no bigger than the largest step inside the loop (+ slack)
        let maxStep = 0;
        for (let i = 1; i < last; i++) maxStep = Math.max(maxStep, q(i).angleTo(q(i + 1)));
        expect(q(last - 1).angleTo(q(last)), `${a.id} ${n} seam step`).toBeLessThanOrEqual(maxStep * 1.5 + 0.01);
      }
    }
    // the body moves the head in these clips → the tails actually move
    const walk = clips.find((k) => k.name === 'walk')!;
    const tv = hairTrack(walk, 'Hair_TailL_02')!.values;
    let range = 0;
    for (let i = 1; i < tv.length / 4; i++) range = Math.max(range, new THREE.Quaternion().fromArray(tv, 0).angleTo(new THREE.Quaternion().fromArray(tv, i * 4)));
    expect(range).toBeGreaterThan(1e-3);
    const pose = clips.find((k) => k.name.startsWith('pose_'))!;
    for (const n of FIXTURE_BONES) {
      const tr = hairTrack(pose, n)!;
      expect(tr.times.length).toBe(1);
      expect(Array.from(tr.values).every(Number.isFinite)).toBe(true);
    }
    for (const h of clips.filter((k) => k.name.startsWith('hand_'))) {
      expect(h.tracks.some((t) => t.name.startsWith('Hair_'))).toBe(false);
    }
  });

  it('static upright pose bakes the rest shape; no specs = clip unchanged', () => {
    const c = withHair();
    const b = build(c);
    const still = new THREE.AnimationClip('still', 1, [
      new THREE.QuaternionKeyframeTrack(`${boneName('Spine')}.quaternion`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]);
    const baked = bakeHairClip(still, c.proportions, hairSpecOf(b.rig));
    for (const n of FIXTURE_BONES) {
      const v = baked.tracks.find((t) => t.name === `${n}.quaternion`)!.values;
      for (let i = 0; i < v.length / 4; i++) expect(new THREE.Quaternion().fromArray(v, i * 4).angleTo(new THREE.Quaternion())).toBeLessThan(1e-5);
    }
    expect(bakeHairClip(still, c.proportions, [])).toBe(still);
  });

  it('GLB round-trip: hair bones exported under Head, hair tracks bind to them', async () => {
    const c = withHair();
    const b = build(c);
    const clips = exportClips(b.clips, c, new Set(['walk']), { hair: hairSpecOf(b.rig) });
    const gltf = await parse(await exportGlb(b.root, { clips }));
    const nodes = new Map<string, THREE.Object3D>();
    gltf.scene.traverse((o) => nodes.set(o.name, o));
    for (const n of FIXTURE_BONES) {
      const node = nodes.get(n);
      expect((node as THREE.Bone | undefined)?.isBone, n).toBe(true);
      const p = HAIR_BONE_PARENT[n];
      expect(node!.parent!.name).toBe(p === 'Head' ? boneName('Head') : p);
    }
    const walk = gltf.animations.find((a) => a.name === 'walk')!;
    for (const n of FIXTURE_BONES) expect(walk.tracks.some((t) => t.name === `${n}.quaternion`), n).toBe(true);
    let skinnedHair = 0;
    gltf.scene.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isSkinnedMesh && m.name.startsWith('hair')) {
        skinnedHair++;
        expect(m.skeleton.bones.some((x) => x.name === 'Hair_TailR_03')).toBe(true);
      }
    });
    expect(skinnedHair).toBeGreaterThan(0);
  });
});
