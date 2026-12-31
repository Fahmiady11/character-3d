import * as THREE from 'three';
import { CLOTH_ROUGHNESS, DEFAULT_ROUGHNESS, SKIN_ROUGHNESS } from '../config/schema';

export type MaterialMode = 'standard' | 'toon';

export interface MaterialOptions {
  /** Cache key namespace, e.g. 'skin', 'cloth'. Same color+kind → same material instance. */
  kind?: string;
  map?: THREE.Texture | null;
  transparent?: boolean;
  side?: THREE.Side;
  /** Tangent-space normal map (relief only, SPEC Q53b) + scale; part of the cache key. */
  normalMap?: THREE.Texture | null;
  normalScale?: THREE.Vector2;
  /** GGX roughness (Q66); default per kind: skin 0.6, cloth 0.8, other 0.7. Part of the cache key. */
  roughness?: number;
  /** Alpha map (e.g. the blush falloff, Q67b) + opacity; part of the cache key. */
  alphaMap?: THREE.Texture | null;
  opacity?: number;
}

/** Bead eyes (Q67): glossy. */
export const EYE_ROUGHNESS = 0.18;

/** Default GGX roughness of a material kind. */
export function kindRoughness(kind: string | undefined): number {
  if (kind === 'eye') return EYE_ROUGHNESS;
  if (kind === 'mouth') return 0.55;
  if (kind === 'blush') return SKIN_ROUGHNESS;
  return kind === 'skin' ? SKIN_ROUGHNESS : kind === 'cloth' ? CLOTH_ROUGHNESS : DEFAULT_ROUGHNESS;
}

/**
 * userData key holding the authored GGX roughness on every factory material — also on toon materials,
 * which have no roughness of their own — so the export (toStandard) writes it as roughnessFactor.
 */
export const ROUGHNESS_KEY = 'cbRoughness';
/** userData flag: the export keeps this material's emissive (eye catchlight); other preview emissives are dropped. */
export const EXPORT_EMISSIVE_KEY = 'cbExportEmissive';

/**
 * Creates/caches smooth clay materials (roughness 0.7) for parts. Preview may use 'toon';
 * export always converts to MeshStandardMaterial (see export/materials.ts).
 */
/** Every material referenced by meshes under `root`. */
export function collectMaterials(root: THREE.Object3D): Set<THREE.Material> {
  const out = new Set<THREE.Material>();
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    if (!m) return;
    for (const x of Array.isArray(m) ? m : [m]) out.add(x);
  });
  return out;
}

const SSS_MARK = 'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );\n\n\tvec3 irradiance = dotNL * directLight.color;';
const SSS_WRAP = `float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	// fake subsurface: wrap the diffuse terminator and tint the wrapped band warm
	float dotNLwrap = saturate( ( dot( geometryNormal, directLight.direction ) + 0.4 ) / 1.4 );
	vec3 irradiance = ( vec3( dotNL ) + ( dotNLwrap - dotNL ) * vec3( 1.0, 0.45, 0.32 ) ) * directLight.color;`;

/** Soft skin: sheen + roughness 0.6 + wrap-lit warm terminator (preview only; export uses toStandard). */
function skinMaterial(params: THREE.MeshPhysicalMaterialParameters): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({
    ...params,
    roughness: params.roughness ?? SKIN_ROUGHNESS,
    metalness: 0,
    clearcoat: 0,
    sheen: 0.3,
    sheenColor: new THREE.Color('#ffb59a'),
    sheenRoughness: 0.5,
    emissive: new THREE.Color('#ff8a6a'),
    emissiveIntensity: 0.05,
  });
  m.onBeforeCompile = (shader) => {
    const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
    const normalized = chunk.replace(/\r/g, '');
    if (!normalized.includes(SSS_MARK)) return; // three changed the chunk: keep stock lighting
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_physical_pars_fragment>',
      normalized.replace(SSS_MARK, SSS_WRAP),
    );
  };
  m.customProgramCacheKey = () => 'skin-sss-v1';
  return m;
}

export class MaterialFactory {
  readonly mode: MaterialMode;
  private cache = new Map<string, THREE.Material>();
  private faceMaterial: THREE.Material | null;

  constructor(opts: { mode?: MaterialMode; faceMaterial?: THREE.Material | null } = {}) {
    this.mode = opts.mode ?? 'standard';
    this.faceMaterial = opts.faceMaterial ?? null;
  }

  get(color: THREE.ColorRepresentation, opts: MaterialOptions = {}): THREE.Material {
    const c = new THREE.Color(color);
    const ns = opts.normalMap ? opts.normalScale ?? new THREE.Vector2(1, 1) : null;
    const rough = Math.round((opts.roughness ?? kindRoughness(opts.kind)) * 1000) / 1000;
    const key = `${opts.kind ?? 'default'}|${c.getHexString()}|${opts.map?.uuid ?? ''}|${opts.transparent ? 't' : ''}|${opts.side ?? ''}`
      + `|${opts.normalMap?.uuid ?? ''}|${ns ? `${ns.x},${ns.y}` : ''}|${rough}|${opts.alphaMap?.uuid ?? ''}|${opts.opacity ?? ''}`;
    let m = this.cache.get(key);
    if (!m) {
      const params = {
        color: c,
        map: opts.map ?? null,
        transparent: opts.transparent ?? false,
        side: opts.side ?? THREE.FrontSide,
        ...(opts.normalMap ? { normalMap: opts.normalMap, normalScale: ns!.clone() } : {}),
        ...(opts.alphaMap ? { alphaMap: opts.alphaMap } : {}),
        ...(opts.opacity !== undefined ? { opacity: opts.opacity } : {}),
      };
      if (this.mode === 'toon') m = new THREE.MeshToonMaterial(params);
      else if (opts.kind === 'skin') m = skinMaterial({ ...params, roughness: rough });
      else if (opts.kind === 'cloth') {
        m = new THREE.MeshPhysicalMaterial({
          ...params, roughness: rough, metalness: 0, flatShading: false,
          sheen: 0.25, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.8,
        });
      } else if (opts.kind === 'eye_hl') {
        // eye catchlight (rev10): fixed white, self-lit so it reads in any lighting
        m = new THREE.MeshStandardMaterial({ ...params, roughness: rough, metalness: 0, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 1 });
        m.userData[EXPORT_EMISSIVE_KEY] = true;
      } else if (opts.kind === 'eye') {
        // glossy navy bead (Q67): low roughness + clear coat gives the small highlight
        m = new THREE.MeshPhysicalMaterial({ ...params, roughness: rough, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06 });
      } else m = new THREE.MeshStandardMaterial({ ...params, roughness: rough, metalness: 0, flatShading: false });
      m.name = `${opts.kind ?? 'mat'}_${c.getHexString()}`;
      m.userData[ROUGHNESS_KEY] = rough;
      if (opts.kind === 'blush') {
        // soft decal over the cheek skin: no depth write, pulled towards the camera to avoid z-fighting
        m.depthWrite = false;
        m.polygonOffset = true;
        m.polygonOffsetFactor = -2;
        m.polygonOffsetUnits = -2;
      }
      this.cache.set(key, m);
    }
    return m;
  }

  /** Face atlas material (set by the face module); null until face/ is implemented. */
  face(): THREE.Material | null {
    return this.faceMaterial;
  }

  /**
   * Dispose and evict every cached material not in `keep` (e.g. the materials used by the
   * latest build), so colour-picker drags don't grow the cache unboundedly.
   * Returns the number of evicted materials.
   */
  prune(keep: ReadonlySet<THREE.Material>): number {
    let n = 0;
    for (const [key, m] of this.cache) {
      if (keep.has(m)) continue;
      m.dispose(); // textures (normal maps) belong to the part templates: never disposed here
      this.cache.delete(key);
      n++;
    }
    return n;
  }

  /** Number of cached materials (diagnostics / tests). */
  get size(): number {
    return this.cache.size;
  }

  dispose(): void {
    this.cache.forEach((m) => m.dispose());
    this.cache.clear();
  }
}

let blushTex: THREE.DataTexture | null = null;

/**
 * Shared radial falloff for blush decals (Q67b), used as the colour `map` (white RGB × material colour, alpha =
 * falloff) over the blush mesh UVs (0..1 square): opaque centre, smooth fade to 0 at the UV-circle edge. A colour
 * map (not alphaMap) so it survives glTF export as baseColorTexture + alphaMode BLEND. Shared, never disposed.
 */
export function blushFalloffTexture(): THREE.DataTexture {
  if (blushTex) return blushTex;
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const r = Math.hypot((x + 0.5) / n - 0.5, (y + 0.5) / n - 0.5) / 0.5;
      const t = Math.min(1, Math.max(0, (1 - r) / 0.75));
      const a = Math.round(255 * t * t * (3 - 2 * t));
      data.set([255, 255, 255, a], (y * n + x) * 4);
    }
  }
  blushTex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  blushTex.magFilter = THREE.LinearFilter;
  blushTex.minFilter = THREE.LinearFilter;
  blushTex.colorSpace = THREE.SRGBColorSpace;
  blushTex.name = 'cb-blush-falloff';
  blushTex.needsUpdate = true;
  return blushTex;
}
