import type { BoneId } from '../../rig/bones';
import { rotTrack } from '../util';

export type V3 = [number, number, number];

/** Evenly sampled periodic keys: n+1 keys over [0, duration], last key == first key. */
export function cycleTimes(duration: number, n: number): number[] {
  return Array.from({ length: n + 1 }, (_, i) => (duration * i) / n);
}

/** Sample f(phase) with phase = i/n in [0,1); the final key repeats phase 0 so loops are seamless. */
export function sample<T>(n: number, f: (phase: number) => T): T[] {
  const out = Array.from({ length: n }, (_, i) => f(i / n));
  out.push(f(0));
  return out;
}

export const TAU = Math.PI * 2;

export function rot(bone: BoneId, times: number[], n: number, f: (p: number) => V3) {
  return rotTrack(bone, times, sample(n, f));
}
