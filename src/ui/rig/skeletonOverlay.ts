/**
 * Rig view skeleton overlay (SPEC Q78): every bone of the character skeleton drawn over the model (always on top),
 * following animation — Mixamo body, fingers, hair bones (Q74) and face bones (Jaw / LeftEye / RightEye). One line
 * per bone → parent bone, one dot per joint, coloured by group. No WebGL needed to build / update (tests run in Node).
 */
import * as THREE from 'three';
import { boneIdFromName, isFingerBone } from '../../rig/bones';
import { extraBoneFromName, isFaceBoneName } from '../../rig/hairBones';

export type BoneGroup = 'body' | 'finger' | 'hair' | 'face';

export const BONE_GROUP_COLOR: Record<BoneGroup, string> = {
  body: '#ffd166', finger: '#06d6a0', hair: '#ef476f', face: '#4cc9f0',
};

export function boneGroup(name: string): BoneGroup {
  const extra = extraBoneFromName(name);
  if (extra) return isFaceBoneName(extra) ? 'face' : 'hair';
  const id = boneIdFromName(name);
  return id && isFingerBone(id) ? 'finger' : 'body';
}

export interface RigSegment {
  /** Skeleton bone index of the child joint. */
  child: number;
  /** Skeleton bone index of its parent joint (a bone of the same skeleton). */
  parent: number;
  group: BoneGroup;
}

/** Bone → parent-bone segments of a skeleton (roots have none). Group = the child's. */
export function rigSegments(skeleton: THREE.Skeleton): RigSegment[] {
  const index = new Map(skeleton.bones.map((b, i) => [b, i]));
  const out: RigSegment[] = [];
  skeleton.bones.forEach((b, i) => {
    const p = b.parent ? index.get(b.parent as THREE.Bone) : undefined;
    if (p !== undefined) out.push({ child: i, parent: p, group: boneGroup(b.name) });
  });
  return out;
}

const _v = new THREE.Vector3();

/**
 * Lines + joint dots for a skeleton. Call `update()` each frame after posing (reads bone world matrices, so the
 * overlay should be added to the scene root / an identity-transformed parent).
 */
export class SkeletonOverlay {
  readonly object = new THREE.Group();
  readonly segments: RigSegment[];
  private readonly lines: THREE.LineSegments;
  private readonly points: THREE.Points;

  constructor(readonly skeleton: THREE.Skeleton) {
    this.object.name = 'cbRigOverlay';
    this.object.userData.cbViewOverlay = true;
    this.segments = rigSegments(skeleton);
    const color = (g: BoneGroup) => new THREE.Color(BONE_GROUP_COLOR[g]);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.segments.length * 6), 3));
    const lc = new Float32Array(this.segments.length * 6);
    this.segments.forEach((s, i) => {
      const c = color(s.group);
      for (let k = 0; k < 2; k++) c.toArray(lc, i * 6 + k * 3);
    });
    lineGeo.setAttribute('color', new THREE.BufferAttribute(lc, 3));
    const common = { vertexColors: true, depthTest: false, depthWrite: false, transparent: true, toneMapped: false } as const;
    this.lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ ...common, opacity: 0.9 }));
    const n = skeleton.bones.length;
    const ptGeo = new THREE.BufferGeometry();
    ptGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const pc = new Float32Array(n * 3);
    skeleton.bones.forEach((b, i) => color(boneGroup(b.name)).toArray(pc, i * 3));
    ptGeo.setAttribute('color', new THREE.BufferAttribute(pc, 3));
    this.points = new THREE.Points(ptGeo, new THREE.PointsMaterial({ ...common, size: 6, sizeAttenuation: false }));
    for (const o of [this.lines, this.points]) {
      o.renderOrder = 999;
      o.frustumCulled = false;
      this.object.add(o);
    }
    this.update();
  }

  /** Joint world position of bone `i` as drawn. */
  joint(i: number, out = new THREE.Vector3()): THREE.Vector3 {
    const a = this.points.geometry.getAttribute('position');
    return out.fromBufferAttribute(a, i);
  }

  update(): void {
    const bones = this.skeleton.bones;
    bones[0]?.updateWorldMatrix(true, true);
    const pts = this.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    bones.forEach((b, i) => {
      _v.setFromMatrixPosition(b.matrixWorld);
      pts.setXYZ(i, _v.x, _v.y, _v.z);
    });
    pts.needsUpdate = true;
    const lp = this.lines.geometry.getAttribute('position') as THREE.BufferAttribute;
    this.segments.forEach((s, i) => {
      lp.setXYZ(i * 2, pts.getX(s.parent), pts.getY(s.parent), pts.getZ(s.parent));
      lp.setXYZ(i * 2 + 1, pts.getX(s.child), pts.getY(s.child), pts.getZ(s.child));
    });
    lp.needsUpdate = true;
  }

  dispose(): void {
    for (const o of [this.lines, this.points]) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }
}
