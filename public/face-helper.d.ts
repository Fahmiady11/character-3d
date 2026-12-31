/** Types for public/face-helper.js (plain ES module shipped with exports). */
import type { Object3D, Texture } from 'three';
export const ARKIT_KEYS: string[];
export function findFaceMeshes(model: Object3D): Object3D[];
export function cellTransform(cols: number, rows: number, col: number, row: number, flipY: boolean): { repeat: [number, number]; offset: [number, number] };
export function applyFaceWeights(model: Object3D, weights: Record<string, number>): boolean;
export function setExpression(model: Object3D, name: string): boolean;
export function getExpression(model: Object3D): string | null;
export function startAutoBlink(model: Object3D, opts?: { minInterval?: number; maxInterval?: number; duration?: number; blinkName?: string; skip?: string[]; random?: () => number }): () => void;
export function toToon(model: Object3D, THREE: unknown, gradientMap?: Texture): void;
