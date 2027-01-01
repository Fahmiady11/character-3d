/**
 * 3D face runtime (SPEC Q67): feature detection, applying weight sets to the morph targets, idle blink clip
 * tracks. The 2D atlas path stays active until a body with the 3D face (eye / brow / mouth meshes carrying
 * ARKit morphs — cb-s1 rev10) is loaded.
 */
import * as THREE from 'three';
import { BLINK_PERIOD, FACE_SHAPE_KEYS, blinkWeight, type FaceWeights } from './blendshapes';

/** Colour regions of the 3D face meshes (the `face` atlas plate region retires with them). */
export const FACE3D_REGIONS = ['eye', 'eye_hl', 'brow', 'mouth', 'tongue', 'blush'] as const;

/** ARKit 52 + visemes (Q78): every face morph the app drives by name. */
const ARKIT_SET = new Set<string>(FACE_SHAPE_KEYS);

/** True when any mesh carries ARKit face morphs or a 3D face region (feature-detect for the 3D path). */
export function isFace3D(meshes: readonly THREE.Object3D[]): boolean {
  return meshes.some((m) => {
    const dict = (m as THREE.Mesh).morphTargetDictionary;
    if (dict && 'eyeBlinkLeft' in dict) return true;
    return (FACE3D_REGIONS as readonly string[]).includes(m.userData.region);
  });
}

/** Meshes with at least one ARKit morph (face meshes + the body's jaw/cheek keys). */
export function faceMorphMeshes(meshes: readonly THREE.Object3D[]): THREE.Mesh[] {
  return meshes.filter((m) => {
    const dict = (m as THREE.Mesh).morphTargetDictionary;
    return !!dict && Object.keys(dict).some((k) => ARKIT_SET.has(k));
  }) as THREE.Mesh[];
}

/** Set every ARKit morph influence of `meshes` from `w` (missing keys → 0); other morphs are untouched. */
export function applyFaceWeights(meshes: readonly THREE.Object3D[], w: FaceWeights): void {
  for (const o of meshes) {
    const m = o as THREE.Mesh;
    const dict = m.morphTargetDictionary;
    const inf = m.morphTargetInfluences;
    if (!dict || !inf) continue;
    for (const [name, i] of Object.entries(dict)) {
      if (ARKIT_SET.has(name)) inf[i] = w[name as keyof FaceWeights] ?? 0;
    }
  }
}

/**
 * Morph tracks for the idle clip: the expression's eyeBlink weights + the blink cycle, on every mesh that has
 * the blink keys (track `<mesh>.morphTargetInfluences[eyeBlinkLeft]`). Sampled at 30 fps over `duration`
 * (rounded up to whole blink periods so the loop is seamless).
 */
export function blinkTracks(meshes: readonly THREE.Object3D[], base: FaceWeights, duration: number): THREE.NumberKeyframeTrack[] {
  const len = Math.max(BLINK_PERIOD, Math.ceil(duration / BLINK_PERIOD) * BLINK_PERIOD);
  const n = Math.round(len * 30);
  const times = Array.from({ length: n + 1 }, (_, i) => (len * i) / n);
  const out: THREE.NumberKeyframeTrack[] = [];
  for (const o of meshes) {
    const dict = (o as THREE.Mesh).morphTargetDictionary;
    if (!dict || !o.name) continue;
    for (const key of ['eyeBlinkLeft', 'eyeBlinkRight'] as const) {
      if (!(key in dict)) continue;
      const b = base[key] ?? 0;
      out.push(new THREE.NumberKeyframeTrack(`${o.name}.morphTargetInfluences[${key}]`, times,
        times.map((t) => Math.min(1, b + (1 - b) * blinkWeight(t)))));
    }
  }
  return out;
}
