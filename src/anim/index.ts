import type * as THREE from 'three';
import type { RigInfo } from '../rig/skeleton';
import type { AnimId, AnimPreset, ClipContext } from './types';
import { idle } from './presets/idle';
import { walk } from './presets/walk';
import { run } from './presets/run';
import { jump } from './presets/jump';
import { wave } from './presets/wave';
import { sit } from './presets/sit';
import { dance } from './presets/dance';

export * from './types';

/**
 * Animation registry. To add a preset: create presets/<name>.ts exporting an
 * AnimPreset and add it to this list (one import + one entry).
 */
export const ANIM_PRESETS: AnimPreset[] = [idle, walk, run, jump, wave, sit, dance];

export function getAnim(id: AnimId): AnimPreset | undefined {
  return ANIM_PRESETS.find((a) => a.id === id);
}

export function buildClips(rig: RigInfo, ids?: readonly AnimId[], ctx?: ClipContext): THREE.AnimationClip[] {
  const list = ids ? ANIM_PRESETS.filter((a) => ids.includes(a.id)) : ANIM_PRESETS;
  return list.map((a) => a.buildClip(rig, ctx));
}
