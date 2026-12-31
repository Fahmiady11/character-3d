import type * as THREE from 'three';
import type { RigInfo } from '../rig/skeleton';
import type { PoseFit } from '../pose';

export const ANIM_IDS = ['idle', 'walk', 'run', 'jump', 'wave', 'sit', 'dance'] as const;
export type AnimId = (typeof ANIM_IDS)[number];

export interface AnimPreset {
  id: AnimId;
  label: string;
  loop: boolean;
  /** Time ranges (s) with both feet off the floor (jump flight): foot planting only prevents sinking there (Q68a). */
  airborne?: [number, number][];
  /** Build a clip whose tracks target bone names ("mixamorigX.quaternion" / ".position"). Clip name = id. */
  buildClip(rig: RigInfo, ctx?: ClipContext): THREE.AnimationClip;
}

/** Character context a clip may adapt to (optional: clips must still build without it). */
export interface ClipContext {
  /** Body-morph weights (`poseFitOf(config.body)`), for clips built on the fitted pose presets (sit). */
  fit?: PoseFit;
}
