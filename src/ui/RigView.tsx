import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import type { BuiltCharacter } from '../build/buildCharacter';
import { faceWeights } from '../face';
import { FACE_CONTROLS, controlKeys, controlValue, controlWeights, formatControl, previewWeights, type FaceControl } from '../face/rigControls';
import { useEditor } from '../store/editorStore';
import { previewStore, usePreview } from './previewStore';
import { SkeletonOverlay } from './rig/skeletonOverlay';
import { faceAnchors, facesCamera, headSkinMatrix } from './rig/faceAnchors';

/** Rig view (Q78): skeleton lines + joint dots over the model, following the animated skeleton every frame. */
export function RigOverlay({ built }: { built: BuiltCharacter }) {
  // Rebuilt per build; hair / face bones are appended to the skeleton during the build, so they are included.
  const overlay = useMemo(() => new SkeletonOverlay(built.skeleton), [built]);
  useEffect(() => () => overlay.dispose(), [overlay]);
  useFrame(() => overlay.update()); // mounted after <Character>, so it runs after the pose (same priority, mount order)
  return <primitive object={overlay.object} />;
}

const BOX = 26; // px, expanded box
const DOT = 8; // px, collapsed dot

/**
 * One control (Html overlay, projected from its 3D anchor): a small dot; hovering or selecting it expands it into a
 * semi-transparent box with a knob at the control's current value. Dragging sets the rig overrides.
 */
function ControlBox({ control, anchor, selected, onSelect, register }: {
  control: FaceControl; anchor: THREE.Object3D; selected: boolean; onSelect(id: string | null): void;
  register(id: string, el: HTMLDivElement | null): void;
}) {
  const face = useEditor((s) => s.config.face);
  const overrides = usePreview((s) => s.rigWeights);
  const shapes = usePreview((s) => s.rigShapes);
  const keys = useMemo(() => controlKeys(control), [control]);
  const available = keys.some((k) => shapes.includes(k));
  const w = useMemo(() => previewWeights(faceWeights(face), overrides), [face, overrides]);
  const [u, v] = controlValue(control, w);
  const edited = keys.some((k) => k in overrides);
  const [drag, setDrag] = useState(false);
  const [hover, setHover] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const open = available && (hover || selected || drag);

  const setFrom = (e: React.PointerEvent) => {
    const r = boxRef.current!.getBoundingClientRect();
    const nu = control.x ? ((e.clientX - r.left) / r.width) * 2 - 1 : 0;
    const nv = control.y ? 1 - ((e.clientY - r.top) / r.height) * 2 : 0;
    const q = (n: number) => Math.round(Math.min(1, Math.max(-1, n)) * 100) / 100;
    previewStore.getState().setRigWeights(controlWeights(control, q(nu), q(nv)));
  };
  const size = (axis: boolean) => (open ? (axis ? BOX : 8) : DOT);
  return (
    <primitive object={anchor}>
      <Html center zIndexRange={[20, 10]} style={{ pointerEvents: 'auto' }}>
        <div className="rig-ctl-wrap" ref={(el) => register(control.id, el)}>
          <div
            ref={boxRef}
            className={`rig-ctl${open ? ' open' : ''}${available ? '' : ' unavailable'}${drag ? ' dragging' : ''}${edited ? ' edited' : ''}`}
            style={{ width: size(!!control.x), height: size(!!control.y) }}
            title={available ? control.label : `${control.label}: no matching blendshapes on this character`}
            onPointerEnter={() => setHover(true)}
            onPointerLeave={() => setHover(false)}
            onPointerDown={(e) => {
              if (!available) return;
              e.stopPropagation();
              onSelect(control.id);
              if (!open) return; // first press on a dot just opens it
              (e.target as HTMLElement).setPointerCapture(e.pointerId);
              setDrag(true);
              setFrom(e);
            }}
            onPointerMove={(e) => { if (drag) setFrom(e); }}
            onPointerUp={(e) => {
              if ((e.target as HTMLElement).hasPointerCapture?.(e.pointerId)) (e.target as HTMLElement).releasePointerCapture(e.pointerId);
              setDrag(false);
            }}
            onDoubleClick={() => previewStore.getState().resetRig(keys)}
          >
            {open && <span className="rig-knob" style={{ left: `${((u + 1) / 2) * 100}%`, top: `${((1 - v) / 2) * 100}%` }} />}
            {open && <span className="rig-tip">{control.label}: {formatControl(control, u, v)}</span>}
          </div>
        </div>
      </Html>
    </primitive>
  );
}

/**
 * On-face controls (Q78): each anchored to its real feature (eye / brow / mouth mesh centroids of this build, socket
 * fallback; src/ui/rig/faceAnchors.ts), carried by the Head bone's skinning matrix every frame so they stay on the
 * features in any view / animation, and hidden while the face is turned away from the camera. Click a dot to select
 * it (stays open), click empty space / Esc to deselect; double-click resets its keys.
 */
export function FaceControls({ built }: { built: BuiltCharacter }) {
  const camera = useThree((s) => s.camera);
  const [selected, setSelected] = useState<string | null>(null);
  const anchors = useMemo(() => FACE_CONTROLS.map(() => {
    const g = new THREE.Group();
    g.matrixAutoUpdate = false;
    return g;
  }), []);
  const rest = useMemo(() => faceAnchors(built.meshes, built.rig), [built]);
  const els = useRef(new Map<string, HTMLDivElement>());
  const register = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) els.current.set(id, el);
    else els.current.delete(id);
  }, []);
  const skin = useMemo(() => new THREE.Matrix4(), []);
  const p = useMemo(() => new THREE.Vector3(), []);
  const cam = useMemo(() => new THREE.Vector3(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSelected(null); };
    const onDown = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest?.('.rig-ctl')) setSelected(null); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, []);
  useFrame(() => {
    headSkinMatrix(built.skeleton, built.rig.sockets.face.boneIndex, skin);
    camera.getWorldPosition(cam);
    FACE_CONTROLS.forEach((c, i) => {
      p.copy(rest[c.id]!).applyMatrix4(skin);
      const a = anchors[i]!;
      a.matrix.makeTranslation(p.x, p.y, p.z);
      a.matrixWorldNeedsUpdate = true;
      const el = els.current.get(c.id);
      if (el) el.classList.toggle('hidden', !facesCamera(skin, p, cam, 0.15));
    });
  });
  return (
    <>
      {FACE_CONTROLS.map((c, i) => (
        <ControlBox key={c.id} control={c} anchor={anchors[i]!} selected={selected === c.id} onSelect={setSelected} register={register} />
      ))}
    </>
  );
}
