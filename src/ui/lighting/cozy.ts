/**
 * Shared "cozy preview" look (SPEC Q25): soft low-intensity room environment, AgX tone mapping,
 * neutral grey backdrop, lit by a three-point rig (Q69): warm key (casts the PCF shadow), cool low fill on
 * the opposite front side, subtle rim/back light for the silhouette. Used by the main viewport and the
 * thumbnail renderer so cards match. `public/cozy-lighting.js` reproduces the key/fill numbers for exports.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export const COZY = {
  background: '#c8c8cb',
  floor: '#d3d3d6',
  envIntensity: 0.5,
  exposure: 1,
  keyColor: '#fff4e6',
  keyIntensity: 2.2,
  keyPosition: [2.2, 3.4, 2.4] as const,
  /** Fill: low, cool, front-left (opposite the key) — lifts the shadow side without flattening it. */
  fillColor: '#dfe6ff',
  fillIntensity: 0.25,
  fillPosition: [-2.4, 1.2, 2.0] as const,
  /** Rim / back light: behind and above, kept subtle (replaces the old back-left fill, similar energy). */
  rimColor: '#fff1e0',
  rimIntensity: 0.45,
  rimPosition: [-1.4, 2.6, -3.0] as const,
  shadowMapSize: 2048,
  shadowRadius: 6,
  shadowBias: -0.0004,
  shadowNormalBias: 0.02,
  shadowExtent: 1.6,
} as const;

/**
 * Studio cyc (infinity cove) around the stage: flat floor that sweeps up into a round wall, lathed around Y so
 * the orbit camera (max distance 5 m) is always inside it. Gives depth of field real geometry to blur behind
 * the character. Drawn unlit in `COZY.background` (same tone mapping as the old clear colour, so the look is
 * unchanged with DoF off) plus a ShadowMaterial copy that receives the soft key shadow.
 */
export const CYC = { floorRadius: 5.6, coveRadius: 1.4, height: 7, y: -0.003 } as const;

export function createCycGeometry(segments = 96): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [new THREE.Vector2(0, 0), new THREE.Vector2(CYC.floorRadius, 0)];
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    pts.push(new THREE.Vector2(CYC.floorRadius + Math.sin(a) * CYC.coveRadius, CYC.coveRadius - Math.cos(a) * CYC.coveRadius));
  }
  pts.push(new THREE.Vector2(CYC.floorRadius + CYC.coveRadius, CYC.height));
  return new THREE.LatheGeometry(pts, segments);
}

/** Prefiltered RoomEnvironment texture. Caller owns (and must dispose) it. */
export function createCozyEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const tex = pmrem.fromScene(room, 0.04).texture;
  room.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    (m.material as THREE.Material | undefined)?.dispose();
  });
  pmrem.dispose();
  return tex;
}

/**
 * Shadow filter (Q69). three r18x removed PCFSoftShadowMap; both use THREE.PCFShadowMap (hardware 2×2 PCF ×
 * 5 Vogel-disk taps) and differ in the filter radius: `pcf` = tight (crisp contact edges), `pcfsoft` = wide
 * penumbra (the cozy default look).
 */
export const SHADOW_TYPES = ['pcf', 'pcfsoft'] as const;
export type ShadowType = (typeof SHADOW_TYPES)[number];
export const SHADOW_MAP_SIZES = [1024, 2048, 4096] as const;
export type ShadowMapSize = (typeof SHADOW_MAP_SIZES)[number];

export interface ShadowQuality {
  type: ShadowType;
  mapSize: ShadowMapSize;
}

export const DEFAULT_SHADOW: ShadowQuality = { type: 'pcfsoft', mapSize: COZY.shadowMapSize };

/**
 * Filter radius (texels) + bias per quality. The 3.2 m ortho frustum gives 1.56 / 0.78 / 0.39 mm texels at
 * 1024 / 2048 / 4096: depth bias and normal bias scale with the texel size (no acne on the clay's curved
 * surfaces at grazing key angles, no peter-panning at the soles), and the soft radius keeps the same world
 * penumbra (~9 mm) at every size.
 */
export function shadowParams(q: ShadowQuality): { radius: number; bias: number; normalBias: number } {
  const k = q.mapSize / 2048; // 0.5 | 1 | 2
  return {
    radius: q.type === 'pcfsoft' ? COZY.shadowRadius * k : 1.25,
    bias: COZY.shadowBias / Math.sqrt(k),
    normalBias: COZY.shadowNormalBias / Math.sqrt(k),
  };
}

/** Configure the key light's shadow camera / softness for a ~2 m character stage. */
export function configureKeyShadow(light: THREE.DirectionalLight, q: ShadowQuality = DEFAULT_SHADOW): void {
  const s = light.shadow;
  if (s.mapSize.x !== q.mapSize) {
    s.mapSize.set(q.mapSize, q.mapSize);
    s.map?.dispose(); // reallocated at the new size on the next shadow pass
    s.map = null;
  }
  const p = shadowParams(q);
  s.radius = p.radius;
  s.bias = p.bias;
  s.normalBias = p.normalBias;
  const e = COZY.shadowExtent;
  Object.assign(s.camera, { left: -e, right: e, top: e, bottom: -e, near: 0.5, far: 10 });
  s.camera.updateProjectionMatrix();
  s.needsUpdate = true;
}

/** Add the three-point rig (key + fill + rim) to a plain three scene (thumbnail renderer). Returns the key. */
export function addThreePointLights(scene: THREE.Object3D, shadow: ShadowQuality | null = null): THREE.DirectionalLight {
  const key = new THREE.DirectionalLight(COZY.keyColor, COZY.keyIntensity);
  key.position.set(...COZY.keyPosition);
  key.name = 'cozy-key';
  if (shadow) {
    key.castShadow = true;
    configureKeyShadow(key, shadow);
  }
  const fill = new THREE.DirectionalLight(COZY.fillColor, COZY.fillIntensity);
  fill.position.set(...COZY.fillPosition);
  fill.name = 'cozy-fill';
  const rim = new THREE.DirectionalLight(COZY.rimColor, COZY.rimIntensity);
  rim.position.set(...COZY.rimPosition);
  rim.name = 'cozy-rim';
  scene.add(key, fill, rim);
  return key;
}
