/**
 * Offscreen thumbnail renderer (browser only). ONE shared WebGLRenderer on a detached canvas,
 * lit like the main viewport. Each call builds the character, poses it, frames the region,
 * renders, reads back a data URL and disposes everything it built.
 */
import * as THREE from 'three';
import '../parts';
import type { CharacterConfig, HandSide, PoseId } from '../config/schema';
import { applyHands, handShowcase } from '../hands';
import { applyPose, poseFitOf } from '../pose';
import { boneName, type BodyBoneId, type BoneId } from '../rig/bones';
import { buildCharacter } from '../build/buildCharacter';
import { createFaceMaterial } from '../face';
import { MaterialFactory, type MaterialMode } from '../parts/materials';
import { fitCamera, frameBox } from './framing';
import type { Region } from './keys';
import { COZY, addThreePointLights, configureKeyShadow, createCozyEnvironment, type ShadowQuality } from '../ui/lighting/cozy';
import { applyViewMode, type ViewMode } from '../ui/viewModes';
import { groundInfo, isAirborne, plantFeet, sampleClip } from '../ik/ground';

export interface ThumbSpec {
  config: CharacterConfig;
  mode: MaterialMode;
  region: Region;
  /** Pose: clip name + time as a fraction of its duration. Default idle @ 0. */
  clip?: string;
  clipFraction?: number;
  handSocket?: 'hand_L' | 'hand_R';
  /** Static pose preset instead of a clip (pose cards). */
  pose?: PoseId;
  /** Gesture cards: hold this hand up (handShowcase) and frame it tightly. Implies no clip. */
  showHand?: HandSide;
  /** Output size in px (square). */
  size?: number;
  /** View menu settings for screenshots (Q66/Q69). Default: shaded, no shadows (cheap cards). */
  view?: { mode?: ViewMode; weightBone?: number; shadows?: ShadowQuality | null };
}

const FOV = 30;
const DEFAULT_SIZE = 192;

interface Shared {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  key: THREE.DirectionalLight;
}

let shared: Shared | null = null;
let unavailable = false;

function getShared(): Shared | null {
  if (shared || unavailable) return shared;
  if (typeof document === 'undefined') {
    unavailable = true;
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    const renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'low-power',
    });
    renderer.setPixelRatio(1);
    renderer.setClearColor(0x000000, 0);
    // Same tone mapping as the main viewport's cozy look.
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = COZY.exposure;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      disposeThumbRenderer();
    });

    const scene = new THREE.Scene();
    // Soft room environment + three-point rig, matching src/ui/lighting (no shadows/AO by default: cheap cards).
    scene.environment = createCozyEnvironment(renderer);
    scene.environmentIntensity = COZY.envIntensity;
    const key = addThreePointLights(scene);
    renderer.shadowMap.type = THREE.PCFShadowMap;

    shared = { renderer, scene, camera: new THREE.PerspectiveCamera(FOV, 1, 0.01, 20), key };
  } catch (e) {
    console.warn('[thumbs] WebGL unavailable, option cards fall back to labels', e);
    unavailable = true;
  }
  return shared;
}

/**
 * Materials are cached across renders (consecutive thumbnails share colours) and released
 * by `releaseThumbMaterials()` when the queue drains, or when mode/face change.
 */
interface MatCtx {
  mode: MaterialMode;
  faceKey: string;
  face: THREE.MeshStandardMaterial | null;
  factory: MaterialFactory;
}
let matCtx: MatCtx | null = null;

function materialsFor(mode: MaterialMode, face: CharacterConfig['face']): MaterialFactory {
  const faceKey = JSON.stringify(face);
  if (matCtx && matCtx.mode === mode && matCtx.faceKey === faceKey) return matCtx.factory;
  releaseThumbMaterials();
  let faceMat: THREE.MeshStandardMaterial | null = null;
  try {
    faceMat = createFaceMaterial(face);
  } catch {
    faceMat = null;
  }
  matCtx = { mode, faceKey, face: faceMat, factory: new MaterialFactory({ mode, faceMaterial: faceMat }) };
  return matCtx.factory;
}

export function releaseThumbMaterials(): void {
  if (!matCtx) return;
  matCtx.factory.dispose();
  matCtx.face?.map?.dispose();
  matCtx.face?.dispose();
  matCtx = null;
}

export function thumbRendererAvailable(): boolean {
  return getShared() !== null;
}

/** Tight box around one hand (wrist + every finger joint), padded for the finger volume. */
function handBox(built: ReturnType<typeof buildCharacter>, side: HandSide): THREE.Box3 {
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  const prefix = side === 'L' ? 'LeftHand' : 'RightHand';
  for (const id of Object.keys(built.rig.bones)) {
    if (id.startsWith(prefix)) box.expandByPoint(built.rig.bones[id as BoneId].getWorldPosition(v));
  }
  // Joint 3 is the last finger bone: extend past it so (pointing) fingertips aren't cropped.
  const wrist = built.rig.bones[prefix as BoneId].getWorldPosition(new THREE.Vector3());
  const tip = built.rig.bones[`${prefix}Middle3` as BoneId].getWorldPosition(new THREE.Vector3());
  box.expandByPoint(wrist.lerp(tip, 1.35));
  return box.expandByScalar(built.rig.dims.handSize * 0.38);
}

/**
 * Pose a freshly built character for a card (no WebGL; exported for tests): pose preset (the fitted values of
 * src/pose) / gesture showcase / clip at `clipFraction` (sampled directly), finger gestures, then foot planting
 * like the viewport and export (Q68a).
 */
export function poseForThumbnail(built: ReturnType<typeof buildCharacter>, spec: Pick<ThumbSpec, 'config' | 'pose' | 'showHand' | 'clip' | 'clipFraction'>): void {
  const ground = spec.showHand ? null : groundInfo(built.meshes, built.rig); // rest pose: before posing
  const still = spec.pose !== undefined || spec.showHand !== undefined;
  const clip = still ? undefined : built.clips.find((c) => c.name === (spec.clip ?? 'idle'));
  if (spec.pose) applyPose(built.skeleton, spec.pose, { dims: built.rig.dims, fit: poseFitOf(spec.config.body) });
  if (spec.showHand) {
    const e = new THREE.Euler();
    for (const [id, r] of Object.entries(handShowcase(spec.showHand, spec.config.hands[spec.showHand].gesture).pose) as [BodyBoneId, [number, number, number]][]) {
      const deg = THREE.MathUtils.degToRad;
      built.skeleton.getBoneByName(boneName(id))?.quaternion.setFromEuler(e.set(deg(r[0]), deg(r[1]), deg(r[2])));
    }
  }
  if (still) applyHands(built.skeleton, spec.config.hands);
  const t = clip ? clip.duration * Math.min(1, Math.max(0, spec.clipFraction ?? 0)) : 0;
  if (clip) sampleClip(clip, t, (n) => built.skeleton.getBoneByName(n));
  built.root.updateMatrixWorld(true);
  if (ground) {
    plantFeet(built.rig, ground, { airborne: clip ? isAirborne(clip.name, t) : false });
    built.root.updateMatrixWorld(true);
  }
}

/** Render one thumbnail to a PNG data URL. Throws if WebGL is unavailable. */
export function renderThumbnail(spec: ThumbSpec): string {
  const s = getShared();
  if (!s) throw new Error('Thumbnail renderer unavailable');
  const size = spec.size ?? DEFAULT_SIZE;
  const { renderer, scene, camera, key } = s;
  const shadow = spec.view?.shadows ?? null;
  renderer.shadowMap.enabled = !!shadow;
  key.castShadow = !!shadow;
  if (shadow) configureKeyShadow(key, shadow);

  const built = buildCharacter(spec.config, {
    materials: materialsFor(spec.mode, spec.config.face),
    onMissingPreset: () => {},
  });
  let restoreView = () => {};
  try {
    poseForThumbnail(built, spec);

    const box = spec.showHand ? handBox(built, spec.showHand) : frameBox(built, spec.region, spec.handSocket);
    const frame = fitCamera(box, spec.region, FOV, 1.08, spec.showHand ? handShowcase(spec.showHand, spec.config.hands[spec.showHand].gesture).view : undefined);
    camera.position.copy(frame.position);
    camera.near = frame.near;
    camera.far = frame.far;
    camera.aspect = 1;
    camera.updateProjectionMatrix();
    camera.lookAt(frame.target);

    renderer.setSize(size, size, false);
    scene.add(built.root);
    if (shadow) built.root.traverse((o) => { o.castShadow = o.receiveShadow = (o as THREE.Mesh).isMesh; });
    restoreView = applyViewMode(built.root, spec.view?.mode ?? 'shaded', { bone: spec.view?.weightBone });
    renderer.render(scene, camera);
    return renderer.domElement.toDataURL('image/png');
  } finally {
    restoreView();
    scene.remove(built.root);
    built.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    built.skeleton.dispose();
  }
}

export function disposeThumbRenderer(): void {
  releaseThumbMaterials();
  if (shared) {
    shared.scene.environment?.dispose();
    shared.renderer.dispose();
    shared = null;
  }
}
