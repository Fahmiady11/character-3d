import { useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { TransformControls } from '@react-three/drei';
import { EFFECTOR_IDS, type EffectorId } from '../config';
import { editorStore, useEditor } from '../store/editorStore';
import { previewStore, usePreview } from './previewStore';

/**
 * Effector positions of the pose preset (+ foot planting) BEFORE the custom IK, written by the Viewport each
 * frame. Custom pose offsets (config.pose.ik) are relative to these.
 */
export const ikBases: Record<EffectorId, THREE.Vector3> = {
  hand_L: new THREE.Vector3(), hand_R: new THREE.Vector3(), foot_L: new THREE.Vector3(), foot_R: new THREE.Vector3(),
};

const HANDLE_COLOR: Record<EffectorId, string> = { hand_L: '#3a86ff', hand_R: '#ff006e', foot_L: '#3a86ff', foot_R: '#ff006e' };

function targetOf(id: EffectorId, out: THREE.Vector3): THREE.Vector3 {
  const off = editorStore.getState().config.pose.ik?.[id];
  out.copy(ikBases[id]);
  return off ? out.add(new THREE.Vector3(...off)) : out;
}

/** Clickable dot on a wrist / ankle (always on top). */
function HandleDot({ id, active }: { id: EffectorId; active: boolean }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    if (ref.current) targetOf(id, ref.current.position);
  });
  return (
    <mesh ref={ref} renderOrder={10}
      onPointerDown={(e) => { e.stopPropagation(); previewStore.getState().setIkHandle(id); }}>
      <sphereGeometry args={[active ? 0.03 : 0.025, 16, 12]} />
      <meshBasicMaterial color={HANDLE_COLOR[id]} depthTest={false} transparent opacity={active ? 0.95 : 0.7} toneMapped={false} />
    </mesh>
  );
}

/** Translate gizmo on the selected effector; drags write config.pose.ik[id] (undoable, coalesced). */
function EffectorGizmo({ id }: { id: EffectorId }) {
  const [handle] = useState(() => new THREE.Object3D());
  const dragging = useRef(false);
  useFrame(() => {
    if (!dragging.current) targetOf(id, handle.position);
  });
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const onChange = () => {
    if (!dragging.current) return;
    const off = handle.position.clone().sub(ikBases[id]);
    if (off.length() > 0.95) off.setLength(0.95); // migrate keeps offsets ≤ 1 m
    editorStore.getState().update((d) => {
      d.pose.ik = { ...(d.pose.ik ?? {}), [id]: [r(off.x), r(off.y), r(off.z)] };
    }, { coalesce: `ik:${id}` });
  };
  return (
    <>
      <primitive object={handle} />
      <TransformControls object={handle} mode="translate" size={1.6} space="world"
        onMouseDown={() => { dragging.current = true; }}
        onMouseUp={() => { dragging.current = false; editorStore.getState().endCoalesce(); }}
        onObjectChange={onChange} />
    </>
  );
}

/**
 * Drag handles for the custom pose (Q68b): shown in pose mode while "Edit pose" is on, and always in the rig view
 * (Q78). Drags write config.pose.ik (undoable), which the pose mode applies.
 */
export function PoseHandles({ rigView = false }: { rigView?: boolean }) {
  const editing = usePreview((s) => s.poseEdit);
  const selected = usePreview((s) => s.ikHandle);
  const mode = useEditor((s) => s.anim.mode);
  if (!rigView && (!editing || mode !== 'pose')) return null;
  return (
    <>
      {EFFECTOR_IDS.map((id) => <HandleDot key={id} id={id} active={selected === id} />)}
      {selected && <EffectorGizmo key={selected} id={selected} />}
    </>
  );
}
