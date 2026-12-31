import type * as THREE from 'three';
import type { FaceConfig } from '../config';
import {
  BROW_PRESETS, CHEEK_PRESETS, EXPRESSION_NAMES, EYE_PRESETS, MOUTH_PRESETS, createFaceMaterial,
} from '../face';
import { faceHelperSource } from '../export/faceHelperSource';

/** Face material for the given config, or null if drawing failed (e.g. no canvas). */
export function makeFaceMaterial(face: FaceConfig): THREE.Material | null {
  try {
    return createFaceMaterial(face);
  } catch (e) {
    console.warn('[face] createFaceMaterial failed, rendering without face', e);
    return null;
  }
}

/** Dispose a face material and its atlas texture. */
export function disposeFaceMaterial(m: THREE.Material | null): void {
  if (!m) return;
  (m as THREE.MeshStandardMaterial).map?.dispose();
  m.dispose();
}

export interface Option {
  id: string;
  label: string;
}

export type FaceFeatureId = 'eyes' | 'brows' | 'mouth' | 'cheeks';

const FEATURE_PRESETS: Record<FaceFeatureId, readonly string[]> = {
  eyes: EYE_PRESETS, brows: BROW_PRESETS, mouth: MOUTH_PRESETS, cheeks: CHEEK_PRESETS,
};

const titleCase = (s: string) => s.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function withCurrent(ids: readonly string[], current: string): Option[] {
  const opts = ids.map((id) => ({ id, label: titleCase(id) }));
  if (!ids.includes(current)) opts.unshift({ id: current, label: titleCase(current) });
  return opts;
}

export const faceFeatureOptions = (feature: FaceFeatureId, current: string) => withCurrent(FEATURE_PRESETS[feature], current);
export const expressionOptions = (current: string) => withCurrent(EXPRESSION_NAMES, current);

export function getFaceHelperSource(): string {
  return faceHelperSource;
}
