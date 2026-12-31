import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { toStandard } from './materials';

export interface ExportOptions {
  /** Uniform scale applied to the exported root. Default 1. */
  scale?: number;
  /** Clips to embed. Default: none. */
  clips?: THREE.AnimationClip[];
  /** Merged into the exported root node's glTF `extras` (GLTFLoader → that node's `userData`). */
  extras?: Record<string, unknown>;
}

/**
 * Export a built character to binary glTF (.glb). Works on a clone so the
 * preview scene (and its toon materials / current pose) is untouched.
 * The clone is reset to rest pose before export.
 */
export async function exportGlb(root: THREE.Object3D, opts: ExportOptions = {}): Promise<ArrayBuffer> {
  const copy = cloneSkinned(root);

  const converted = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const convert = (m: THREE.Material) => {
    let c = converted.get(m);
    if (!c) {
      c = toStandard(m);
      recordAtlasFlip(m, c);
      converted.set(m, c);
    }
    return c;
  };
  // Rest pose first, at the original root transform: skeleton.pose() derives bone locals
  // from the bind-time world matrices, so scaling the root beforehand would bake the
  // inverse scale into the root bone.
  copy.updateMatrixWorld(true);
  const posed = new Set<THREE.Skeleton>();
  const flipped = new Set<THREE.Material>();
  copy.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material);
      if (ensureTangents(mesh) === 'added') {
        // three renders tangent-less normal maps with the green channel negated (GLTFLoader stores normalScale.y < 0
        // for them); with explicit tangents the glTF convention is a positive scale. Flip once per material.
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          const ns = (m as THREE.MeshStandardMaterial).normalScale;
          if (!(m as THREE.MeshStandardMaterial).normalMap || flipped.has(m)) continue;
          ns.y = -ns.y;
          flipped.add(m);
        }
      }
    }
    const sk = (o as THREE.SkinnedMesh).isSkinnedMesh ? (o as THREE.SkinnedMesh).skeleton : null;
    if (sk && !posed.has(sk)) {
      sk.pose();
      posed.add(sk);
    }
  });
  if (opts.extras) copy.userData = { ...copy.userData, ...structuredClone(opts.extras) };
  copy.scale.multiplyScalar(opts.scale ?? 1);
  copy.updateMatrixWorld(true);

  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(copy, {
    binary: true,
    animations: opts.clips ?? [],
    onlyVisible: true,
  });
  converted.forEach((m) => m.dispose());
  if (!(result instanceof ArrayBuffer)) throw new Error('exportGlb: expected binary output');
  return result;
}

/**
 * glTF normalTexture is tangent-space: write TANGENT attributes for every normal-mapped mesh (Q66) so engines
 * don't have to regenerate them. Computed on a geometry copy (the preview geometry stays untouched) with
 * three's per-vertex tangent generator (Lengyel; w = handedness), which matches MikkTSpace on the smooth,
 * non-mirrored clay UVs.
 */
export function ensureTangents(mesh: THREE.Mesh): 'added' | 'present' | false {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  if (!mats.some((m) => (m as THREE.MeshStandardMaterial).normalMap)) return false;
  const g = mesh.geometry;
  if (g.getAttribute('tangent')) return 'present';
  if (!g.getAttribute('uv') || !g.getAttribute('normal') || !g.getAttribute('position')) return false;
  const copy = g.clone();
  if (!copy.index) copy.setIndex([...Array(copy.getAttribute('position').count).keys()]);
  copy.computeTangents();
  repairTangents(copy);
  mesh.geometry = copy;
  return 'added';
}

/** Degenerate UV triangles leave zero/NaN tangents: replace them by any unit vector ⟂ normal (w = +1). */
function repairTangents(g: THREE.BufferGeometry): void {
  const t = g.getAttribute('tangent') as THREE.BufferAttribute;
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const tv = new THREE.Vector3();
  const nv = new THREE.Vector3();
  for (let i = 0; i < t.count; i++) {
    tv.fromBufferAttribute(t, i);
    const len = tv.length();
    if (len > 1e-6 && Number.isFinite(len) && Number.isFinite(t.getW(i))) continue;
    nv.fromBufferAttribute(n, i).normalize();
    tv.set(1, 0, 0);
    if (Math.abs(nv.x) > 0.9) tv.set(0, 1, 0);
    tv.addScaledVector(nv, -tv.dot(nv)).normalize();
    t.setXYZW(i, tv.x, tv.y, tv.z, 1);
  }
}

/**
 * GLTFExporter bakes `map.flipY` into the stored image and GLTFLoader loads with flipY=false,
 * so the loaded texture needs the cell offsets of the *original* flipY. Record it in the
 * face atlas extras so face-helper.js picks the right rows after a round-trip.
 */
function recordAtlasFlip(src: THREE.Material, out: THREE.MeshStandardMaterial): void {
  const atlas = out.userData.faceAtlas as { flipY?: boolean } | undefined;
  const map = (src as THREE.Material & { map?: THREE.Texture | null }).map;
  if (atlas && typeof atlas === 'object' && map && typeof atlas.flipY !== 'boolean') atlas.flipY = map.flipY;
}

/** Browser helper: trigger a download of the GLB. */
export function downloadBlob(data: BlobPart, filename: string, type = 'model/gltf-binary'): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
