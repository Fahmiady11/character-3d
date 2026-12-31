// GLB-backed part presets (Blender v2 pipeline, tools/blender/v2). Importing this module registers
// the v2 presets (with procedural fallbacks) and, in the browser, starts preloading
// public/parts/v2/manifest.json + every GLB. Await `glbPartsReady` before the first build to
// get the clay parts immediately, or subscribe with `onGlbPartsLoaded` to rebuild.
import { fetchFromUrl, loadGlbParts } from './loader';

export * from './loader';
export * from './pilot';
export { templateFromScene, boneScale, getDefaultRig, type PartTemplate, type PartMeshTemplate, type FacePlateInfo, type MeshVariant } from './template';
export { buildFromTemplate, regionMaterial, coverMask, applyMorphs } from './build';

const inBrowser = typeof window !== 'undefined' && typeof fetch !== 'undefined' && !import.meta.env?.VITEST;

/** Resolves when the browser preload finished (0 parts in Node/tests or on failure). */
export const glbPartsReady: Promise<number> = inBrowser
  ? loadGlbParts(fetchFromUrl(`${import.meta.env.BASE_URL ?? '/'}parts/v2/`)).catch((e) => {
    console.warn('[glb parts] preload failed, using procedural parts', e);
    return 0;
  })
  : Promise.resolve(0);
