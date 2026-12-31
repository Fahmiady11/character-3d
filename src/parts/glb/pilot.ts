import type { MeshSlotId } from '../../config/schema';

/**
 * v2 GLB-backed presets known at build time (Blender v2 pipeline: tools/blender/v2, `build.py --parts`).
 * They are registered synchronously at import (so default configs always resolve and buildCharacter stays
 * synchronous) and render their procedural `fallback` until the GLB has been loaded by `loadGlbParts()`.
 * Must match public/parts/v2/manifest.json — a test checks this.
 */
export interface GlbPartInfo {
  slot: MeshSlotId;
  id: string;
  label: string;
  /** Procedural preset id rendered until the GLB is loaded (undefined = nothing). */
  fallback?: string;
}

export const V2_PARTS: readonly GlbPartInfo[] = [
  { slot: 'body', id: 'v2-chibi', label: 'Chibi', fallback: 'procedural' },
  { slot: 'top', id: 'v2-tshirt', label: 'T-shirt', fallback: 'tank' },
  { slot: 'top', id: 'v2-tshirt-pocket', label: 'T-shirt (pocket)', fallback: 'tank' },
  { slot: 'bottom', id: 'v2-jeans', label: 'Jeans', fallback: 'pants' },
  { slot: 'bottom', id: 'v2-trousers', label: 'Trousers', fallback: 'pants' },   // Q62 default
  { slot: 'shoes', id: 'v2-sneakers', label: 'Sneakers', fallback: 'sneakers' },
  { slot: 'hair', id: 'v2-side-part', label: 'Side part', fallback: 'short' },
  { slot: 'hat', id: 'v2-cap', label: 'Baseball cap' },
  { slot: 'glasses', id: 'v2-round', label: 'Round glasses' },
];

/** @deprecated clay-era name. */
export const PILOT_PARTS = V2_PARTS;
