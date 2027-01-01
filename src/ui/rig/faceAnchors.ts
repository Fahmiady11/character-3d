/**
 * Rig view face control anchors (SPEC Q78): where each control box sits on the face, in REST character space
 * (bind pose), from the real feature meshes of the build — eye / brow / mouth region centroids (split by side) —
 * so boxes sit on the features whatever head shape / proportions. Controls whose feature mesh is missing fall back
 * to face-socket-relative fractions of the head (`FaceControl.at`, pulled onto the socket plane). At runtime the
 * rest point is carried by the Head bone's skinning matrix (boneMatrixWorld × boneInverse), so it follows the head.
 */
import * as THREE from 'three';
import { FACE_CONTROLS, type FaceControl } from '../../face/rigControls';
import type { RigInfo } from '../../rig/skeleton';

/** Small lift off the surface (m) so a box centre is in front of the feature, not inside it. */
export const ANCHOR_LIFT = 0.004;

interface Cloud { sum: THREE.Vector3; n: number; min: THREE.Vector3; max: THREE.Vector3 }

const cloud = (): Cloud => ({ sum: new THREE.Vector3(), n: 0, min: new THREE.Vector3(Infinity, Infinity, Infinity), max: new THREE.Vector3(-Infinity, -Infinity, -Infinity) });
const add = (c: Cloud, v: THREE.Vector3) => { c.sum.add(v); c.n++; c.min.min(v); c.max.max(v); };
const centre = (c: Cloud) => c.sum.clone().divideScalar(c.n);

/** Rest-space vertex clouds of the face regions (bind matrix = identity for builder meshes). */
function regionClouds(meshes: readonly THREE.Object3D[]) {
  const out = { eyeL: cloud(), eyeR: cloud(), browL: cloud(), browR: cloud(), mouth: cloud() };
  const v = new THREE.Vector3();
  for (const o of meshes) {
    const m = o as THREE.Mesh;
    const region = m.userData?.region as string | undefined;
    if (!m.isMesh || !region || !['eye', 'brow', 'mouth'].includes(region)) continue;
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      if (region === 'mouth') add(out.mouth, v);
      else if (region === 'eye') add(v.x >= 0 ? out.eyeL : out.eyeR, v);
      else add(v.x >= 0 ? out.browL : out.browR, v);
    }
  }
  return out;
}

/**
 * Rest-space anchor of every FACE_CONTROLS entry (keyed by control id). Uses the feature meshes when present, else the
 * socket fallback. Only rest data is read (mesh geometry + inverse bind matrices), so the rig may be posed.
 */
export function faceAnchors(meshes: readonly THREE.Object3D[], rig: RigInfo): Record<string, THREE.Vector3> {
  const r = regionClouds(meshes);
  const out: Record<string, THREE.Vector3> = {};
  const hi = rig.sockets.face.boneIndex;
  const restHead = (rig.skeleton.boneInverses[hi] ?? new THREE.Matrix4()).clone().invert();
  const fb = (c: FaceControl) => {
    const d = rig.dims;
    return new THREE.Vector3(c.at[0] * d.headWidth, c.at[1] * d.headHeight, ANCHOR_LIFT).applyMatrix4(rig.sockets.face.matrix).applyMatrix4(restHead);
  };
  for (const c of FACE_CONTROLS) out[c.id] = fb(c);
  const lift = (v: THREE.Vector3, z: number) => v.setZ(z + ANCHOR_LIFT);
  const hasEyes = r.eyeL.n > 0 && r.eyeR.n > 0;
  if (hasEyes) {
    const eL = centre(r.eyeL), eR = centre(r.eyeR);
    const wL = r.eyeL.max.x - r.eyeL.min.x, wR = r.eyeR.max.x - r.eyeR.min.x;
    const front = Math.max(r.eyeL.max.z, r.eyeR.max.z);
    out.gaze = lift(eL.clone().add(eR).multiplyScalar(0.5), front);
    out.lid_L = lift(eL.clone().setX(r.eyeL.max.x + wL * 0.35), r.eyeL.max.z - wL * 0.2);
    out.lid_R = lift(eR.clone().setX(r.eyeR.min.x - wR * 0.35), r.eyeR.max.z - wR * 0.2);
  }
  if (r.browL.n && r.browR.n) {
    out.brow_L = lift(centre(r.browL).setX(r.browL.min.x + (r.browL.max.x - r.browL.min.x) * 0.7), r.browL.max.z);
    out.brow_R = lift(centre(r.browR).setX(r.browR.max.x - (r.browR.max.x - r.browR.min.x) * 0.7), r.browR.max.z);
    out.brow_in = lift(centre(r.browL).add(centre(r.browR)).multiplyScalar(0.5).setX(0), Math.max(r.browL.max.z, r.browR.max.z));
  } else if (hasEyes) { // no brow meshes (brows: none / not loaded): just above the eyes
    const up = (r.eyeL.max.y - r.eyeL.min.y) * 0.9;
    out.brow_L = lift(centre(r.eyeL).setY(r.eyeL.max.y + up), r.eyeL.max.z);
    out.brow_R = lift(centre(r.eyeR).setY(r.eyeR.max.y + up), r.eyeR.max.z);
    out.brow_in = lift(new THREE.Vector3(0, Math.max(r.eyeL.max.y, r.eyeR.max.y) + up, 0), Math.max(r.eyeL.max.z, r.eyeR.max.z));
  }
  if (r.mouth.n) {
    const m = centre(r.mouth);
    const w = r.mouth.max.x - r.mouth.min.x;
    const h = Math.max(r.mouth.max.y - r.mouth.min.y, w * 0.2);
    const z = r.mouth.max.z;
    out.mouth = lift(m.clone(), z);
    out.mouth_L = lift(m.clone().setX(r.mouth.max.x + w * 0.1), z - w * 0.15);
    out.mouth_R = lift(m.clone().setX(r.mouth.min.x - w * 0.1), z - w * 0.15);
    out.lip_up = lift(m.clone().setY(r.mouth.max.y + h * 0.6), z);
    out.lip_low = lift(m.clone().setY(r.mouth.min.y - h * 0.6), z);
    if (hasEyes) {
      const eyeY = (centre(r.eyeL).y + centre(r.eyeR).y) / 2;
      const gap = eyeY - m.y;
      out.jaw = lift(m.clone().setY(m.y - gap * 0.55), z - gap * 0.2);
      out.nose = lift(m.clone().setY(m.y + gap * 0.5), z + gap * 0.05);
      const ex = (r.eyeL.max.x + Math.abs(r.eyeR.min.x)) / 2;
      out.cheek_L = lift(new THREE.Vector3(ex * 0.95, m.y + gap * 0.45, 0), z - gap * 0.35);
      out.cheek_R = lift(new THREE.Vector3(-ex * 0.95, m.y + gap * 0.45, 0), z - gap * 0.35);
    }
  }
  return out;
}

const _m = new THREE.Matrix4();

/** Head skinning matrix (current bone world × inverse bind): maps a rest point to where the head carries it now. */
export function headSkinMatrix(skeleton: THREE.Skeleton, headIndex: number, out = new THREE.Matrix4()): THREE.Matrix4 {
  const head = skeleton.bones[headIndex]!;
  head.updateWorldMatrix(true, false);
  return out.multiplyMatrices(head.matrixWorld, skeleton.boneInverses[headIndex] ?? _m.identity());
}

/**
 * True when a point on the face is visible from the camera: the head's forward axis (rest +Z carried by the head)
 * points towards the camera enough (cos > minCos). Used to hide boxes when the face turns away.
 */
export function facesCamera(skin: THREE.Matrix4, point: THREE.Vector3, camera: THREE.Vector3, minCos = 0.05): boolean {
  const fwd = new THREE.Vector3(0, 0, 1).transformDirection(skin);
  return fwd.dot(camera.clone().sub(point).normalize()) > minCos;
}
