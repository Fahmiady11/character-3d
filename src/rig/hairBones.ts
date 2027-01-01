/**
 * Hair bones (SPEC Q74, docs/ARCHITECTURE.md "Hair bones"): optional extra joints a hair part GLB may carry for
 * its dangling parts (twin-tails, pigtails, bangs). They are NOT part of the fixed 52-bone humanoid rig: the
 * builder appends the ones a build uses to the character skeleton (after the 52 rig bones), parented along the
 * fixed chains below (rooted at Head), with identity rest rotation like every rig bone. Without hair bones the
 * skeleton is unchanged.
 */
import * as THREE from 'three';
import type { RigInfo } from './skeleton';

/** Exact joint names (no `mixamorig` prefix). Chains: TailL, TailR, Pony (3 bones each), Bang (2 bones). */
export const HAIR_BONE_NAMES = [
  'Hair_TailL_01', 'Hair_TailL_02', 'Hair_TailL_03',
  'Hair_TailR_01', 'Hair_TailR_02', 'Hair_TailR_03',
  'Hair_Bang_01', 'Hair_Bang_02',
  'Hair_Pony_01', 'Hair_Pony_02', 'Hair_Pony_03',
] as const;
export type HairBoneName = (typeof HAIR_BONE_NAMES)[number];

/** Parent of each hair bone (`Head` = the rig's mixamorigHead). */
export const HAIR_BONE_PARENT: Record<HairBoneName, HairBoneName | 'Head'> = {
  Hair_TailL_01: 'Head', Hair_TailL_02: 'Hair_TailL_01', Hair_TailL_03: 'Hair_TailL_02',
  Hair_TailR_01: 'Head', Hair_TailR_02: 'Hair_TailR_01', Hair_TailR_03: 'Hair_TailR_02',
  Hair_Bang_01: 'Head', Hair_Bang_02: 'Hair_Bang_01',
  Hair_Pony_01: 'Head', Hair_Pony_02: 'Hair_Pony_01', Hair_Pony_03: 'Hair_Pony_02',
};

/** Simulated chains (root → tip). */
export const HAIR_CHAINS = {
  TailL: ['Hair_TailL_01', 'Hair_TailL_02', 'Hair_TailL_03'],
  TailR: ['Hair_TailR_01', 'Hair_TailR_02', 'Hair_TailR_03'],
  Bang: ['Hair_Bang_01', 'Hair_Bang_02'],
  Pony: ['Hair_Pony_01', 'Hair_Pony_02', 'Hair_Pony_03'],
} as const satisfies Record<string, readonly HairBoneName[]>;
export type HairChainId = keyof typeof HAIR_CHAINS;

/**
 * Face joints (SPEC Q78, docs/ARCHITECTURE.md "Face bones"): `Jaw` (mouth opening, lower teeth/tongue), `LeftEye` /
 * `RightEye` (gaze; character's left = +X), all children of Head. Same mechanism as hair bones (optional, appended
 * after the 52 rig bones when a part's skins use them, identity rest rotation, deformed with the Head) but never
 * simulated by the hair spring. A `mixamorig` prefix on the GLB joint name is tolerated.
 */
export const FACE_BONE_NAMES = ['Jaw', 'LeftEye', 'RightEye'] as const;
export type FaceBoneName = (typeof FACE_BONE_NAMES)[number];

/** Every optional joint a part GLB may carry: hair bones first (their template indices are unchanged), then face bones. */
export const EXTRA_BONE_NAMES = [...HAIR_BONE_NAMES, ...FACE_BONE_NAMES] as const;
export type ExtraBoneName = HairBoneName | FaceBoneName;

export const EXTRA_BONE_PARENT: Record<ExtraBoneName, ExtraBoneName | 'Head'> = {
  ...HAIR_BONE_PARENT, Jaw: 'Head', LeftEye: 'Head', RightEye: 'Head',
};

export function isFaceBoneName(name: string): name is FaceBoneName {
  return (FACE_BONE_NAMES as readonly string[]).includes(name);
}

/** Optional joint name from a GLB node name (`.001` suffix ignored; `mixamorig` prefix ok for face bones); else null. */
export function extraBoneFromName(name: string): ExtraBoneName | null {
  const base = name.replace(/\.\d+$/, '');
  if (isHairBoneName(base)) return base;
  const face = base.replace(/^mixamorig:?/, '');
  return isFaceBoneName(face) ? face : null;
}

/**
 * Skin indices of hair joints inside a PartTemplate (before the build appends the bones to the skeleton):
 * HAIR_INDEX_BASE + position in HAIR_BONE_NAMES. HAIR_INDEX_BASE = the 52 rig bones.
 */
export const HAIR_INDEX_BASE = 52;

export function isHairBoneName(name: string): name is HairBoneName {
  return (HAIR_BONE_NAMES as readonly string[]).includes(name);
}

/** Hair joint name from a GLB node name (a Blender `.001` suffix is ignored); null if not a hair joint. */
export function hairBoneFromName(name: string): HairBoneName | null {
  const base = name.replace(/\.\d+$/, '');
  return isHairBoneName(base) ? base : null;
}

/** Hair + face bones of a built rig (only the ones the equipped parts use). */
export interface HairBones {
  bones: Partial<Record<ExtraBoneName, THREE.Bone>>;
  /** Skeleton index of each extra bone. */
  index: Partial<Record<ExtraBoneName, number>>;
}

/** Rest data of one hair bone: local offset from its parent (identity rest rotation). Plain data (export bake). */
export interface HairBoneSpec {
  name: HairBoneName;
  parent: HairBoneName | 'Head';
  offset: [number, number, number];
}

/** Nearest present ancestor along the contract chain (a missing middle bone re-parents its child), else Head. */
function presentParent(name: ExtraBoneName, present: (n: ExtraBoneName) => boolean): ExtraBoneName | 'Head' {
  let p = EXTRA_BONE_PARENT[name];
  while (p !== 'Head' && !present(p)) p = EXTRA_BONE_PARENT[p];
  return p;
}

/**
 * Append hair bones to `rig` IN PLACE (idempotent per name: a bone already present keeps its rest). `rest` =
 * character-space rest position of each bone for this rig. The skeleton object is kept (meshes already bound to
 * it stay valid); its matrices/texture are re-allocated. Returns the skeleton index of every requested bone.
 */
export function ensureHairBones(rig: RigInfo, rest: ReadonlyMap<ExtraBoneName, THREE.Vector3>): Partial<Record<ExtraBoneName, number>> {
  rig.hair ??= { bones: {}, index: {} };
  const hair = rig.hair;
  const sk = rig.skeleton;
  const added: THREE.Bone[] = [];
  const wanted = (n: ExtraBoneName) => !!hair.bones[n] || rest.has(n);
  const worldRest = (n: ExtraBoneName | 'Head') => (n === 'Head'
    ? rig.bones.Head.getWorldPosition(new THREE.Vector3())
    : hair.bones[n]!.getWorldPosition(new THREE.Vector3()));
  rig.root.updateMatrixWorld(true);
  for (const name of EXTRA_BONE_NAMES) { // parent-before-child
    if (hair.bones[name] || !rest.has(name)) continue;
    const parentName = presentParent(name, wanted);
    const parent = parentName === 'Head' ? rig.bones.Head : hair.bones[parentName]!;
    const b = new THREE.Bone();
    b.name = name;
    b.position.copy(rest.get(name)!).sub(worldRest(parentName));
    parent.add(b);
    b.updateMatrixWorld(true);
    hair.bones[name] = b;
    hair.index[name] = sk.bones.length + added.length;
    added.push(b);
  }
  if (added.length) {
    for (const b of added) {
      sk.bones.push(b);
      // rest = identity rotation: the inverse bind matrix is the inverse translation (skeleton.pose() restores it)
      const p = b.getWorldPosition(new THREE.Vector3());
      sk.boneInverses.push(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
    }
    sk.boneTexture?.dispose();
    sk.boneTexture = null;
    sk.init();
  }
  const out: Partial<Record<ExtraBoneName, number>> = {};
  for (const n of rest.keys()) out[n] = hair.index[n];
  return out;
}

/** Rest specs of a rig's hair bones (parent-before-child), for re-creating them on another rig (export bake). */
export function hairSpecOf(rig: Pick<RigInfo, 'hair'>): HairBoneSpec[] {
  const bones = rig.hair?.bones ?? {};
  return HAIR_BONE_NAMES.filter((n) => bones[n]).map((n) => {
    const b = bones[n]!;
    const parent = b.parent?.name && isHairBoneName(b.parent.name) ? b.parent.name : 'Head';
    // hair bones are only ever rotated (spring, baked clips), never translated: position = rest offset
    return { name: n, parent, offset: b.position.toArray() as [number, number, number] };
  });
}

/** Re-create hair bones from specs on a (fresh) rig, e.g. the bake rig of the export. */
export function addHairBones(rig: RigInfo, specs: readonly HairBoneSpec[]): void {
  rig.root.updateMatrixWorld(true);
  const rest = new Map<HairBoneName, THREE.Vector3>();
  for (const s of specs) {
    const parentPos = s.parent === 'Head'
      ? rig.bones.Head.getWorldPosition(new THREE.Vector3())
      : rest.get(s.parent)!.clone();
    rest.set(s.name, parentPos.add(new THREE.Vector3(...s.offset)));
  }
  ensureHairBones(rig, rest);
}
