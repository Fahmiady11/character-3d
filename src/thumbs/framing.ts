import * as THREE from 'three';
import type { BuiltCharacter } from '../build/buildCharacter';
import type { BoneId } from '../rig/bones';
import type { Region } from './keys';

/** Slots whose meshes are unioned into a region's box so the option is never cropped. */
const REGION_MESH_SLOTS: Record<Region, readonly string[]> = {
  head: ['hair', 'hat', 'glasses'],
  torso: ['top', 'outer'],
  back: ['top', 'outer', 'back'],
  legs: ['bottom'],
  feet: ['shoes'],
  hand: ['handheld'], // not 'hands': both hands would pull the frame off the socket hand
  body: [],
};

const _v = new THREE.Vector3();
const _box = new THREE.Box3();

function bonePos(built: BuiltCharacter, id: BoneId, out = new THREE.Vector3()): THREE.Vector3 {
  return built.rig.bones[id].getWorldPosition(out);
}

/** World-space box of a skinned mesh in its current pose. */
export function skinnedWorldBox(mesh: THREE.Mesh, out = new THREE.Box3()): THREE.Box3 {
  const sm = mesh as THREE.SkinnedMesh;
  if (sm.isSkinnedMesh) {
    sm.computeBoundingBox();
    out.copy(sm.boundingBox!);
  } else {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    out.copy(mesh.geometry.boundingBox!);
  }
  return out.applyMatrix4(mesh.matrixWorld);
}

/**
 * Box to frame for `region`, from rig bone/socket positions (stable across presets), then
 * grown to include the region's own meshes (capped so a huge prop can't zoom out to nothing).
 * Expects `built.root.updateMatrixWorld(true)` to have run for the current pose.
 */
export function frameBox(built: BuiltCharacter, region: Region, handSocket: 'hand_L' | 'hand_R' = 'hand_R'): THREE.Box3 {
  const d = built.rig.dims;
  const box = new THREE.Box3();
  const add = (p: THREE.Vector3, rx: number, ry: number, rz: number) => {
    box.expandByPoint(_v.set(p.x - rx, p.y - ry, p.z - rz));
    box.expandByPoint(_v.set(p.x + rx, p.y + ry, p.z + rz));
  };

  switch (region) {
    case 'head': {
      const h = bonePos(built, 'Head');
      const c = h.clone().add(new THREE.Vector3(0, d.headHeight * 0.5, 0));
      add(c, d.headWidth * 0.56, d.headHeight * 0.58, d.headDepth * 0.56);
      break;
    }
    case 'torso':
    case 'back': {
      add(bonePos(built, 'Hips'), d.torsoWidth * 0.75, d.limbRadius * 1.5, d.torsoDepth * 0.6);
      add(bonePos(built, 'Neck'), d.torsoWidth * 0.75, d.neckLength * 2, d.torsoDepth * 0.6);
      break;
    }
    case 'legs': {
      add(bonePos(built, 'Hips'), d.hipWidth + d.limbRadius * 2.5, d.limbRadius * 2, d.limbRadius * 2);
      for (const f of ['LeftFoot', 'RightFoot'] as const) add(bonePos(built, f), d.limbRadius * 2, d.ankleHeight, d.footLength * 0.6);
      break;
    }
    case 'feet': {
      for (const f of ['LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'] as const) {
        add(bonePos(built, f), d.footWidth * 0.8, d.ankleHeight * 1.6, d.footLength * 0.45);
      }
      break;
    }
    case 'hand': {
      const s = built.rig.sockets[handSocket];
      const bone = built.skeleton.bones[s.boneIndex]!;
      const p = new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().multiplyMatrices(bone.matrixWorld, s.matrix));
      // Centre between wrist and grip point so both the hand and the prop's base show.
      const c = bone.getWorldPosition(new THREE.Vector3()).lerp(p, 0.5);
      add(c, d.handSize * 1.7, d.handSize * 1.7, d.handSize * 1.7);
      break;
    }
    case 'body': {
      for (const m of built.meshes) box.union(skinnedWorldBox(m, _box));
      if (box.isEmpty()) add(new THREE.Vector3(0, d.totalHeight / 2, 0), 0.3, d.totalHeight / 2, 0.3);
      return box;
    }
  }

  const base = box.clone();
  const baseSize = base.getSize(new THREE.Vector3());
  const slots = REGION_MESH_SLOTS[region];
  for (const m of built.meshes) {
    if (!slots.includes(m.userData.slot as string)) continue;
    box.union(skinnedWorldBox(m, _box));
  }
  // Cap growth at 2.2x the bone-based size on each axis (around the bone box centre).
  const c = base.getCenter(new THREE.Vector3());
  const maxHalf = baseSize.clone().multiplyScalar(1.1);
  box.min.max(c.clone().sub(maxHalf));
  box.max.min(c.clone().add(maxHalf));
  return box;
}

export interface CameraFrame {
  position: THREE.Vector3;
  target: THREE.Vector3;
  near: number;
  far: number;
}

const FRONT = new THREE.Vector3(0.42, 0.22, 1).normalize();
const BACK = new THREE.Vector3(-0.42, 0.22, -1).normalize();
const HAND = new THREE.Vector3(0.15, 0.25, 1).normalize();

/** Place a perspective camera (vertical `fovDeg`, square aspect) to fit `box`. */
export function fitCamera(
  box: THREE.Box3, region: Region, fovDeg: number, margin = 1.08, viewDir?: readonly [number, number, number],
): CameraFrame {
  const target = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  // Fit the larger of width/height (square image); the 3/4 view adds a bit of depth to the width.
  // A custom view direction can look along any axis: fit the largest extent instead.
  const half = 0.5 * (viewDir ? Math.max(size.x, size.y, size.z) : Math.max(size.y, size.x * 0.9 + size.z * 0.35)) * margin;
  const dist = half / Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2) + size.z * 0.5;
  const dir = viewDir ? new THREE.Vector3(...viewDir).normalize() : region === 'back' ? BACK : region === 'hand' ? HAND : FRONT;
  const radius = 0.5 * size.length();
  return {
    position: target.clone().addScaledVector(dir, dist),
    target,
    near: Math.max(0.01, dist - radius * 2),
    far: dist + radius * 2,
  };
}
