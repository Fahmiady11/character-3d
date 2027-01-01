import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls, TransformControls } from '@react-three/drei';
import '../parts';
import { NONE, isAccessorySlot, type AccessorySlotId, type CharacterConfig, type FaceConfig } from '../config';
import { buildCharacter, type BuiltCharacter } from '../build/buildCharacter';
import { glbPartsVersion, onGlbPartsLoaded } from '../parts/glb';
import { MaterialFactory, collectMaterials, type MaterialMode } from '../parts/materials';
import { editorStore, useEditor } from '../store/editorStore';
import { disposeFaceMaterial, makeFaceMaterial } from './faceBridge';
import { previewStore, usePreview } from './previewStore';
import { CozyEffects, CozyLighting } from './lighting/CozyLighting';
import { applyHands } from '../hands';
import { poseFitOf } from '../pose';
import { groundInfo } from '../ik/ground';
import { collectGripTargets } from '../ik/grip';
import { poseFrame } from '../ik/pose';
import { EFFECTOR_IDS } from '../config';
import { PoseHandles, ikBases } from './PoseHandles';
import { applyFaceWeights, blinkWeight, faceMorphMeshes, faceWeights, isFace3D } from '../face';
import { BONE_INDEX } from '../rig/bones';
import { applyViewMode } from './viewModes';
import { focusTarget } from './lighting/focus';
import { HairSpring } from '../anim/spring';
import { isFaceShapeKey } from '../face/blendshapes';
import { previewWeights } from '../face/rigControls';
import { FaceControls, RigOverlay } from './RigView';

/**
 * Face material that is rebuilt (and the old one disposed) whenever the face config changes.
 * Created in an effect, not useMemo/useState initialisers, so StrictMode's double
 * invocation cannot leak an orphaned canvas texture.
 */
function useFaceMaterial(face: FaceConfig): THREE.Material | null {
  const key = JSON.stringify(face);
  const [mat, setMat] = useState<THREE.Material | null>(null);
  const committed = useRef<THREE.Material | null>(null);

  useEffect(() => {
    const m = makeFaceMaterial(JSON.parse(key) as FaceConfig);
    setMat(m);
    // Never committed (StrictMode re-run / superseded before render): dispose now.
    // Committed ones are disposed by the effect below once their successor is on screen.
    return () => {
      if (committed.current !== m) disposeFaceMaterial(m);
    };
  }, [key]);

  useEffect(() => {
    committed.current = mat;
    return () => disposeFaceMaterial(mat);
  }, [mat]);

  return mat;
}

function useMaterialFactory(mode: MaterialMode, faceMaterial: THREE.Material | null): MaterialFactory {
  const factory = useMemo(() => new MaterialFactory({ mode, faceMaterial }), [mode, faceMaterial]);
  useEffect(() => () => factory.dispose(), [factory]);
  return factory;
}

function Character({ built }: { built: BuiltCharacter }) {
  const storeAnim = useEditor((s) => s.anim);
  const hands = useEditor((s) => s.config.hands);
  const pose = useEditor((s) => s.config.pose.preset);
  const body = useEditor((s) => s.config.body);
  const fit = useMemo(() => poseFitOf(body), [body]);
  const hoverClip = usePreview((s) => s.hoverClip);
  // Hovering an animation card previews that clip (always playing) without touching the store.
  const anim = hoverClip ? { ...storeAnim, clip: hoverClip, playing: true, mode: 'animate' as const } : storeAnim;
  const ik = useEditor((s) => s.config.pose.ik);
  const handheld = useEditor((s) => s.config.handheld);
  // Q68: sole shape for foot planting + prop grip targets, once per build (rest pose)
  const ground = useMemo(() => groundInfo(built.meshes, built.rig), [built]);
  const grips = useMemo(() => collectGripTargets(built.meshes, { handheld }), [built, handheld]);
  // Q67: 3D face (feature-detected: ARKit morphs / eye-brow-mouth meshes); the atlas path stays otherwise
  const faceCfg = useEditor((s) => s.config.face);
  const faceMeshes = useMemo(() => (isFace3D(built.meshes) ? faceMorphMeshes(built.meshes) : []), [built]);
  // Rig view (Q78): preview-only slider / control-box overrides replace the config weights for their keys.
  const rigMode = usePreview((s) => s.view.mode === 'rig');
  const rigWeights = usePreview((s) => s.rigWeights);
  const faceBase = useMemo(() => (rigMode ? previewWeights(faceWeights(faceCfg), rigWeights) : faceWeights(faceCfg)), [faceCfg, rigMode, rigWeights]);
  useEffect(() => {
    const names = new Set<string>();
    for (const m of faceMeshes) for (const k of Object.keys(m.morphTargetDictionary ?? {})) if (isFaceShapeKey(k)) names.add(k);
    previewStore.getState().setRigShapes([...names].sort());
  }, [faceMeshes]);
  // Q74: hair secondary motion (null without hair bones); reset whenever it is switched back on
  const hairOn = usePreview((s) => s.view.hairPhysics);
  const spring = useMemo(() => HairSpring.create(built.rig), [built]);
  useEffect(() => spring?.reset(), [spring, hairOn]);
  const clockRef = useRef(0);
  // Keep the playhead across rebuilds (e.g. while dragging a slider). Clips are sampled directly (no mixer):
  // the per-frame IK rewrites leg bones, and AnimationMixer skips re-writing values that didn't change.
  const timeRef = useRef(0);
  const clip = useMemo(() => built.clips.find((k) => k.name === anim.clip) ?? null, [built, anim.clip]);

  useEffect(() => {
    built.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
  }, [built]);

  useEffect(() => () => {
    built.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    built.skeleton.dispose(); // frees the bone texture
  }, [built]);

  useFrame((_, dt) => {
    if (anim.mode === 'animate' && clip && anim.playing) {
      timeRef.current = (timeRef.current + Math.min(dt, 0.1) * anim.speed) % (clip.duration || 1); // paused = frozen
    }
    // rest → pose / clip → foot planting → dragged effectors (pose mode) → prop grips
    const base = poseFrame(built.rig, {
      mode: anim.mode === 'pose' ? 'pose' : 'animate', pose, fit, clip, time: timeRef.current, ground, ik, grips,
    });
    for (const id of EFFECTOR_IDS) ikBases[id].copy(base[id]);
    // Finger gestures layer over whatever the clip/pose did (clips never key finger bones).
    applyHands(built.skeleton, hands);
    // hair spring last: it reads the final Head motion and writes hair bones only (poseFrame reset them to rest)
    if (spring && hairOn) spring.step(dt);
    // 3D face: expression weights + the idle blink (Q67)
    if (faceMeshes.length) {
      clockRef.current += dt;
      const idle = anim.mode === 'animate' && clip?.name === 'idle';
      const blink = idle ? blinkWeight(clockRef.current) : 0;
      const w = blink
        ? { ...faceBase, eyeBlinkLeft: Math.min(1, (faceBase.eyeBlinkLeft ?? 0) + blink), eyeBlinkRight: Math.min(1, (faceBase.eyeBlinkRight ?? 0) + blink) }
        : faceBase;
      applyFaceWeights(faceMeshes, w);
    }
    // depth-of-field focus follows the FACE (face socket on the Head bone, Q69) — the Head joint itself sits at
    // the base of the skull, ~15 cm behind/below the eyes
    const face = built.rig.sockets.face;
    const head = built.skeleton.bones[face.boneIndex];
    if (head) {
      head.updateWorldMatrix(true, false);
      focusTarget.setFromMatrixPosition(face.matrix).applyMatrix4(head.matrixWorld);
    }
  });

  return <primitive object={built.root} />;
}

/**
 * TransformControls on the active accessory. The handle lives in a persistent
 * anchor (not inside the rebuilt character) so drags survive rebuilds; the anchor
 * follows the socket's bone every frame.
 */
function AccessoryGizmo({ built, slot }: { built: BuiltCharacter; slot: AccessorySlotId }) {
  const sel = useEditor((s) => s.config[slot]);
  const mode = useEditor((s) => s.gizmoMode);
  const [anchor] = useState(() => {
    const g = new THREE.Group();
    g.matrixAutoUpdate = false;
    return g;
  });
  const [handle] = useState(() => new THREE.Object3D());
  const dragging = useRef(false);

  useEffect(() => {
    anchor.add(handle);
    return () => {
      anchor.remove(handle);
    };
  }, [anchor, handle]);

  // Sync handle from config when not dragging (undo/redo, sliders, rebuilds).
  useEffect(() => {
    if (dragging.current) return;
    handle.position.set(...sel.offset);
    handle.rotation.set(...sel.rotation);
    handle.scale.setScalar(sel.scale);
  }, [handle, sel.offset, sel.rotation, sel.scale]);

  const socket = built.rig.sockets[sel.socket];
  useFrame(() => {
    const bone = built.skeleton.bones[socket.boneIndex];
    if (!bone) return;
    bone.updateWorldMatrix(true, false);
    anchor.matrix.multiplyMatrices(bone.matrixWorld, socket.matrix);
    anchor.matrixWorldNeedsUpdate = true;
  });

  const lastScale = useRef(sel.scale);
  const onChange = () => {
    if (!dragging.current) return;
    let s = lastScale.current;
    if (mode === 'scale') {
      // Uniform scale: take whichever axis moved the most.
      const comps = [handle.scale.x, handle.scale.y, handle.scale.z];
      s = comps.reduce((a, b) => (Math.abs(b - lastScale.current) > Math.abs(a - lastScale.current) ? b : a));
      s = Math.min(4, Math.max(0.1, s));
      handle.scale.setScalar(s);
    }
    const r = (n: number) => Math.round(n * 1000) / 1000;
    editorStore.getState().update((d) => {
      const a = d[slot];
      a.offset = [r(handle.position.x), r(handle.position.y), r(handle.position.z)];
      a.rotation = [r(handle.rotation.x), r(handle.rotation.y), r(handle.rotation.z)];
      a.scale = r(s);
    }, { coalesce: `gizmo:${slot}` });
  };

  return (
    <>
      <primitive object={anchor} />
      <TransformControls
        object={handle}
        mode={mode === 'off' ? 'translate' : mode}
        size={0.6}
        space="local"
        onMouseDown={() => {
          dragging.current = true;
          lastScale.current = handle.scale.x;
        }}
        onMouseUp={() => {
          dragging.current = false;
          editorStore.getState().endCoalesce();
        }}
        onObjectChange={onChange}
      />
    </>
  );
}

function Scene() {
  const config = useEditor((s) => s.config);
  const mode = useEditor((s) => s.previewMode);
  const activeSlot = useEditor((s) => s.activeSlot);
  const face = useFaceMaterial(config.face);
  const materials = useMaterialFactory(mode, face);
  // Rebuild when GLB parts finish loading (presets render procedural fallbacks until then).
  const glbVersion = useSyncExternalStore(onGlbPartsLoaded, glbPartsVersion);
  // Quality tier (Q77): HI by default (per-part STD fallback, HI_BUDGET drop to STD); thumbnails stay STD.
  const quality = usePreview((s) => s.view.quality);
  const built = useMemo(
    () => buildCharacter(config as CharacterConfig, { materials, onMissingPreset: () => {}, quality }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config, materials, glbVersion, quality],
  );
  // Once a build is on screen, drop cached materials it doesn't use (old colours etc.).
  useEffect(() => {
    materials.prune(collectMaterials(built.root));
  }, [built, materials]);
  // Toolbar warns when the character needed lighter parts or is still over the triangle budget.
  useEffect(() => previewStore.getState().setBudget(built.budget), [built]);
  // View menu mode (Q66): declared after the prune effect so prune only ever sees the build's own materials.
  const viewMode = usePreview((s) => s.view.mode);
  const weightBone = usePreview((s) => s.view.weightBone);
  useEffect(() => applyViewMode(built.root, viewMode, { bone: BONE_INDEX[weightBone] }), [built, viewMode, weightBone]);
  const gizmoOn = useEditor((s) => s.gizmoMode !== 'off');
  const gizmoSlot = gizmoOn && isAccessorySlot(activeSlot) && config[activeSlot].preset !== NONE ? activeSlot : null;

  return (
    <>
      <Character built={built} />
      {gizmoSlot && <AccessoryGizmo key={gizmoSlot} built={built} slot={gizmoSlot} />}
      {viewMode === 'rig' && <RigOverlay built={built} />}
      {viewMode === 'rig' && <FaceControls built={built} />}
      <PoseHandles rigView={viewMode === 'rig'} />
    </>
  );
}

export function Viewport() {
  return (
    <Canvas
      dpr={[1, Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)]}
      shadows={{ type: THREE.PCFShadowMap }}
      gl={{ antialias: true, toneMapping: THREE.AgXToneMapping, toneMappingExposure: 1 }}
      camera={{ position: [1.2, 1.0, 1.8], fov: 40 }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <CozyLighting />
      <Scene />
      <OrbitControls makeDefault target={[0, 0.5, 0]} enableDamping minDistance={0.6} maxDistance={5} />
      <CozyEffects />
    </Canvas>
  );
}
