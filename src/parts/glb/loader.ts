import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MESH_SLOTS, type MeshSlotId } from '../../config/schema';
import { getPreset, registerPreset } from '../registry';
import type { PartPreset } from '../types';
import { buildFromTemplate, builtTier, coverMask, COVERING_SLOTS, lod1Triangles, tierTriangles } from './build';
import { V2_PARTS, type GlbPartInfo } from './pilot';
import { templateFromScene, type FacePlateInfo, type PartTemplate } from './template';

/**
 * Catalog manifests (tools/blender/v2, docs/ASSET-PRODUCTION.md). The top-level public/parts/v2/manifest.json
 * lists the slots; each slot directory has its own fragment `<slot>/manifest.json`, written only by the
 * category script that owns the slot (parallel catalog workers never touch the same file).
 */
export interface GlbManifestEntry extends GlbPartInfo {
  /** Path relative to the TOP manifest, e.g. "body/v2-chibi.glb" (fragment entries are slot-relative). */
  file: string;
  triangles?: number;
  /** Variant triangle counts (e.g. hair `hat` = under-hat variant). */
  variants?: Record<string, number>;
  /** Body only: face plate placement for the atlas UVs. */
  facePlate?: FacePlateInfo;
  /** Covering slots: body vertex ids (`_vid`) this part hides, run-length encoded [start, len, ...]. */
  coverBody?: number[];
  /** Body fingerprint the cover ids were computed against (fragment-level, copied per entry). */
  bodyHash?: string;
}
/** Per-slot fragment `<slot>/manifest.json`. */
export interface GlbSlotFragment {
  version: number;
  slot: MeshSlotId;
  bodyHash?: string;
  morphs?: { body: string[]; head: string[] };
  parts: (Omit<GlbManifestEntry, 'slot'> & { slot?: MeshSlotId })[];
}
export interface GlbManifest {
  version: number;
  /** v3: slot list; each slot's parts live in `<slot>/manifest.json`. */
  slots?: string[];
  morphs?: { body: string[]; head: string[] };
  /** Legacy (v2, single file): every part inline; `_cover` bit per covering slot. */
  coverBits?: Record<string, number>;
  parts?: GlbManifestEntry[];
}

/** Legacy layer bits (single-file v2 manifests with a `_cover` body attribute). */
export const COVER_BITS: Record<string, number> = { top: 1, bottom: 2, shoes: 4, outer: 8 };

/** Decode a run-length id list [start, len, start, len, ...]. */
export function decodeRuns(runs: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < runs.length; i += 2) for (let k = 0; k < runs[i + 1]!; k++) out.push(runs[i]! + k);
  return out;
}

const templates = new Map<string, PartTemplate>();
/** Body vertex ids hidden by each loaded covering part (layer contract v3). */
const covers = new Map<string, Uint32Array>();
const key = (slot: string, id: string) => `${slot}/${id}`;
const listeners = new Set<() => void>();
let version = 0;

/** True once the GLB for slot/id has been loaded (before that, the preset renders its fallback). */
export function isGlbPartLoaded(slot: MeshSlotId, id: string): boolean {
  return templates.has(key(slot, id));
}

/** Increments whenever GLB parts finish loading — include in rebuild/thumbnail cache keys. */
export function glbPartsVersion(): number {
  return version;
}

/** Subscribe to "GLB parts loaded" (rebuild the preview / invalidate thumbnails). Returns unsubscribe. */
export function onGlbPartsLoaded(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** True when the loaded template of `slot/id` has the 3D face (eye / brow / mouth / tongue meshes, Q67). */
export function glbFace3D(slot: MeshSlotId, id: string): boolean {
  const tpl = templates.get(key(slot, id));
  return !!tpl?.meshes.some((m) => m.region === 'eye' || m.region === 'brow' || m.region === 'mouth' || m.region === 'tongue' || m.region === 'blush');
}

let staleCovers: string[] = [];
let loadedBodyHash: string | undefined;
/** bodyHash of the loaded body GLB (manifest), undefined before loading / for legacy manifests. */
export function glbBodyHash(): string | undefined {
  return loadedBodyHash;
}
/** Covering parts whose cover ids were ignored at the last load (exported against another body). */
export function staleCoverParts(): readonly string[] {
  return staleCovers;
}

/** Register a GLB-backed preset (source 'glb'). Until its template is set it renders `fallback`. */
export function registerGlbPreset(info: GlbPartInfo): PartPreset {
  const existing = getPreset(info.slot, info.id);
  if (existing) {
    if (existing.source !== 'glb') throw new Error(`GLB preset ${key(info.slot, info.id)} clashes with a procedural preset`);
    return existing;
  }
  return registerPreset({
    id: info.id,
    label: info.label,
    slot: info.slot,
    source: 'glb',
    build(ctx, params) {
      const tpl = templates.get(key(info.slot, info.id));
      if (tpl) {
        const cover = coverMask(ctx.config, COVER_BITS, (s, id) => s !== info.slot && templates.has(key(s, id)));
        return buildFromTemplate(ctx, info.slot, params, tpl, { cover, coverIds: hiddenBodyIds(ctx.config, info.slot) });
      }
      const fb = info.fallback ? getPreset(info.slot, info.fallback) : undefined;
      return fb && fb.source !== 'glb' ? fb.build(ctx, params) : [];
    },
    lighterTriangles(ctx) {
      const tpl = templates.get(key(info.slot, info.id));
      return tpl ? lod1Triangles(tpl, ctx) : null;
    },
    tierTriangles(ctx, _params, tier) {
      const tpl = templates.get(key(info.slot, info.id));
      return tpl ? tierTriangles(tpl, ctx, tier) : null;
    },
    tierOf(ctx) {
      const tpl = templates.get(key(info.slot, info.id));
      return tpl ? builtTier(tpl, ctx.detail) : 'std';
    },
  });
}

/** Parse a GLB buffer (browser or Node) into a scene graph. */
export async function parseGlb(buffer: ArrayBuffer): Promise<THREE.Object3D> {
  const gltf = await new GLTFLoader().parseAsync(buffer, '');
  return gltf.scene;
}

/** Attach a loaded GLB scene to its preset (registering the preset if the manifest adds a new one). */
export function setGlbPartScene(info: GlbPartInfo & { facePlate?: FacePlateInfo }, scene: THREE.Object3D): void {
  registerGlbPreset(info);
  templates.set(key(info.slot, info.id), templateFromScene(scene, key(info.slot, info.id), info.facePlate));
}

/** Union of the body vertex ids hidden by the equipped, loaded covering parts (null = nothing hidden). */
function hiddenBodyIds(config: import('../../config/schema').CharacterConfig, forSlot: MeshSlotId): Uint8Array | null {
  if (forSlot !== 'body') return null;
  let mask: Uint8Array | null = null;
  for (const s of COVERING_SLOTS) {
    const ids = covers.get(key(s, config[s].preset));
    if (!ids || config[s].preset === 'none') continue;
    let max = 0;
    for (const v of ids) max = Math.max(max, v);
    if (!mask || mask.length <= max) {
      const m: Uint8Array = new Uint8Array(Math.max(max + 1, mask?.length ?? 0));
      if (mask) m.set(mask);
      mask = m;
    }
    for (const v of ids) mask[v] = 1;
  }
  return mask;
}

export type FetchBuffer = (path: string) => Promise<ArrayBuffer>;

/**
 * Load the manifest and every GLB it lists, then register/attach them. Failed parts are
 * reported via `onError` and keep their procedural fallback. Resolves to the number loaded.
 */
export async function loadGlbParts(fetchBuffer: FetchBuffer, onError: (e: unknown, file: string) => void = (e, f) => console.warn(`[glb parts] ${f}:`, e)): Promise<number> {
  const manifest = JSON.parse(new TextDecoder().decode(await fetchBuffer('manifest.json'))) as GlbManifest;
  if (manifest.coverBits) Object.assign(COVER_BITS, manifest.coverBits);
  let all: GlbManifestEntry[] = manifest.parts ?? [];
  if (manifest.slots) {
    const frags = await Promise.all(manifest.slots.map(async (slot) => {
      try {
        const f = JSON.parse(new TextDecoder().decode(await fetchBuffer(`${slot}/manifest.json`))) as GlbSlotFragment;
        return f.parts.map((p): GlbManifestEntry => ({
          ...p, slot: f.slot ?? (slot as MeshSlotId), file: `${slot}/${p.file}`, bodyHash: f.bodyHash,
        }));
      } catch (err) {
        onError(err, `${slot}/manifest.json`);
        return [];
      }
    }));
    all = all.concat(frags.flat());
  }
  const entries = all.filter((p) => (MESH_SLOTS as readonly string[]).includes(p.slot));
  // Cover ids are body vertex ids: only valid against the body they were computed for. A covering part exported
  // against an older body (stale bodyHash, e.g. between a body re-publish and the clothing re-export) would cull
  // the wrong body triangles (holes), so its cover ids are ignored (skin just stays under the layer) + a warning.
  const bodyHash = entries.find((p) => p.slot === 'body')?.bodyHash;
  loadedBodyHash = bodyHash ?? loadedBodyHash;
  const staleCover = (e: GlbManifestEntry) => !!(e.coverBody && bodyHash && e.bodyHash && e.bodyHash !== bodyHash);
  const stale = entries.filter(staleCover);
  staleCovers = stale.map((e) => `${e.slot}/${e.id}`);
  if (stale.length) console.warn(`[glb parts] cover ids computed against body ${stale[0]!.bodyHash}, current body ${bodyHash}: not culling under ${staleCovers.join(', ')}`);
  const results = await Promise.all(entries.map(async (e) => {
    try {
      setGlbPartScene(e, await parseGlb(await fetchBuffer(e.file)));
      if (e.coverBody && !staleCover(e)) covers.set(key(e.slot, e.id), Uint32Array.from(decodeRuns(e.coverBody)));
      else covers.delete(key(e.slot, e.id));
      return 1;
    } catch (err) {
      onError(err, e.file);
      return 0;
    }
  }));
  const n = results.reduce<number>((a, b) => a + b, 0);
  if (n > 0) {
    version++;
    listeners.forEach((cb) => cb());
  }
  return n;
}

/** Browser loader: fetch from `<base>parts/v2/`. */
export function fetchFromUrl(base: string): FetchBuffer {
  return async (path) => {
    const res = await fetch(base + path);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${base + path}`);
    return res.arrayBuffer();
  };
}

// v2 presets exist from the start (default config ids always resolve).
V2_PARTS.forEach(registerGlbPreset);
