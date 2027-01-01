import * as THREE from 'three';
import type { CharacterConfig } from '../config/schema';
import { buildHandClips } from '../hands';
import { buildPoseClip, poseFitOf } from '../pose';
import { bakeGroundedClip, type GroundInfo } from '../ik/ground';
import type { GripTarget } from '../ik/grip';
import { BLINK_PERIOD, faceWeights } from '../face/blendshapes';
import { blinkTracks, faceMorphMeshes, isFace3D } from '../face/face3d';
import { EXPRESSION_NAMES } from '../face/expressions';
import { buildCustomPoseClip, hasCustomPose } from '../ik/pose';
import { bakeHairClip } from '../anim/spring';
import { getAnim, type AnimId } from '../anim';
import type { HairBoneSpec } from '../rig/hairBones';

export interface ExportClipOptions {
  /** Sole info of the exported build (groundInfo): feet planted + baked into every body clip (Q68a). */
  ground?: GroundInfo | null;
  /** Prop grip targets (collectGripTargets) baked into the custom pose clip (Q68c). */
  grips?: readonly GripTarget[];
  /** Built meshes: with a 3D face (Q67) a looping `face_blink` morph clip is added (play it over any clip). */
  meshes?: readonly THREE.Object3D[];
  /**
   * Hair bones of the exported build (`hairSpecOf(built.rig)`, Q74): the simulated spring motion is baked into every
   * body clip + the pose clips (settled). Empty/absent = no hair bones.
   */
  hair?: readonly HairBoneSpec[];
}

/**
 * Clips embedded in an export: the selected body animations + the 16 one-frame finger gesture clips
 * `hand_<L|R>_<gesture>` (Q45c, play them on top of any body clip) + the static pose `pose_<id>` (Q46), fitted to the exported body's morphs,
 * + `pose_custom` when the pose has dragged IK effectors (Q68b).
 */
export function exportClips(
  animClips: THREE.AnimationClip[], config: CharacterConfig, selected?: ReadonlySet<string>, opts: ExportClipOptions = {},
): THREE.AnimationClip[] {
  const ground = opts.ground ?? null;
  const anims = selected ? animClips.filter((c) => selected.has(c.name)) : animClips;
  const pose = buildPoseClip(config.pose.preset, config.proportions, poseFitOf(config.body));
  // Q68a: with the character's sole info, feet are planted (hip offset + leg IK + flat ankles) and baked in
  // Q74: then the hair spring runs on the planted motion and is baked as hair-bone tracks
  const hair = opts.hair ?? [];
  const withHair = (c: THREE.AnimationClip) => (hair.length
    ? bakeHairClip(c, config.proportions, hair, { loop: getAnim(c.name as AnimId)?.loop ?? true })
    : c);
  const plant = (c: THREE.AnimationClip) => withHair(ground ? bakeGroundedClip(c, config.proportions, ground) : c);
  const custom = hasCustomPose(config) ? [withHair(buildCustomPoseClip(config, ground, opts.grips))] : [];
  const face = opts.meshes && isFace3D(opts.meshes)
    ? [new THREE.AnimationClip('face_blink', -1, blinkTracks(faceMorphMeshes(opts.meshes), faceWeights(config.face), BLINK_PERIOD))]
    : [];
  return [...anims.map(plant), ...buildHandClips(), plant(pose), ...custom, ...face];
}

/**
 * Root-node extras written into the GLB: the hand gestures picked in the editor, so
 * `applyConfiguredHandPose(model)` (hand-pose-helper.js) restores them after loading (the GLB itself is
 * exported in rest pose = flat fingers).
 */
export function exportExtras(config: CharacterConfig, meshes?: readonly THREE.Object3D[]): Record<string, unknown> {
  const out: Record<string, unknown> = { handGestures: { L: config.hands.L.gesture, R: config.hands.R.gesture } };
  // 3D face (Q67): every expression as a full ARKit weight set (feature offsets included) for face-helper.js
  if (meshes && isFace3D(meshes)) {
    out.faceExpressions = Object.fromEntries(EXPRESSION_NAMES.map((n) => [n, faceWeights(config.face, n)]));
    out.faceExpression = config.face.expression;
  }
  return out;
}
