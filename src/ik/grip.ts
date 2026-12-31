/**
 * Hand-to-prop grips (SPEC Q68c). Contract (docs/ARCHITECTURE.md "Grip sockets"):
 * - Parts may carry grip sockets: Blender empties named `cb_grip`, `cb_grip_L`, `cb_grip_R` (or any node with
 *   extras `cb_grip` = true | 'L' | 'R'), read by `readGrips` (src/parts/glb/template.ts). Procedural presets set
 *   `mesh.userData.cbGrips: GripSocket[]` on one of their meshes directly.
 * - `cb_grip` on a handheld item = the palm point: the builder shifts the item so it sits in the holding hand's
 *   socket (no IK needed: the item follows that hand).
 * - `cb_grip_L` / `cb_grip_R` on handheld or back items = reach targets: the named hand is driven there with
 *   two-handed arm IK (two-handed props, backpack straps). `cb_grip` on a BACK item counts as `cb_grip_R`.
 *   The holding hand of a handheld item never reaches for a grip on its own item (it already holds it).
 */
import * as THREE from 'three';
import type { CharacterConfig, HandSide } from '../config/schema';
import { NONE } from '../config/schema';
import type { RigInfo } from '../rig/skeleton';
import { limbChain, limbPoleDir } from './chains';
import { chainPole, solveTwoBoneIK } from './twoBone';

export interface GripSocket {
  name: 'cb_grip' | 'cb_grip_L' | 'cb_grip_R';
  /** Skeleton bone index the grip rides on (the item's socket bone). */
  bone: number;
  /** Offset from that bone's joint, bone-local (= character axes at rest), metres. */
  offset: [number, number, number];
}

export interface GripTarget {
  side: HandSide;
  bone: number;
  offset: THREE.Vector3;
  slot: 'handheld' | 'back';
}

/** Hand side holding the handheld item (its socket), or null. */
function holdingSide(config: Pick<CharacterConfig, 'handheld'>): HandSide | null {
  if (config.handheld.preset === NONE) return null;
  return config.handheld.socket === 'hand_L' ? 'L' : config.handheld.socket === 'hand_R' ? 'R' : null;
}

/** Reach targets per hand from the built meshes' `userData.cbGrips` (handheld + back slots only). */
export function collectGripTargets(meshes: readonly THREE.Object3D[], config: Pick<CharacterConfig, 'handheld'>): GripTarget[] {
  const holding = holdingSide(config);
  const out: GripTarget[] = [];
  for (const m of meshes) {
    const slot = m.userData.slot;
    if (slot !== 'handheld' && slot !== 'back') continue;
    for (const g of (m.userData.cbGrips ?? []) as GripSocket[]) {
      let side: HandSide | null = g.name === 'cb_grip_L' ? 'L' : g.name === 'cb_grip_R' ? 'R' : null;
      if (!side && slot === 'back') side = 'R';
      if (!side) continue; // handheld palm grip: handled at build time
      if (slot === 'handheld' && side === holding) continue;
      if (out.some((t) => t.side === side)) continue; // first grip per hand wins
      out.push({ side, bone: g.bone, offset: new THREE.Vector3(...g.offset), slot });
    }
  }
  return out;
}

/** World position of a grip target for the current pose. */
export function gripWorld(rig: Pick<RigInfo, 'skeleton'>, t: GripTarget, out = new THREE.Vector3()): THREE.Vector3 {
  const b = rig.skeleton.bones[t.bone];
  if (!b) return out.set(NaN, NaN, NaN);
  b.updateWorldMatrix(true, false);
  // bone-local offset (rest rotation is identity, so the authored character-axis offset is bone-local)
  return out.copy(t.offset).applyMatrix4(b.matrixWorld);
}

/**
 * Drive each gripping hand's arm (Arm→ForeArm→Hand two-bone IK, elbow pole from the current arm) so the hand
 * socket (palm) lands on its grip. Returns the number of hands moved.
 */
export function applyGripIK(rig: Pick<RigInfo, 'bones' | 'skeleton' | 'sockets'>, targets: readonly GripTarget[]): number {
  let n = 0;
  for (const t of targets) {
    const limb = t.side === 'L' ? 'arm_L' : 'arm_R';
    const chain = limbChain(rig, limb);
    const goal = gripWorld(rig, t);
    if (!Number.isFinite(goal.x)) continue;
    // palm socket offset (hand-local) → aim the wrist so the palm reaches the goal, keeping the hand rotation
    const socket = rig.sockets[t.side === 'L' ? 'hand_L' : 'hand_R'];
    chain.end.updateWorldMatrix(true, false);
    const palm = new THREE.Vector3().setFromMatrixPosition(socket.matrix).applyMatrix4(chain.end.matrixWorld);
    const wrist = chain.end.getWorldPosition(new THREE.Vector3());
    const target = goal.sub(palm.sub(wrist));
    const hipsQ = rig.bones.Hips.getWorldQuaternion(new THREE.Quaternion());
    solveTwoBoneIK(chain, target, chainPole(chain, limbPoleDir(limb).applyQuaternion(hipsQ)));
    n++;
  }
  return n;
}
