import * as THREE from 'three';
import { BONE_INDEX, boneIdFromName, isFingerBone, type BoneId } from '../../rig/bones';
import { buildSkeleton, type RigDims, type RigInfo } from '../../rig/skeleton';
import { createDefaultConfig } from '../../config/defaults';
import { EXTRA_BONE_NAMES, HAIR_INDEX_BASE, extraBoneFromName, type ExtraBoneName } from '../../rig/hairBones';

/**
 * A v2 GLB part reduced to plain data: one entry per skinned mesh, geometry in CHARACTER space at the
 * default rig (as modelled in Blender), skin indices remapped to the builder skeleton (BONE_INDEX, by bone
 * name), morph targets kept (relative deltas) with their names.
 */
export interface PartMeshTemplate {
  name: string;
  /** Colour region from the material name: skin | main | accent | detail | hair | eye | face. */
  region: string;
  /** Authored colour (fallback for regions the selection doesn't override). */
  color: THREE.Color;
  /**
   * Baked tangent-space normal map (SPEC Q53b: relief only, never colour, so region recolouring keeps working)
   * + its scale, from the GLB material's normalTexture. Shared by every build (never disposed per build).
   */
  normalMap?: THREE.Texture;
  normalScale?: THREE.Vector2;
  /**
   * position, normal, skinIndex (builder bone indices), skinWeight, optional `_cover` (layer bits) and `uv`
   * (authored, face plate recomputed); morphAttributes.position/normal (relative). Never mutated; cloned per build.
   */
  geometry: THREE.BufferGeometry;
  /** Morph target names, index-aligned with geometry.morphAttributes.position. */
  morphNames: string[];
  /**
   * Mesh variant (Blender custom property `cb_variant`, glTF node extras): `hat` = only while a hat is worn
   * (e.g. under-hat hair), `nohat` = only without a hat; undefined = always.
   */
  variant?: MeshVariant;
  /**
   * Quality tier (SPEC Q77, docs/ARCHITECTURE.md "Quality tiers"; Blender custom property `cb_lod`):
   * `'hi'` = HI copy (subdivided cage, viewport default / HI export), `1` = LITE copy (docs/TRI-BUDGET.md §3.2,
   * used when the budget fitter downgrades the part), undefined (`cb_lod` absent / 0) = STD. Combines with `variant`.
   */
  lod?: MeshLod;
  /**
   * Tier pairing key (Blender custom property `cb_key`, else the mesh name without `.NNN` / `_x` / `_hi` /
   * `_lod1` suffixes, + the variant): a HI mesh replaces the STD mesh(es) with the same key; STD meshes without a
   * HI counterpart are kept in HI builds (e.g. eyes when only the body skin was subdivided). Set by
   * templateFromScene; hand-made templates may omit it (derived from name + variant).
   */
  key?: string;
}

/** `cb_lod` tag of a template mesh: `'hi'` = HI, `1` = LITE, undefined = STD. */
export type MeshLod = 'hi' | 1;

/** Parse a `cb_lod` extras value: 'hi' (any case) → 'hi'; 1 / '1' → 1; absent / 0 / anything else → STD. */
export function parseLod(v: unknown): MeshLod | undefined {
  if (typeof v === 'string' && v.trim().toLowerCase() === 'hi') return 'hi';
  return Number(v) === 1 ? 1 : undefined;
}

/** Pairing key of a template mesh (PartMeshTemplate.key, else derived). */
export const keyOf = (m: Pick<PartMeshTemplate, 'name' | 'variant' | 'key'>): string => m.key ?? meshKey(m.name, m.variant);

/** Tier pairing key of a mesh (see PartMeshTemplate.key). */
export function meshKey(name: string, variant: MeshVariant | undefined, cbKey?: unknown): string {
  const base = typeof cbKey === 'string' && cbKey ? cbKey : name.replace(/\.\d+$/, '').replace(/_x$/, '').replace(/_(hi|lod1)$/i, '');
  return `${variant ?? ''}|${base}`;
}

export type MeshVariant = 'hat' | 'nohat';

export interface PartTemplate {
  meshes: PartMeshTemplate[];
  /** Grip sockets (Q68c, docs/ARCHITECTURE.md "Grip sockets"): default-rig character-space points. */
  grips?: GripPoint[];
  /**
   * Hair bones (SPEC Q74, docs/ARCHITECTURE.md "Hair bones"): rest position (character space, default rig) of
   * every hair joint the part's skins reference. Mesh skin indices of these joints are
   * HAIR_INDEX_BASE + HAIR_BONE_NAMES.indexOf(name) until the build appends the bones to the skeleton.
   */
  hairBones?: Map<ExtraBoneName, THREE.Vector3>;
}

/** `cb_grip` = palm point of the holding hand; `cb_grip_L` / `cb_grip_R` = reach targets for that hand. */
export type GripName = 'cb_grip' | 'cb_grip_L' | 'cb_grip_R';
export interface GripPoint {
  name: GripName;
  /** Character space at the default rig (as authored). */
  pos: THREE.Vector3;
}

const GRIP_RE = /^cb_grip(_[LR])?$/;

/**
 * Grip sockets of a part scene: any node named `cb_grip`, `cb_grip_L`, `cb_grip_R` (Blender empties; a `.001`
 * suffix is ignored), or with extras `cb_grip` = true | 'L' | 'R'. World position of the node (scene = character
 * space at the default rig).
 */
export function readGrips(scene: THREE.Object3D): GripPoint[] {
  scene.updateMatrixWorld(true);
  const out: GripPoint[] = [];
  scene.traverse((o) => {
    const base = (((o.userData?.name as string | undefined) ?? o.name) || '').replace(/\.\d+$/, '');
    let name: GripName | null = GRIP_RE.test(base) ? (base as GripName) : null;
    const ex = o.userData?.cb_grip;
    if (!name && ex !== undefined && ex !== false) name = ex === 'L' ? 'cb_grip_L' : ex === 'R' ? 'cb_grip_R' : 'cb_grip';
    if (name) out.push({ name, pos: o.getWorldPosition(new THREE.Vector3()) });
  });
  return out;
}

/** Face plate placement (character space, default rig) for planar atlas UVs: x/y centre + square side. */
export interface FacePlateInfo {
  side: number;
  center: [number, number];
}

/** `eye` / `eye_hl` (catchlight) / `brow` / `mouth` / `tongue` / `blush` = 3D face (Q67/Q67b, rev10); `face` = the retiring 2D atlas plate. */
export const REGIONS = ['skin', 'main', 'accent', 'detail', 'hair', 'eye', 'brow', 'mouth', 'tongue', 'blush', 'eye_hl', 'face'] as const;

let defaultRig: RigInfo | null = null;
/** The rig the Blender parts were modelled against (default proportions). */
export function getDefaultRig(): RigInfo {
  defaultRig ??= buildSkeleton(createDefaultConfig().proportions);
  return defaultRig;
}

function regionOf(material: THREE.Material | undefined): string {
  const base = (material?.name ?? '').split('.')[0]!.toLowerCase();
  return (REGIONS as readonly string[]).includes(base) ? base : 'main';
}

const _m3 = new THREE.Matrix3();

/** Apply an affine matrix to positions, its normal matrix to normals and its linear part to morph deltas. */
function toCharacterSpace(g: THREE.BufferGeometry, m: THREE.Matrix4): void {
  if (m.equals(new THREE.Matrix4())) return;
  g.applyMatrix4(m); // position + normal
  const lin = m.clone().setPosition(0, 0, 0);
  _m3.getNormalMatrix(m);
  const v = new THREE.Vector3();
  for (const [key, list] of Object.entries(g.morphAttributes)) {
    for (const a of list) {
      for (let i = 0; i < a.count; i++) {
        v.fromBufferAttribute(a, i);
        if (key === 'normal') v.applyMatrix3(_m3);
        else v.applyMatrix4(lin);
        a.setXYZ(i, v.x, v.y, v.z);
      }
    }
  }
}

/**
 * Extract a PartTemplate from a loaded v2 glTF scene. Every mesh must be a SkinnedMesh whose joints are
 * builder bones (mixamorig* names) — throws otherwise.
 */
export function templateFromScene(scene: THREE.Object3D, label = 'part', facePlate?: FacePlateInfo): PartTemplate {
  scene.updateMatrixWorld(true);
  const meshes: PartMeshTemplate[] = [];
  const hairBones = new Map<ExtraBoneName, THREE.Vector3>();
  scene.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!(mesh as THREE.Mesh).isMesh) return;
    const name = (mesh.userData.name as string | undefined) ?? mesh.name;
    if (!mesh.isSkinnedMesh) throw new Error(`GLB part ${label}: mesh "${name}" is not skinned`);
    const remap = mesh.skeleton.bones.map((b, j) => {
      const id = boneIdFromName(b.name);
      if (id) return BONE_INDEX[id];
      const hair = extraBoneFromName(b.name);
      if (!hair) throw new Error(`GLB part ${label}: unknown joint "${b.name}"`);
      // bind pose of the joint in the geometry's character space (same space bindMatrix maps the vertices to);
      // only the position is kept: rig bones have identity rest rotation
      const bind = mesh.skeleton.boneInverses[j]!.clone().invert();
      const p = new THREE.Vector3().setFromMatrixPosition(bind);
      const prev = hairBones.get(hair);
      if (prev && prev.distanceTo(p) > 1e-4) throw new Error(`GLB part ${label}: joint "${hair}" bound at two positions`);
      hairBones.set(hair, p);
      return HAIR_INDEX_BASE + EXTRA_BONE_NAMES.indexOf(hair);
    });
    const src = mesh.geometry;
    const g = new THREE.BufferGeometry();
    for (const key of ['position', 'normal', 'uv', 'skinWeight', '_cover', '_vid', SRC_INDEX_ATTR]) {
      const a = src.getAttribute(key);
      if (a) g.setAttribute(key, (a as THREE.BufferAttribute).clone());
    }
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const si = src.getAttribute('skinIndex');
    if (!si || !g.getAttribute('skinWeight')) throw new Error(`GLB part ${label}: mesh "${name}" has no skin attributes`);
    const idx = new Uint16Array(si.count * 4);
    for (let i = 0; i < si.count; i++) {
      for (let k = 0; k < 4; k++) idx[i * 4 + k] = remap[si.getComponent(i, k)] ?? 0;
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
    if (src.index) g.setIndex(src.index.clone());
    const morphNames: string[] = [];
    const dict = mesh.morphTargetDictionary ?? {};
    const nameOf = Object.fromEntries(Object.entries(dict).map(([n, i]) => [i, n]));
    for (const key of ['position', 'normal'] as const) {
      const list = src.morphAttributes[key];
      if (!list?.length) continue;
      g.morphAttributes[key] = list.map((a, i) => {
        const c = (a as THREE.BufferAttribute).clone();
        c.name = nameOf[i] ?? String(i);
        if (key === 'position') morphNames[i] = c.name;
        return c;
      });
    }
    g.morphTargetsRelative = src.morphTargetsRelative;
    if (!g.morphTargetsRelative && g.morphAttributes.position) {
      throw new Error(`GLB part ${label}: absolute morph targets are not supported`);
    }
    toCharacterSpace(g, mesh.bindMatrix);
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial | undefined;
    const region = regionOf(mat);
    if (region === 'face') faceUVs(g, facePlate);
    const color = (mat?.color ?? new THREE.Color(0xcccccc)).clone();
    const normal = region !== 'face' && mat?.normalMap && g.getAttribute('uv')
      ? { normalMap: mat.normalMap, normalScale: (mat.normalScale ?? new THREE.Vector2(1, 1)).clone() }
      : {};
    // UVs are kept on every mesh (not only normal-mapped ones): the UV-checker view mode (Q66) shows them.
    const v = mesh.userData.cb_variant ?? mesh.parent?.userData?.cb_variant;
    const variant = v === 'hat' || v === 'nohat' ? (v as MeshVariant) : undefined;
    const lodTag = parseLod(mesh.userData.cb_lod ?? mesh.parent?.userData?.cb_lod);
    const lod = lodTag !== undefined ? { lod: lodTag } : {};
    if (lodTag === 'hi') hiCoverIds(g, mesh, label, name);
    else g.deleteAttribute(SRC_INDEX_ATTR);
    const key = meshKey(name, variant, mesh.userData.cb_key ?? mesh.parent?.userData?.cb_key);
    meshes.push({ name, region, color, geometry: g, morphNames, key, ...normal, ...(variant ? { variant } : {}), ...lod });
  });
  conformMouthHeadMorphs(meshes.filter((m) => m.lod !== 'hi'));
  const hiMouths = meshes.filter((m) => m.lod === 'hi' && m.region === 'mouth');
  if (hiMouths.length) {
    const body = meshes.find((m) => m.lod === 'hi' && isBodySkin(m)) ?? meshes.find((m) => m.lod === undefined && isBodySkin(m));
    if (body) conformMouthHeadMorphs([body, ...hiMouths]);
  }
  const grips = readGrips(scene);
  return { meshes, ...(grips.length ? { grips } : {}), ...(hairBones.size ? { hairBones } : {}) };
}

/** glTF vertex attribute `_CB_SRC_INDEX` (GLTFLoader lower-cases custom attributes). */
export const SRC_INDEX_ATTR = '_cb_src_index';

/**
 * Cover ids of a HI mesh (docs/ARCHITECTURE.md "Quality tiers"): the body's cover culling works on `_vid` = STD body
 * vertex id (the id space of the manifest `coverBody` lists). A HI body vertex carries the STD vertex id it derives from
 * (`cb_src_index`): per-vertex attribute `_CB_SRC_INDEX`, or an extras array `cb_src_index` (mesh node, mesh or
 * primitive extras; glTF vertex order), or `_vid` directly. Written to `_vid` so `cullCovered` needs no HI path.
 * Negative ids = never hidden. A HI mesh with none of these simply isn't culled.
 */
function hiCoverIds(g: THREE.BufferGeometry, mesh: THREE.Mesh, label: string, name: string): void {
  const n = g.getAttribute('position').count;
  const attr = g.getAttribute(SRC_INDEX_ATTR);
  const extras = (mesh.userData.cb_src_index ?? mesh.parent?.userData?.cb_src_index ?? mesh.geometry.userData?.cb_src_index) as unknown;
  let ids: ArrayLike<number> | null = null;
  if (attr) {
    ids = Array.from({ length: attr.count }, (_, i) => attr.getX(i));
  } else if (Array.isArray(extras) || ArrayBuffer.isView(extras)) {
    ids = extras as ArrayLike<number>;
  }
  g.deleteAttribute(SRC_INDEX_ATTR);
  if (!ids) return; // `_vid` authored directly (or no cover contract on this mesh)
  if (ids.length !== n) throw new Error(`GLB part ${label}: HI mesh "${name}" cb_src_index has ${ids.length} entries for ${n} vertices`);
  const vid = new Float32Array(n);
  for (let i = 0; i < n; i++) vid[i] = Math.round(Number(ids[i]));
  g.setAttribute('_vid', new THREE.BufferAttribute(vid, 1));
}

/**
 * The 3D-face mouth is a thin strip floating ~1 mm in front of the lips, so its head-shape morphs must keep it in
 * front of the skin. The rev11 export's `head_square` key on the mouth lags the skin by up to ~2 mm (the mouth sinks
 * into a square head and disappears). Depth-only correction per mouth `head_*` key: keep the authored x/y delta, and
 * set the z delta so the vertex keeps its rest gap to the skin (measured along the view ray, at least MOUTH_GAP) on
 * the fully morphed body. Other mouth morphs (jaw, smile, …) are untouched. Guarded by src/face/mouthVisible.test.ts.
 */
const MOUTH_GAP = 0.0006;

const isBodySkin = (m: PartMeshTemplate) => m.region === 'skin' && (m.name === 'body' || keyOf(m) === '|body');

function conformMouthHeadMorphs(meshes: PartMeshTemplate[]): void {
  const body = meshes.find((m) => isBodySkin(m) && m.lod === undefined) ?? meshes.find(isBodySkin);
  if (!body?.geometry.index) return;
  const bPos = body.geometry.getAttribute('position');
  const bIdx = body.geometry.index;
  const rc = new THREE.Raycaster();
  const down = new THREE.Vector3(0, 0, -1);
  const v = new THREE.Vector3();
  for (const mouth of meshes.filter((m) => m.region === 'mouth')) {
    const keys = mouth.morphNames
      .map((n, i) => [n, i, body.morphNames.indexOf(n)] as const)
      .filter(([n, , bi]) => n.startsWith('head_') && bi >= 0);
    if (!keys.length) continue;
    const mPos = mouth.geometry.getAttribute('position');
    mouth.geometry.computeBoundingBox();
    const box = mouth.geometry.boundingBox!.clone().expandByScalar(0.04);
    // body triangles near the mouth (rest), as index triples
    const tris: number[] = [];
    for (let t = 0; t < bIdx.count; t += 3) {
      const a = bIdx.getX(t), b = bIdx.getX(t + 1), c = bIdx.getX(t + 2);
      if ([a, b, c].some((j) => box.containsPoint(v.fromBufferAttribute(bPos, j)))) tris.push(a, b, c);
    }
    const surface = (delta: THREE.BufferAttribute | null) => {
      const arr = new Float32Array(tris.length * 3);
      tris.forEach((j, k) => {
        arr[k * 3] = bPos.getX(j) + (delta?.getX(j) ?? 0);
        arr[k * 3 + 1] = bPos.getY(j) + (delta?.getY(j) ?? 0);
        arr[k * 3 + 2] = bPos.getZ(j) + (delta?.getZ(j) ?? 0);
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    };
    const skinZ = (m: THREE.Mesh, x: number, y: number): number | null => {
      rc.set(new THREE.Vector3(x, y, 10), down);
      return rc.intersectObject(m)[0]?.point.z ?? null;
    };
    const rest = surface(null);
    const gap0 = Array.from({ length: mPos.count }, (_, i) => {
      const z = skinZ(rest, mPos.getX(i), mPos.getY(i));
      return z === null ? null : Math.max(MOUTH_GAP, mPos.getZ(i) - z);
    });
    for (const [, mi, bi] of keys) {
      const dst = mouth.geometry.morphAttributes.position![mi] as THREE.BufferAttribute;
      const morphed = surface(body.geometry.morphAttributes.position![bi] as THREE.BufferAttribute);
      for (let i = 0; i < mPos.count; i++) {
        const g0 = gap0[i];
        if (g0 == null) continue;
        const x = mPos.getX(i) + dst.getX(i), y = mPos.getY(i) + dst.getY(i);
        const z = skinZ(morphed, x, y);
        if (z !== null) dst.setZ(i, z + g0 - mPos.getZ(i));
      }
      dst.needsUpdate = true;
    }
  }
}

/**
 * Face plate UVs: planar projection of the square plate (front view) so one face-atlas cell maps onto it,
 * whatever the atlas grid is (the face material selects the cell). Computed here rather than trusted from
 * Blender to avoid any UV-convention mismatch. Without placement info the plate's x/y bounds are used.
 */
function faceUVs(g: THREE.BufferGeometry, plate?: FacePlateInfo): void {
  const pos = g.getAttribute('position');
  let side: number, cx: number, cy: number;
  if (plate) {
    side = plate.side;
    [cx, cy] = plate.center;
  } else {
    g.computeBoundingBox();
    const b = g.boundingBox!;
    side = Math.max(b.max.x - b.min.x, b.max.y - b.min.y);
    cx = (b.min.x + b.max.x) / 2;
    cy = (b.min.y + b.max.y) / 2;
  }
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (pos.getX(i) - cx) / side + 0.5;
    uv[i * 2 + 1] = (pos.getY(i) - cy) / side + 0.5;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/**
 * Per-bone scale (in bone-local axes = character axes) mapping default dims to the current dims; with the
 * moved joints this is the proportion deformation each bone applies to the vertices it weights.
 */
export function boneScale(bone: BoneId, d: RigDims, d0: RigDims): THREE.Vector3 {
  const r = (k: keyof RigDims) => d[k] / d0[k];
  const widthK = 1 + (r('torsoWidth') / r('scale') - 1) * 0.5; // bodyWidth, softened for limbs
  const limb = r('limbRadius') * widthK;
  if (isFingerBone(bone)) return new THREE.Vector3(r('handSize'), r('handSize'), r('handSize'));
  switch (bone) {
    case 'Head':
      return new THREE.Vector3(r('headWidth'), r('headHeight'), r('headDepth'));
    case 'Neck':
      return new THREE.Vector3(limb, r('neckLength') * 0.5 + r('scale') * 0.5, limb);
    case 'Hips': case 'Spine': case 'Spine1': case 'Spine2':
    case 'LeftShoulder': case 'RightShoulder':
      return new THREE.Vector3(r('torsoWidth'), r('torsoHeight'), r('torsoDepth'));
    case 'LeftArm': case 'RightArm':
      return new THREE.Vector3(r('upperArm'), limb, limb);
    case 'LeftForeArm': case 'RightForeArm':
      return new THREE.Vector3(r('foreArm'), limb, limb);
    case 'LeftHand': case 'RightHand':
      return new THREE.Vector3(r('handSize'), r('handSize'), r('handSize'));
    case 'LeftUpLeg': case 'RightUpLeg':
      return new THREE.Vector3(limb, r('upperLeg'), limb);
    case 'LeftLeg': case 'RightLeg':
      return new THREE.Vector3(limb, r('lowerLeg'), limb);
    default: // feet / toes
      return new THREE.Vector3(r('footWidth'), r('ankleHeight'), r('footLength'));
  }
}
