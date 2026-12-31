import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { ContactShadows } from '@react-three/drei';
import { DepthOfField, EffectComposer, N8AO, SMAA, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode, type DepthOfFieldEffect } from 'postprocessing';
import { COZY, CYC, configureKeyShadow, createCozyEnvironment, createCycGeometry } from './cozy';
import { usePreview } from '../previewStore';
import { focusTarget } from './focus';

/** Soft environment lighting, applied to scene.environment. */
function CozyEnvironment() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    const tex = createCozyEnvironment(gl);
    scene.environment = tex;
    scene.environmentIntensity = COZY.envIntensity;
    return () => {
      scene.environment = null;
      tex.dispose();
    };
  }, [gl, scene]);
  return null;
}

/** Key light: casts the PCF shadow; quality (filter radius, map size, bias) from the View menu (Q69). */
function KeyLight() {
  const view = usePreview((s) => s.view);
  const gl = useThree((s) => s.gl);
  const ref = useRef<THREE.DirectionalLight>(null);
  useEffect(() => {
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFShadowMap; // PCF soft = wider PCF radius (PCFSoftShadowMap is gone in r18x)
    gl.shadowMap.needsUpdate = true;
    if (ref.current) configureKeyShadow(ref.current, { type: view.shadowType, mapSize: view.shadowMapSize });
  }, [gl, view.shadowType, view.shadowMapSize]);
  return (
    <directionalLight
      ref={ref}
      position={[...COZY.keyPosition]}
      color={COZY.keyColor}
      intensity={COZY.keyIntensity}
      castShadow={view.shadows}
    />
  );
}

/** Curved studio backdrop (unlit background colour + shadow catcher), see createCycGeometry. */
function CycBackdrop() {
  const geom = useMemo(() => createCycGeometry(), []);
  useEffect(() => () => geom.dispose(), [geom]);
  return (
    <group position-y={CYC.y}>
      <mesh geometry={geom} renderOrder={-2}>
        <meshBasicMaterial color={COZY.background} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={geom} receiveShadow renderOrder={-1}>
        <shadowMaterial opacity={0.3} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** Three-point rig (key + fill + rim), backdrop, floor and contact shadows. Postprocessing lives in <CozyEffects/>. */
export function CozyLighting() {
  return (
    <>
      <color attach="background" args={[COZY.background]} />
      <CycBackdrop />
      <CozyEnvironment />
      <KeyLight />
      <directionalLight position={[...COZY.fillPosition]} color={COZY.fillColor} intensity={COZY.fillIntensity} />
      <directionalLight position={[...COZY.rimPosition]} color={COZY.rimColor} intensity={COZY.rimIntensity} />
      {/* The cyc floor (unlit backdrop colour + shadow catcher) is the floor: no separate disc edge. */}
      <ContactShadows position={[0, 0.001, 0]} opacity={0.45} scale={3} blur={2.4} far={0.8} resolution={512} frames={Infinity} />
    </>
  );
}

/** Depth of field focused on the head bone (Q69): the focus target follows the character every frame. */
function HeadDepthOfField() {
  const ref = useRef<DepthOfFieldEffect>(null);
  useFrame(() => {
    ref.current?.target?.copy(focusTarget);
  });
  // focus = face socket (written by the Viewport each frame), world units; the in-focus band (~±0.3 m) holds the
  // whole head crisp, shoes (~0.9 m further) go slightly soft, the cyc (5+ m) clearly soft
  return <DepthOfField ref={ref} target={[0, 0.8, 0]} focusDistance={2} focusRange={0.6} bokehScale={4} resolutionScale={0.5} />;
}

/** Half-res N8AO ambient occlusion (+ optional DoF) + AgX tone mapping (the composer disables renderer tone mapping). */
export function CozyEffects() {
  const dof = usePreview((s) => s.view.dof);
  return (
    <EffectComposer enableNormalPass={false} multisampling={0}>
      <N8AO halfRes aoRadius={0.12} distanceFalloff={0.6} intensity={2.2} quality="medium" color="#3a2f2a" />
      {dof && <HeadDepthOfField />}
      <ToneMapping mode={ToneMappingMode.AGX} />
      <SMAA />
    </EffectComposer>
  );
}
