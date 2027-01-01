import type { QualityTier } from '../parts/budget';

/**
 * buildCharacter options for an export tier (SPEC Q77, default Standard): High = HI meshes (STD per part when
 * missing) with no triangle budget; Standard / Lite keep the auto budget unless `ignoreBudget`.
 */
export function exportBuildOptions(quality: QualityTier, ignoreBudget: boolean): { quality: QualityTier; triangleBudget?: null } {
  return quality === 'hi' || ignoreBudget ? { quality, triangleBudget: null } : { quality };
}
