/**
 * Test/authoring helpers for the sit pose's "hand lies on the thigh" check (shared by poseMesh.test.ts and the
 * re-fit tool fit.test.ts). Not used at runtime.
 */
import * as THREE from 'three';
import type { BuiltCharacter } from '../build/buildCharacter';
import type { CharacterConfig } from '../config';
import { applyHands } from '../hands';
import { centroid, type RegionProfile, type Side, type SkinProbe } from '../test/skinProbe';

/** Per side: height of the hand centroid above the hand's lowest vertex in the T-pose with the configured hand gesture (the hand lying flat). */
export function restHandHeight(built: BuiltCharacter, probe: SkinProbe, hands: CharacterConfig['hands']): Record<Side, number> {
  built.skeleton.pose();
  applyHands(built.skeleton, hands);
  built.root.updateMatrixWorld(true);
  const S = probe.sample(1, ['handLeft', 'handRight']);
  const h = (ps: THREE.Vector3[]) => centroid(ps).y - Math.min(...ps.map((p) => p.y));
  return { Left: h(S.handLeft), Right: h(S.handRight) };
}

const UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();

/**
 * Posed hand vs its thigh: `up` = world-up component of the hand bone's +Y (1 = back of the hand up, palm down);
 * `centre` = thigh depth of the hand centroid (< 0 = above the trousers; -0.1 when the centroid is off the thigh).
 */
export function sitHandRest(built: BuiltCharacter, thigh: RegionProfile, hand: THREE.Vector3[], side: Side): { up: number; centre: number } {
  const q = built.rig.bones[`${side}Hand`].getWorldQuaternion(_q);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q).dot(UP);
  thigh.sync();
  return { up, centre: thigh.depth(centroid(hand)) ?? -0.1 };
}
