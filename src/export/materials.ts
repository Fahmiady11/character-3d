import * as THREE from 'three';
import { EXPORT_EMISSIVE_KEY, ROUGHNESS_KEY } from '../parts/materials';

/** Export roughness when a material carries none (non-factory materials, e.g. the face atlas). */
export const EXPORT_DEFAULT_ROUGHNESS = 0.7;

type ColoredMaterial = THREE.Material & {
  color?: THREE.Color; map?: THREE.Texture | null; normalMap?: THREE.Texture | null; normalScale?: THREE.Vector2;
  roughness?: number; roughnessMap?: THREE.Texture | null;
};

/** GGX roughness to export: the factory's authored value (also on toon materials) → the material's own → 0.7. */
export function exportRoughness(src: THREE.Material): number {
  const tagged = src.userData?.[ROUGHNESS_KEY];
  if (typeof tagged === 'number' && Number.isFinite(tagged)) return tagged;
  const own = (src as ColoredMaterial).roughness;
  return typeof own === 'number' && Number.isFinite(own) ? own : EXPORT_DEFAULT_ROUGHNESS;
}

/** Convert any material to the export material: smooth clay MeshStandard (GGX, metalness 0) with the region's
 *  roughness (glTF roughnessFactor, + roughness map where present), keeping the colour map and the baked
 *  tangent-space normal map (+ scale = normal strength). */
export function toStandard(src: THREE.Material): THREE.MeshStandardMaterial {
  const m = src as ColoredMaterial;
  const out = new THREE.MeshStandardMaterial({
    color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
    map: m.map ?? null,
    // baked relief (SPEC Q53b) survives export as glTF normalTexture
    normalMap: m.normalMap ?? null,
    ...(m.normalMap && m.normalScale ? { normalScale: m.normalScale.clone() } : {}),
    roughness: exportRoughness(src),
    roughnessMap: m.roughnessMap ?? null,
    metalness: 0,
    flatShading: false,
    transparent: src.transparent,
    opacity: src.opacity,
    alphaTest: src.alphaTest,
    side: src.side,
  });
  // decals (blush, Q67b) keep their overlay settings
  out.depthWrite = src.depthWrite;
  out.polygonOffset = src.polygonOffset;
  out.polygonOffsetFactor = src.polygonOffsetFactor;
  out.polygonOffsetUnits = src.polygonOffsetUnits;
  out.name = src.name;
  // Keep extras (e.g. userData.faceAtlas) so GLTFExporter writes them and face-helper.js can find the layout.
  out.userData = JSON.parse(JSON.stringify(src.userData ?? {}));
  delete out.userData[ROUGHNESS_KEY];
  // eye catchlight (rev10) stays self-lit in the GLB (emissiveFactor); the skin's tiny preview glow does not
  if (src.userData?.[EXPORT_EMISSIVE_KEY]) {
    const e = src as THREE.Material & { emissive?: THREE.Color; emissiveIntensity?: number };
    if (e.emissive) out.emissive.copy(e.emissive);
    out.emissiveIntensity = e.emissiveIntensity ?? 1;
  }
  delete out.userData[EXPORT_EMISSIVE_KEY];
  return out;
}
