// Types for hand-pose-helper.js (used by the app's tests; the .js ships as-is with exports).
import type { Object3D } from 'three';

export type HandSide = 'L' | 'R';
export const GESTURES: Record<string, Record<string, [number, number, number, number]>>;
export function listGestures(): string[];
export function setHandPose(model: Object3D, side: HandSide, gesture: string | null, options?: { weight?: number }): number;
export function applyConfiguredHandPose(model: Object3D, options?: { weight?: number }): number;
export function getHandPose(model: Object3D, side: HandSide): string | null;
export function update(model: Object3D): void;
