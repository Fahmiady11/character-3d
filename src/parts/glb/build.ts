import * as THREE from 'three';
import {
  BODY_FRAMES, BODY_TYPES, HEAD_SHAPES, MESH_SLOTS, NONE, SKIN_ROUGHNESS, SLOT_KIND, effectiveMorphWeights, regionRoughness,
  type CharacterConfig, type MeshSlotId, type SlotId, type SocketId,
} from '../../config/schema';
import { BONE_INDEX, BONE_NAMES } from '../../rig/bones';
import { EXTRA_BONE_NAMES, HAIR_INDEX_BASE, ensureHairBones, type ExtraBoneName } from '../../rig/hairBones';
import { getPreset } from '../registry';
import type { RigInfo } from '../../rig/skeleton';
import { accessoryMatrix } from '../rigidBind';
import type { PartContext, SlotParams } from '../types';
import { boneScale, getDefaultRig, keyOf, type GripPoint, type PartMeshTemplate, type PartTemplate } from './template';
import type { GripSocket } from '../../ik/grip';
import { faceWeights } from '../../face/blendshapes';
import { FACE3D_REGIONS } from '../../face/face3d';
import { EXPRESSIONS } from '../../face/expressions';
import { blushFalloffTexture } from '../materials';
import { TIER_DETAIL, type DetailLevel, type QualityTier } from '../budget';

/** Hair morph set to 1 while a glasses part is worn (SPEC Q76b). */
export const GLASSES_TUCK = 'glasses_tuck';

/** Blush decal opacity at cheek strength 1 (neutral expression = 0.8 × this). */
export const BLUSH_OPACITY = 0.7;

/** Accent default when the selection has no colours[1]: a darker shade of the main colour (cuffs/collars read). */
export const ACCENT_SHADE = 0.72;

function shade(hex: string, k: number): THREE.Color {
  return new THREE.Color(hex).multiplyScalar(k);
}

/**
 * Colour contract (SPEC Q36): materials are named by region and recoloured from the selection.
 * - skin   → body slots: colors[0] ?? skin colour; other slots: skin colour
 * - main / hair → colors[0] ?? authored
 * - accent → colors[1] ?? shade(colors[0], ACCENT_SHADE) ?? authored
 * - detail → colors[2] ?? authored;  eye → authored;  face → ctx.materials.face()
 */
export function regionMaterial(ctx: PartContext, slot: SlotId, params: SlotParams, m: Pick<PartMeshTemplate, 'region' | 'color' | 'normalMap' | 'normalScale'>): THREE.Material | null {
  const c = params.colors;
  const skin = m.region === 'skin';
  // relief only (normal map): the colour still comes from the region contract. Skin regions follow the body's
  // normal strength so every skin surface matches; other regions their own slot's (Q66).
  const strength = (skin ? ctx.config.body.normalStrength : params.normalStrength) ?? 1;
  const relief = m.normalMap
    ? { normalMap: m.normalMap, normalScale: (m.normalScale ?? new THREE.Vector2(1, 1)).clone().multiplyScalar(strength) }
    : {};
  const presetRough = getPresetRoughness(slot, params.preset);
  const rough = (i: number) => regionRoughness(slot, params, i, presetRough);
  switch (m.region) {
    case 'face':
      return ctx.materials.face();
    // 3D face (Q67): colours from the face config's pickers; glossy bead eyes
    case 'eye':
      return ctx.materials.get(ctx.config.face.eyes.color, { kind: 'eye' });
    case 'eye_hl':
      // rev10 catchlight: fixed white, emissive 1.0 — never recoloured (not by the eye colour either)
      return ctx.materials.get('#ffffff', { kind: 'eye_hl' });
    case 'brow':
      return ctx.materials.get(ctx.config.face.brows.color, { kind: 'hair', ...relief });
    case 'mouth':
      // double-sided: the rev11 mouth strip is authored wound/normalled facing INTO the head (−Z), so a FrontSide
      // material back-face-culls the whole mouth from the front (three flips the normal on back faces, so it lights
      // correctly either way; still right once the asset is fixed). Guarded by src/face/mouthVisible.test.ts.
      return ctx.materials.get(ctx.config.face.mouth.color, { kind: 'mouth', side: THREE.DoubleSide });
    case 'tongue':
      return ctx.materials.get(m.color, { kind: 'mouth' });
    case 'blush': {
      // Q67b: soft radial decal coloured from the cheeks picker; the expression's cheek strength sets its opacity
      const cheek = EXPRESSIONS.find((e) => e.name === ctx.config.face.expression)?.cheek ?? 0.8;
      const opacity = Math.round(Math.min(1, BLUSH_OPACITY * cheek) * 100) / 100;
      return ctx.materials.get(ctx.config.face.cheeks.color, { kind: 'blush', map: blushFalloffTexture(), transparent: true, opacity });
    }
    case 'skin': {
      const color = SLOT_KIND[slot] === 'body' ? (c[0] ?? ctx.config.skin.color) : ctx.config.skin.color;
      return ctx.materials.get(color, { kind: 'skin', ...relief, roughness: ctx.config.skin.roughness ?? SKIN_ROUGHNESS });
    }
    case 'main':
      return ctx.materials.get(c[0] ?? m.color, { kind: 'cloth', ...relief, roughness: rough(0) });
    case 'hair':
      return ctx.materials.get(c[0] ?? m.color, { kind: 'hair', ...relief, roughness: rough(0) });
    case 'accent':
      return ctx.materials.get(c[1] ?? (c[0] ? shade(c[0], ACCENT_SHADE) : m.color), { kind: 'cloth', ...relief, roughness: rough(1) });
    case 'detail':
      return ctx.materials.get(c[2] ?? m.color, { kind: 'cloth', ...relief, roughness: rough(2) });
    default:
      return ctx.materials.get(m.color, { kind: m.region, ...relief });
  }
}

/** A preset's own roughness defaults (Q66), if it declares any. */
function getPresetRoughness(slot: SlotId, id: string): readonly number[] | undefined {
  return (MESH_SLOTS as readonly SlotId[]).includes(slot) ? getPreset(slot as MeshSlotId, id)?.roughness : undefined;
}

/** Layer slots whose v2 part hides covered skin/inner layers (bit = COVER_BITS[slot]). */
export const COVERING_SLOTS = ['top', 'outer', 'bottom', 'shoes'] as const satisfies readonly MeshSlotId[];

/**
 * Bitmask of the layer bits hidden by the equipped parts. Only GLB parts honour the contract (a procedural
 * fallback does not cover the same area), so `isCovering(slot, id)` decides per selection.
 */
export function coverMask(config: CharacterConfig, bits: Record<string, number>, isCovering: (slot: MeshSlotId, id: string) => boolean): number {
  let m = 0;
  for (const s of COVERING_SLOTS) {
    const id = config[s].preset;
    if (id !== NONE && isCovering(s, id)) m |= bits[s] ?? 0;
  }
  return m;
}

/**
 * Morph influences from the config: body_<type>, frame_<frame>, head_<shape>. (`hat` is kept for older hair GLBs that carry a
 * hat morph; v2 hair swaps to its `hat` mesh variant instead.)
 */
export function morphInfluences(config: CharacterConfig): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, w] of Object.entries(effectiveMorphWeights(config.body.type, BODY_TYPES))) out[`body_${k}`] = w!;
  for (const [k, w] of Object.entries(effectiveMorphWeights(config.body.frame, BODY_FRAMES))) out[`frame_${k}`] = w!;
  for (const [k, w] of Object.entries(effectiveMorphWeights(config.head.shape, HEAD_SHAPES))) out[`head_${k}`] = w!;
  out.hat = config.hat.preset !== NONE ? 1 : 0;
  return out;
}

/** Set a mesh's morph influences by name (names it lacks are ignored, others reset to 0). */
export function applyMorphs(mesh: THREE.Mesh, influences: Record<string, number>): void {
  const dict = mesh.morphTargetDictionary;
  const inf = mesh.morphTargetInfluences;
  if (!dict || !inf) return;
  for (const [name, i] of Object.entries(dict)) inf[i] = influences[name] ?? 0;
}

interface Deform {
  /** Per bone: full affine (default-rig rest → current rest), and its linear part for deltas/normals. */
  m: THREE.Matrix4[];
  lin: THREE.Matrix3[];
  nrm: THREE.Matrix3[];
  identity: boolean;
}

const deformCache = new WeakMap<RigInfo, Deform>();

/**
 * Proportions act on bones: each bone maps the default rest pose to the current one as
 * T(joint) · S(boneScale) · T(-joint₀); the skinned vertices follow with their own weights (LBS).
 */
function deformFor(rig: RigInfo): Deform {
  let d = deformCache.get(rig);
  if (d) return d;
  const rig0 = getDefaultRig();
  const p = new THREE.Vector3();
  const p0 = new THREE.Vector3();
  let identity = true;
  const m: THREE.Matrix4[] = [];
  const lin: THREE.Matrix3[] = [];
  const nrm: THREE.Matrix3[] = [];
  for (const id of BONE_NAMES) {
    rig.bones[id].getWorldPosition(p);
    rig0.bones[id].getWorldPosition(p0);
    const s = boneScale(id, rig.dims, rig0.dims);
    const mat = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)
      .multiply(new THREE.Matrix4().makeScale(s.x, s.y, s.z))
      .multiply(new THREE.Matrix4().makeTranslation(-p0.x, -p0.y, -p0.z));
    if (p.distanceToSquared(p0) > 1e-12 || Math.abs(s.x - 1) + Math.abs(s.y - 1) + Math.abs(s.z - 1) > 1e-9) identity = false;
    m.push(mat);
    lin.push(new THREE.Matrix3().set(s.x, 0, 0, 0, s.y, 0, 0, 0, s.z));
    nrm.push(new THREE.Matrix3().set(1 / s.x, 0, 0, 0, 1 / s.y, 0, 0, 0, 1 / s.z));
  }
  d = { m, lin, nrm, identity };
  deformCache.set(rig, d);
  return d;
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _acc = new THREE.Vector3();

/** Template skin index → rig bone whose proportion deform applies (hair joints deform with the Head). */
const deformBone = (i: number): number => (i >= HAIR_INDEX_BASE ? BONE_INDEX.Head : i);

/** In-place linear-blend deformation of a cloned template geometry (positions, normals, morph deltas). */
function deformGeometry(g: THREE.BufferGeometry, d: Deform, pre: THREE.Matrix4 | null): void {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nor = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const si = g.getAttribute('skinIndex');
  const sw = g.getAttribute('skinWeight');
  const preLin = pre ? new THREE.Matrix3().setFromMatrix4(pre) : null;
  const preNrm = pre ? new THREE.Matrix3().getNormalMatrix(pre) : null;
  const mpos = g.morphAttributes.position ?? [];
  const mnor = g.morphAttributes.normal ?? [];
  for (let i = 0; i < pos.count; i++) {
    _a.fromBufferAttribute(pos, i);
    if (pre) _a.applyMatrix4(pre);
    if (!d.identity) {
      _acc.set(0, 0, 0);
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(i, k);
        if (w) _acc.addScaledVector(_b.copy(_a).applyMatrix4(d.m[deformBone(si.getComponent(i, k))]!), w);
      }
      _a.copy(_acc);
    }
    pos.setXYZ(i, _a.x, _a.y, _a.z);
    if (nor) {
      _a.fromBufferAttribute(nor, i);
      if (preNrm) _a.applyMatrix3(preNrm);
      if (!d.identity) {
        _acc.set(0, 0, 0);
        for (let k = 0; k < 4; k++) {
          const w = sw.getComponent(i, k);
          if (w) _acc.addScaledVector(_b.copy(_a).applyMatrix3(d.nrm[deformBone(si.getComponent(i, k))]!), w);
        }
        _a.copy(_acc);
      }
      _a.normalize();
      nor.setXYZ(i, _a.x, _a.y, _a.z);
    }
    for (const [list, mats, preM] of [[mpos, d.lin, preLin], [mnor, d.nrm, preNrm]] as const) {
      for (const a of list) {
        _a.fromBufferAttribute(a, i);
        if (preM) _a.applyMatrix3(preM);
        if (!d.identity) {
          _acc.set(0, 0, 0);
          for (let k = 0; k < 4; k++) {
            const w = sw.getComponent(i, k);
            if (w) _acc.addScaledVector(_b.copy(_a).applyMatrix3(mats[deformBone(si.getComponent(i, k))]!), w);
          }
          _a.copy(_acc);
        }
        a.setXYZ(i, _a.x, _a.y, _a.z);
      }
    }
  }
}

/**
 * Layer contract: drop body triangles whose three vertices are hidden by equipped covering parts.
 * v3: `_vid` (body vertex id) + `ids` (union of the parts' coverBody lists); legacy: `_cover & mask` bits.
 */
function cullCovered(g: THREE.BufferGeometry, mask: number, ids: Uint8Array | null = null): void {
  const vid = g.getAttribute('_vid');
  if (vid) {
    if (ids && g.index) {
      const src = g.index.array;
      const out: number[] = [];
      const hidden = (v: number) => ids[Math.round(vid.getX(v))] === 1;
      for (let t = 0; t < src.length; t += 3) {
        const a = src[t]!, b = src[t + 1]!, c = src[t + 2]!;
        if (hidden(a) && hidden(b) && hidden(c)) continue;
        out.push(a, b, c);
      }
      g.setIndex(out);
    }
    g.deleteAttribute('_vid');
  }
  const cov = g.getAttribute('_cover');
  if (!cov) return;
  if (mask && g.index) {
    const src = g.index.array;
    const out: number[] = [];
    const hidden = (v: number) => (Math.round(cov.getX(v)) & mask) !== 0;
    for (let t = 0; t < src.length; t += 3) {
      const a = src[t]!, b = src[t + 1]!, c = src[t + 2]!;
      if (hidden(a) && hidden(b) && hidden(c)) continue;
      out.push(a, b, c);
    }
    g.setIndex(out);
  }
  g.deleteAttribute('_cover');
}

const IDENTITY_PLACEMENT = { offset: [0, 0, 0], rotation: [0, 0, 0], scale: 1 } as const;

function isIdentityPlacement(p: { offset: readonly number[]; rotation: readonly number[]; scale: number }): boolean {
  return p.scale === 1 && p.offset.every((v) => v === 0) && p.rotation.every((v) => v === 0);
}

export interface SkinnedBuildOptions {
  /** Legacy layer bits hidden on this part (see coverMask). */
  cover?: number;
  /** Body vertex ids (`_vid`) hidden by the equipped covering parts (1 = hidden). */
  coverIds?: Uint8Array | null;
}

/**
 * Build a v2 GLB part for the current rig: template geometry (default-rig character space) is deformed to
 * the current proportions by its own skin weights, accessories get their offset/rotation/scale about the
 * socket point, covered triangles are culled, morph influences are set from the config, and the mesh is
 * smooth-skinned to the shared skeleton (no rigid bind).
 */
export function buildFromTemplate(ctx: PartContext, slot: SlotId, params: SlotParams, tpl: PartTemplate, opts: SkinnedBuildOptions = {}): THREE.SkinnedMesh[] {
  const { rig } = ctx;
  const d = deformFor(rig);
  let pre: THREE.Matrix4 | null = null;
  if ('socket' in params && !isIdentityPlacement(params)) {
    const rig0 = getDefaultRig();
    const s0 = rig0.sockets[params.socket];
    const pivot = new THREE.Vector3().setFromMatrixPosition(s0.matrix).applyMatrix4(rig0.bones[s0.bone].matrixWorld);
    pre = new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z)
      .multiply(accessoryMatrix(params))
      .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
  }
  // Q68c: a handheld item's primary grip (`cb_grip`) is moved onto the holding hand's palm socket
  const palm = slot === 'handheld' && 'socket' in params ? tpl.grips?.find((g) => g.name === 'cb_grip') : undefined;
  if (palm && 'socket' in params) {
    const rig0 = getDefaultRig();
    const s0 = rig0.sockets[params.socket];
    const pivot = new THREE.Vector3().setFromMatrixPosition(s0.matrix).applyMatrix4(rig0.bones[s0.bone].matrixWorld);
    const shift = new THREE.Matrix4().makeTranslation(pivot.x - palm.pos.x, pivot.y - palm.pos.y, pivot.z - palm.pos.z);
    pre = pre ? pre.clone().multiply(shift) : shift;
  }
  // face expression weights (ARKit keys) ride along with the body/head morphs (Q67)
  const influences = { ...morphInfluences(ctx.config), ...faceWeights(ctx.config.face) } as Record<string, number>;
  // SPEC Q76b: hair tucks behind the temples while glasses are worn (every tier / variant; no-op without the key).
  influences[GLASSES_TUCK] = slot === 'hair' && ctx.config.glasses.preset !== NONE ? 1 : 0;
  // Q74: hair joints are appended to the character skeleton (placed like the geometry: placement + Head deform)
  const hairIndex = tpl.hairBones?.size ? placeHairBones(tpl.hairBones, rig, d, pre) : null;
  const face3d = tpl.meshes.some((m) => (FACE3D_REGIONS as readonly string[]).includes(m.region));
  const out: THREE.SkinnedMesh[] = [];
  for (const m of templateMeshes(tpl, ctx)) {
    if (face3d && m.region === 'face') continue; // 3D face replaces the atlas plate
    if (m.region === 'brow' && ctx.config.face.brows.preset === 'none') continue;
    if (m.region === 'blush' && ctx.config.face.cheeks.preset === 'none') continue;
    const material = regionMaterial(ctx, slot, params, m);
    if (!material) continue; // e.g. face plate without a face atlas
    const g = m.geometry.clone();
    for (const [key, list] of Object.entries(m.geometry.morphAttributes) as [keyof THREE.BufferGeometry['morphAttributes'], THREE.BufferAttribute[]][]) {
      g.morphAttributes[key] = list.map((a) => {
        const c = a.clone();
        c.name = a.name;
        return c;
      });
    }
    cullCovered(g, opts.cover ?? 0, opts.coverIds ?? null);
    if (g.index && g.index.count === 0) continue;
    deformGeometry(g, d, pre);
    if (hairIndex) remapHairJoints(g, hairIndex);
    const mesh = new THREE.SkinnedMesh(g, material);
    mesh.name = m.name;
    mesh.userData.region = m.region; // colour region (view modes hide the 2D face decal)
    mesh.castShadow = true;
    mesh.frustumCulled = false; // bounds don't follow bones
    applyMorphs(mesh, influences);
    mesh.bind(rig.skeleton, new THREE.Matrix4());
    out.push(mesh);
  }
  if (tpl.grips?.length && out[0] && 'socket' in params) out[0].userData.cbGrips = placeGrips(tpl.grips, params.socket, rig, d, pre);
  return out;
}

/** Append the template's hair bones to the rig (idempotent) at their placed rest; skeleton index per joint. */
function placeHairBones(rest: ReadonlyMap<ExtraBoneName, THREE.Vector3>, rig: RigInfo, d: Deform, pre: THREE.Matrix4 | null): Partial<Record<ExtraBoneName, number>> {
  const placed = new Map<ExtraBoneName, THREE.Vector3>();
  for (const [name, p0] of rest) {
    const p = p0.clone();
    if (pre) p.applyMatrix4(pre);
    if (!d.identity) p.applyMatrix4(d.m[BONE_INDEX.Head]!);
    placed.set(name, p);
  }
  return ensureHairBones(rig, placed);
}

/** Template hair joint indices (HAIR_INDEX_BASE + k) → the skeleton indices the build appended them at. */
function remapHairJoints(g: THREE.BufferGeometry, index: Partial<Record<ExtraBoneName, number>>): void {
  const si = g.getAttribute('skinIndex') as THREE.BufferAttribute;
  for (let i = 0; i < si.count; i++) {
    for (let k = 0; k < 4; k++) {
      const j = si.getComponent(i, k);
      if (j < HAIR_INDEX_BASE) continue;
      const name = EXTRA_BONE_NAMES[j - HAIR_INDEX_BASE];
      const to = name ? index[name] : undefined;
      if (to === undefined) throw new Error(`hair joint index ${j} has no bone`);
      si.setComponent(i, k, to);
    }
  }
  si.needsUpdate = true;
}

/**
 * Grip sockets for the current rig, relative to the item's socket bone (bone-local = character axes at rest):
 * same placement + proportion deform as the item's geometry. See src/ik/grip.ts.
 */
function placeGrips(grips: readonly GripPoint[], socket: SocketId, rig: RigInfo, d: Deform, pre: THREE.Matrix4 | null): GripSocket[] {
  const bone = rig.sockets[socket].bone;
  const bi = BONE_NAMES.indexOf(bone);
  const rest = rig.bones[bone].getWorldPosition(new THREE.Vector3());
  return grips.map((g) => {
    const p = g.pos.clone();
    if (pre) p.applyMatrix4(pre);
    if (!d.identity) p.applyMatrix4(d.m[bi]!);
    return { name: g.name, bone: bi, offset: p.sub(rest).toArray() as [number, number, number] };
  });
}

/** True when the template ships a lighter `lod1` copy (docs/TRI-BUDGET.md §3.2). */
export function hasLod1(tpl: PartTemplate): boolean {
  return tpl.meshes.some((m) => m.lod === 1);
}

/** True when the template ships HI copies (`cb_lod = 'hi'`, SPEC Q77). */
export function hasHi(tpl: PartTemplate): boolean {
  return tpl.meshes.some((m) => m.lod === 'hi');
}

/** True when the template ships the copy a tier asks for (STD always). */
export function hasTier(tpl: PartTemplate, tier: QualityTier): boolean {
  return tier === 'hi' ? hasHi(tpl) : tier === 'lite' ? hasLod1(tpl) : true;
}

/** Tier a template builds at for a detail level (falls back to STD when the copy is missing). */
export function builtTier(tpl: PartTemplate, detail: DetailLevel | undefined): QualityTier {
  if (detail === 'hi' && hasHi(tpl)) return 'hi';
  if (detail === 'lod1' && hasLod1(tpl)) return 'lite';
  return 'std';
}

/**
 * Template meshes used for this build: hat variant by `config.hat`, then the tier:
 * - `detail: 'lod1'` and the part has lod1 copies → the lod1 copies only (as before);
 * - `detail: 'hi'` and the part has HI copies → the HI copies + every STD mesh whose key has no HI copy
 *   (e.g. eyes kept STD when only the skin was subdivided);
 * - otherwise STD (never dropped).
 */
export function templateMeshes(tpl: PartTemplate, ctx: Pick<PartContext, 'config' | 'detail'>): PartTemplate['meshes'] {
  const hatOn = ctx.config.hat.preset !== NONE;
  const vis = tpl.meshes.filter((m) => !(m.variant === 'hat' && !hatOn) && !(m.variant === 'nohat' && hatOn));
  const tier = builtTier(tpl, ctx.detail);
  if (tier === 'lite') return vis.filter((m) => m.lod === 1);
  if (tier === 'hi') {
    const hiKeys = new Set(tpl.meshes.filter((m) => m.lod === 'hi').map(keyOf));
    return vis.filter((m) => m.lod === 'hi' || (m.lod === undefined && !hiKeys.has(keyOf(m))));
  }
  return vis.filter((m) => m.lod === undefined);
}

/**
 * Triangles of `tpl` built at `tier` for this config (before body culling; hat variant and HI→STD per-mesh
 * fallback applied), or null when the part ships no copy of that tier (STD always has a count).
 */
export function tierTriangles(tpl: PartTemplate, ctx: Pick<PartContext, 'config'>, tier: QualityTier): number | null {
  if (!hasTier(tpl, tier)) return null;
  return templateMeshes(tpl, { config: ctx.config, detail: TIER_DETAIL[tier] })
    .reduce((n, m) => n + (m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute('position').count) / 3, 0);
}

/** Triangles of the lighter (`lod1`) build of `tpl` for this config (before body culling), or null. */
export function lod1Triangles(tpl: PartTemplate, ctx: Pick<PartContext, 'config'>): number | null {
  return tierTriangles(tpl, ctx, 'lite');
}

export { IDENTITY_PLACEMENT };
