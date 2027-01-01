/**
 * Test helpers: measure a POSED skinned character numerically (no renderer, no Blender).
 *
 * `SkinProbe` skins every vertex of the chosen meshes with three's own `getVertexPosition` (bones + morphs).
 * Vertices are labelled once in the T-pose rest: a vertex is ARM when ≥ 50 % of its weight is on one arm
 * chain (then `shoulder/upper/fore/hand` by its position along the arm; `shoulder` = the inner 60 % of the
 * upper arm, whose armpit side legitimately sinks into the trunk under linear-blend skinning); everything else is labelled spatially
 * (`head` above the Head joint, `torso` / `pelvis` above the crotch, `thigh/shin` per leg below it).
 *
 * Each label also gets a star-shaped `RegionProfile` in the local frame of its bone, built from the rest
 * shape: slabs along the bone's long axis, per slab the outer radius around the slab centre per angular bin.
 * After posing, a query point inside that radius is inside the region; `depth` is how far (metres; > 0 =
 * penetrating, < 0 = air gap). The profile follows its bone rigidly, which is exact for the limb and trunk
 * bodies away from the joints (the queries that matter: hands/forearms vs trunk, head, thighs, other arm).
 */
import * as THREE from 'three';
import type { BuiltCharacter } from '../build/buildCharacter';
import type { BodyBoneId } from '../rig/bones';

const BINS = 24;

export class RegionProfile {
  private inv = new THREE.Matrix4();
  private slabs = new Map<number, { cx: number; cz: number; r: Float32Array }>();

  /**
   * @param points region vertices (world, in the frame's CURRENT pose — normally rest)
   * @param frame bone whose local `axis` is the region's long axis; queries follow its later world matrix
   * @param slab slab thickness along that axis (m)
   * @param axis the frame's long axis: 'y' (trunk, head, legs) or 'x' (arms, T-pose rest)
   */
  constructor(points: THREE.Vector3[], private frame: THREE.Object3D, private slab = 0.01, private axis: 'x' | 'y' = 'y') {
    this.sync();
    const groups = new Map<number, THREE.Vector3[]>();
    for (const w of points) {
      const l = this.local(w);
      const k = Math.floor(l.y / slab);
      (groups.get(k) ?? groups.set(k, []).get(k)!).push(l);
    }
    for (const [k, ls] of groups) {
      if (ls.length < 6) continue;
      const cx = ls.reduce((s, l) => s + l.x, 0) / ls.length;
      const cz = ls.reduce((s, l) => s + l.z, 0) / ls.length;
      const r = new Float32Array(BINS);
      for (const l of ls) {
        const b = this.bin(l.x - cx, l.z - cz);
        r[b] = Math.max(r[b]!, Math.hypot(l.x - cx, l.z - cz));
      }
      // fill empty bins from their neighbours so a sparse bin never reads as "hollow"
      const filled = Float32Array.from(r, (v, i) => v || Math.min(r[(i + 1) % BINS]! || Infinity, r[(i + BINS - 1) % BINS]! || Infinity));
      this.slabs.set(k, { cx, cz, r: filled.map((v) => (Number.isFinite(v) ? v : 0)) });
    }
  }

  /** Re-read the frame's world matrix (maxDepth does this; call it before depth() after re-posing). */
  sync(): this {
    this.inv.copy(this.frame.matrixWorld).invert();
    return this;
  }

  /** Region-local coordinates with the long axis as `y`. */
  private local(w: THREE.Vector3): THREE.Vector3 {
    const l = w.clone().applyMatrix4(this.inv);
    return this.axis === 'y' ? l : l.set(l.y, l.x, l.z);
  }

  private bin(x: number, z: number): number {
    return Math.min(BINS - 1, Math.floor(((Math.atan2(z, x) + Math.PI) / (2 * Math.PI)) * BINS));
  }

  /** Signed depth of world point `w` (> 0 inside), or null when it is outside the region's axial extent. */
  depth(w: THREE.Vector3): number | null {
    const l = this.local(w);
    const s = this.slabs.get(Math.floor(l.y / this.slab));
    if (!s) return null;
    const dx = l.x - s.cx;
    const dz = l.z - s.cz;
    const r = s.r[this.bin(dx, dz)]!;
    return r > 0 ? r - Math.hypot(dx, dz) : null;
  }

  /** Deepest penetration of `points` (max depth; -Infinity when none is within the axial extent). */
  maxDepth(points: THREE.Vector3[]): number {
    this.sync();
    let d = -Infinity;
    for (const p of points) {
      const v = this.depth(p);
      if (v !== null && v > d) d = v;
    }
    return d;
  }
}

export type Side = 'Left' | 'Right';
export const SIDES: readonly Side[] = ['Left', 'Right'];
export type RegionId = 'torso' | 'pelvis' | 'head' | `${'shoulder' | 'upper' | 'fore' | 'hand' | 'thigh' | 'shin'}${Side}`;

const FRAME: Record<RegionId, { bone: BodyBoneId; axis: 'x' | 'y' }> = {
  torso: { bone: 'Spine1', axis: 'y' }, pelvis: { bone: 'Hips', axis: 'y' }, head: { bone: 'Head', axis: 'y' },
  shoulderLeft: { bone: 'LeftArm', axis: 'x' }, shoulderRight: { bone: 'RightArm', axis: 'x' },
  upperLeft: { bone: 'LeftArm', axis: 'x' }, foreLeft: { bone: 'LeftForeArm', axis: 'x' }, handLeft: { bone: 'LeftHand', axis: 'x' },
  upperRight: { bone: 'RightArm', axis: 'x' }, foreRight: { bone: 'RightForeArm', axis: 'x' }, handRight: { bone: 'RightHand', axis: 'x' },
  thighLeft: { bone: 'LeftUpLeg', axis: 'y' }, shinLeft: { bone: 'LeftLeg', axis: 'y' },
  thighRight: { bone: 'RightUpLeg', axis: 'y' }, shinRight: { bone: 'RightLeg', axis: 'y' },
};

/** Labels + rest profiles of one built character; pose the skeleton, then `sample()`. */
export class SkinProbe {
  readonly labels: RegionId[] = [];
  readonly profiles = {} as Record<RegionId, RegionProfile>;
  private verts: { m: THREE.SkinnedMesh; i: number }[] = [];

  /** @param meshes meshes to sample (e.g. body + shirt + pants); resets the skeleton to rest. */
  constructor(readonly built: BuiltCharacter, meshes: THREE.SkinnedMesh[]) {
    const { rig, skeleton, root } = built;
    skeleton.pose();
    root.updateMatrixWorld(true);
    const w = (b: BodyBoneId) => rig.bones[b].getWorldPosition(new THREE.Vector3());
    const crotch = w('Hips').y - 0.025 * rig.dims.scale;
    const spine1Y = w('Spine1').y;
    const headY = w('Head').y;
    for (const m of meshes) {
      const n = m.geometry.getAttribute('position').count;
      for (let i = 0; i < n; i++) this.verts.push({ m, i });
    }
    // Weld: a GLB splits a vertex at every UV / normal seam into coincident copies (same position, weights and
    // morphs). Keep one per (mesh, rest position) so the profile slab centres, the ≥ 6-point slab threshold and
    // every centroid() depend on the SHAPE only, not on how many seams the export happened to cut (rev12 body:
    // same surface as rev11, but ~90 more seam copies in each hand moved the hand / slab centroids by mm).
    const all = this.skin(1).map((x) => x.p);
    const seen = new Set<string>();
    const keepIdx: number[] = [];
    all.forEach((p, k) => {
      const key = `${this.verts[k]!.m.uuid}:${Math.round(p.x * 1e6)},${Math.round(p.y * 1e6)},${Math.round(p.z * 1e6)}`;
      if (!seen.has(key)) { seen.add(key); keepIdx.push(k); }
    });
    this.verts = keepIdx.map((k) => this.verts[k]!);
    const rest = keepIdx.map((k) => all[k]!);
    const armW = this.verts.map(({ m, i }) => armWeights(m, i));
    rest.forEach((p, k) => {
      const [wl, wr] = armW[k]!;
      let id: RegionId;
      if (Math.max(wl, wr) >= 0.5 && p.y < headY) {
        const side: Side = wl >= wr ? 'Left' : 'Right';
        const ax = Math.abs(p.x);
        const j = Math.abs(w(`${side}Arm`).x);
        id = ax < j + rig.dims.upperArm * 0.6 ? `shoulder${side}`
          : ax < Math.abs(w(`${side}ForeArm`).x) ? `upper${side}` : ax < Math.abs(w(`${side}Hand`).x) ? `fore${side}` : `hand${side}`;
      } else if (p.y >= headY) id = 'head';
      else if (p.y >= spine1Y) id = 'torso';
      else if (p.y >= crotch) id = 'pelvis';
      else {
        const side: Side = p.x >= 0 ? 'Left' : 'Right';
        id = p.y >= w(`${side}Leg`).y ? `thigh${side}` : `shin${side}`;
      }
      this.labels.push(id);
    });
    for (const id of Object.keys(FRAME) as RegionId[]) {
      const f = FRAME[id];
      this.profiles[id] = new RegionProfile(rest.filter((_, k) => this.labels[k] === id), rig.bones[f.bone], 0.01, f.axis);
    }
  }

  private skin(step: number, keep?: (k: number) => boolean): { k: number; p: THREE.Vector3 }[] {
    const seen = new Set<THREE.Skeleton>();
    for (const { m } of this.verts) if (!seen.has(m.skeleton)) { seen.add(m.skeleton); m.skeleton.update(); }
    const out: { k: number; p: THREE.Vector3 }[] = [];
    for (let k = 0; k < this.verts.length; k += step) {
      if (keep && !keep(k)) continue;
      const { m, i } = this.verts[k]!;
      out.push({ k, p: m.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(m.matrixWorld) });
    }
    return out;
  }

  /**
   * Posed world positions grouped by region (pose, then `root.updateMatrixWorld(true)`, then call).
   * `step` subsamples (every n-th vertex) and `only` restricts the regions, for speed.
   */
  sample(step = 1, only?: readonly RegionId[]): Record<RegionId, THREE.Vector3[]> {
    const out = Object.fromEntries((Object.keys(FRAME) as RegionId[]).map((k) => [k, []])) as unknown as Record<RegionId, THREE.Vector3[]>;
    const keep = only ? (k: number) => only.includes(this.labels[k]!) : undefined;
    for (const { k, p } of this.skin(step, keep)) out[this.labels[k]!].push(p);
    return out;
  }

  /** Deepest penetration of `points` into the trunk (torso or pelvis). */
  trunkDepth(points: THREE.Vector3[]): number {
    return Math.max(this.profiles.torso.maxDepth(points), this.profiles.pelvis.maxDepth(points));
  }
}

const ARM_RE = /^mixamorig(Left|Right)(Arm|ForeArm|Hand)/;
/** Total skin weight of vertex `i` on the left / right arm chains (arm, forearm, hand, fingers). */
function armWeights(m: THREE.SkinnedMesh, i: number): [number, number] {
  const si = m.geometry.getAttribute('skinIndex');
  const sw = m.geometry.getAttribute('skinWeight');
  let l = 0;
  let r = 0;
  for (let k = 0; k < 4; k++) {
    const hit = ARM_RE.exec(m.skeleton.bones[si.getComponent(i, k)]?.name ?? '');
    if (hit) { if (hit[1] === 'Left') l += sw.getComponent(i, k); else r += sw.getComponent(i, k); }
  }
  return [l, r];
}

export const centroid = (ps: THREE.Vector3[]): THREE.Vector3 =>
  ps.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / Math.max(1, ps.length));

/** Smallest distance between two point sets (brute force; subsample large sets). */
export function minDistance(a: THREE.Vector3[], b: THREE.Vector3[]): number {
  let d = Infinity;
  for (const p of a) for (const q of b) d = Math.min(d, p.distanceToSquared(q));
  return Math.sqrt(d);
}
