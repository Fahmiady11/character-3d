/**
 * Viewport "View" modes (SPEC Q66). Pure three.js (no React) so the viewport, the thumbnail renderer and node
 * tests share it. `applyViewMode(root, mode)` swaps materials / adds overlays on a built character and returns
 * a restore function that puts every original material back and disposes what it created.
 *
 * All override materials are stock three materials (or stock + onBeforeCompile), so skinning (LBS, 4
 * influences) and morph targets keep working on every SkinnedMesh.
 */
import * as THREE from 'three';
import { exportRoughness } from '../export/materials';

export const VIEW_MODES = ['shaded', 'wireframe', 'uv', 'normals', 'roughness', 'weights', 'rig'] as const;
export type ViewMode = (typeof VIEW_MODES)[number];

export const VIEW_MODE_LABEL: Record<ViewMode, string> = {
  shaded: 'Shaded',
  wireframe: 'Wireframe overlay',
  uv: 'UV checker',
  normals: 'Normals',
  roughness: 'Roughness',
  weights: 'Skin weights',
  rig: 'Rig',
};

export interface ViewModeOptions {
  /** Skeleton bone index whose LBS weights the `weights` mode shows. Default 0 (Hips). */
  bone?: number;
}

/** Object marker for meshes added by a view mode (skipped by traversals that count/export parts). */
export const OVERLAY_KEY = 'cbViewOverlay';

/** Wireframe colour per slot (per-part colour, Q66). */
const SLOT_WIRE: Record<string, string> = {
  body: '#ffd166', top: '#4cc9f0', outer: '#f72585', bottom: '#7209b7', shoes: '#06d6a0',
  hair: '#ff8c42', hat: '#3a86ff', glasses: '#e63946', back: '#8ac926', handheld: '#ff006e',
};
const WIRE_FALLBACK = '#ffffff';

export function wireColor(slot: unknown): string {
  return (typeof slot === 'string' && SLOT_WIRE[slot]) || WIRE_FALLBACK;
}

let checker: THREE.DataTexture | null = null;

/**
 * Generated UV checker (16×16 cells over 0..1, 512 px): alternating light/dark cells tinted by U (red) and
 * V (green) so orientation, density (cell size on screen) and seams (cell breaks) are readable. Shared.
 */
export function checkerTexture(): THREE.DataTexture {
  if (checker) return checker;
  const size = 512;
  const cells = 16;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = Math.floor((x * cells) / size);
      const cy = Math.floor((y * cells) / size);
      const odd = (cx + cy) % 2 === 1;
      const edge = x % (size / cells) === 0 || y % (size / cells) === 0;
      const base = edge ? 40 : odd ? 70 : 225;
      const i = (y * size + x) * 4;
      data[i] = Math.min(255, base + Math.round((cx / (cells - 1)) * (odd ? 120 : 30)));
      data[i + 1] = Math.min(255, base + Math.round((cy / (cells - 1)) * (odd ? 120 : 30)));
      data[i + 2] = base;
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.name = 'cb-uv-checker';
  t.needsUpdate = true;
  checker = t;
  return t;
}

type AnyMat = THREE.Material & {
  normalMap?: THREE.Texture | null; normalScale?: THREE.Vector2; roughnessMap?: THREE.Texture | null;
  side?: THREE.Side; transparent?: boolean; opacity?: number; alphaTest?: number;
};

function relief(src: AnyMat): { normalMap?: THREE.Texture; normalScale?: THREE.Vector2 } {
  return src.normalMap ? { normalMap: src.normalMap, normalScale: (src.normalScale ?? new THREE.Vector2(1, 1)).clone() } : {};
}

function common(src: AnyMat) {
  return { side: src.side ?? THREE.FrontSide, transparent: !!src.transparent, opacity: src.opacity ?? 1, alphaTest: src.alphaTest ?? 0 };
}

/** UV checker replaces the colour (base colour → checker), keeps the tangent-space relief. */
export function uvCheckerMaterial(src: AnyMat): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ ...common(src), ...relief(src), map: checkerTexture(), roughness: 0.75, metalness: 0 });
}

/** Shown by the UV checker on meshes that have no UV set at all (flags missing UVs). */
export const NO_UV_COLOR = '#ff2fa8';

/** View-space normal incl. the tangent-space normal map result. */
export function normalsMaterial(src: AnyMat): THREE.MeshNormalMaterial {
  return new THREE.MeshNormalMaterial({ side: src.side ?? THREE.FrontSide, ...relief(src) });
}

/** GGX roughness as greyscale (factor × roughness map, exactly what the BRDF uses), unlit, no tone mapping. */
export function roughnessMaterial(src: AnyMat): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    ...common(src), roughness: exportRoughness(src), roughnessMap: src.roughnessMap ?? null, metalness: 0,
  });
  m.toneMapped = false;
  m.onBeforeCompile = (shader) => {
    // displayed value == roughness (output is sRGB-encoded afterwards, so pre-linearise)
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      'gl_FragColor = vec4( vec3( pow( clamp( roughnessFactor, 0.0, 1.0 ), 2.2 ) ), diffuseColor.a );',
    );
  };
  m.customProgramCacheKey = () => 'cb-view-roughness';
  return m;
}

/** Shared uniform: which bone the weight heatmap shows (changing it never recompiles). */
const weightUniforms = { cbBone: { value: 0 } };

/**
 * LBS weight heatmap for one bone: blue (0) → green (0.5) → red (1), Lambert-shaded so the form still reads.
 * Weight = Σ skinWeight[k] where skinIndex[k] == bone (the same 4 influences the skinning uses).
 */
export function weightsMaterial(src: AnyMat): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ side: src.side ?? THREE.FrontSide, color: 0xffffff });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.cbBone = weightUniforms.cbBone;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float cbBone;\nvarying float vCbWeight;')
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
#ifdef USE_SKINNING
  vCbWeight = dot( skinWeight, step( abs( skinIndex - vec4( cbBone ) ), vec4( 0.5 ) ) );
#else
  vCbWeight = 0.0;
#endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vCbWeight;
vec3 cbHeat( float w ) {
  w = clamp( w, 0.0, 1.0 );
  vec3 c = mix( vec3( 0.02, 0.05, 0.4 ), vec3( 0.1, 0.8, 0.25 ), smoothstep( 0.0, 0.5, w ) );
  return mix( c, vec3( 1.0, 0.12, 0.04 ), smoothstep( 0.5, 1.0, w ) );
}`)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( cbHeat( vCbWeight ), opacity );');
  };
  m.customProgramCacheKey = () => 'cb-view-weights';
  return m;
}

/** CPU twin of the heatmap's weight (tests / tooltips): LBS weight of `bone` at vertex `i`. */
export function vertexBoneWeight(g: THREE.BufferGeometry, i: number, bone: number): number {
  const si = g.getAttribute('skinIndex');
  const sw = g.getAttribute('skinWeight');
  if (!si || !sw) return 0;
  let w = 0;
  for (let k = 0; k < 4; k++) if (Math.round(si.getComponent(i, k)) === bone) w += sw.getComponent(i, k);
  return w;
}

const wireMats = new Map<string, THREE.MeshBasicMaterial>();

/** Wireframe overlay material for a colour: drawn over the shaded mesh (pulled slightly towards the camera). */
export function wireframeMaterial(color: string): THREE.MeshBasicMaterial {
  let m = wireMats.get(color);
  if (m) return m;
  m = new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: 0.6, depthWrite: false });
  m.toneMapped = false;
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\ngl_Position.z -= 0.0004 * gl_Position.w;',
    );
  };
  m.customProgramCacheKey = () => 'cb-view-wire';
  wireMats.set(color, m);
  return m;
}

/**
 * Overlay that shares the mesh's geometry, skeleton, bind matrix and live morph influences, so its edges follow
 * skinning + morphs exactly. Added as a child at identity (same world matrix as the mesh).
 */
export function wireframeOverlay(mesh: THREE.Mesh, color = wireColor(mesh.userData.slot)): THREE.Mesh {
  const mat = wireframeMaterial(color);
  let o: THREE.Mesh;
  if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
    const sm = mesh as THREE.SkinnedMesh;
    const s = new THREE.SkinnedMesh(sm.geometry, mat);
    s.bindMode = sm.bindMode;
    s.bind(sm.skeleton, sm.bindMatrix);
    o = s;
  } else o = new THREE.Mesh(mesh.geometry, mat);
  if (mesh.morphTargetInfluences) {
    o.morphTargetInfluences = mesh.morphTargetInfluences; // shared array: live morph weights
    o.morphTargetDictionary = mesh.morphTargetDictionary;
  }
  o.name = `${mesh.name}__wire`;
  o.userData[OVERLAY_KEY] = true;
  o.frustumCulled = false;
  o.castShadow = false;
  o.receiveShadow = false;
  o.renderOrder = 1;
  o.raycast = () => {};
  return o;
}

function overrideFor(mode: ViewMode, src: AnyMat): THREE.Material | null {
  switch (mode) {
    case 'uv': return uvCheckerMaterial(src);
    case 'normals': return normalsMaterial(src);
    case 'roughness': return roughnessMaterial(src);
    case 'weights': return weightsMaterial(src);
    default: return null;
  }
}

/** Set the bone shown by the weight heatmap (all weight materials share it; no recompiles). */
export function setWeightBone(bone: number): void {
  weightUniforms.cbBone.value = bone;
}

/** Face decals: atlas plate (region `face`, or a material carrying the face atlas) and 3D-face blush (Q67b). */
export function isFaceDecal(m: THREE.Mesh): boolean {
  if (m.userData.region === 'face' || m.userData.region === 'blush') return true;
  const mats = Array.isArray(m.material) ? m.material : [m.material];
  return mats.some((x) => !!x?.userData?.faceAtlas || x?.name === 'face');
}

/**
 * Apply a view mode to every mesh under `root` (overlays excluded). Returns a restore function.
 * Override materials are made once per original material (shared materials stay shared).
 */
export function applyViewMode(root: THREE.Object3D, mode: ViewMode, opts: ViewModeOptions = {}): () => void {
  setWeightBone(opts.bone ?? 0);
  // `rig` (Q78) keeps the shaded materials: the skeleton / face controls are separate overlays (src/ui/RigView.tsx).
  if (mode === 'shaded' || mode === 'rig') return () => {};
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !m.userData[OVERLAY_KEY]) meshes.push(m);
  });

  if (mode === 'wireframe') {
    const added: THREE.Mesh[] = [];
    for (const m of meshes) {
      if (!m.visible) continue;
      const o = wireframeOverlay(m);
      m.add(o);
      added.push(o);
    }
    return () => added.forEach((o) => o.removeFromParent());
  }

  const originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  const made = new Map<THREE.Material, THREE.Material>();
  let noUv: THREE.Material | null = null;
  // The 2D face decal (transparent atlas plate floating on the head) is meaningless in debug views and would
  // render as an opaque block: hide it so the head surface underneath shows.
  const hidden: THREE.Mesh[] = [];
  for (const m of meshes) {
    if (m.visible && isFaceDecal(m)) {
      m.visible = false;
      hidden.push(m);
    }
  }
  const swap = (src: THREE.Material) => {
    let o = made.get(src);
    if (!o) {
      o = overrideFor(mode, src as AnyMat) ?? src;
      made.set(src, o);
    }
    return o;
  };
  for (const m of meshes) {
    originals.set(m, m.material);
    if (mode === 'uv' && !m.geometry.getAttribute('uv')) {
      noUv ??= new THREE.MeshStandardMaterial({ color: NO_UV_COLOR, roughness: 0.9, metalness: 0 });
      m.material = noUv;
      continue;
    }
    m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
  }
  return () => {
    for (const [m, mat] of originals) m.material = mat;
    for (const [src, o] of made) if (o !== src) o.dispose();
    noUv?.dispose();
    for (const m of hidden) m.visible = true;
  };
}
