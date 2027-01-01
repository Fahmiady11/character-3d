import { useMemo, useState } from 'react';
import { FACE_SHAPE_KEYS, faceWeights, type FaceShapeKey } from '../face/blendshapes';
import { filterShapes, previewWeights, saveRigWeights, shapeGroup } from '../face/rigControls';
import { editorStore, useEditor } from '../store/editorStore';
import { previewStore, usePreview } from './previewStore';

/**
 * Rig view (Q78) blendshape + viseme slider panel: collapsible, searchable, grouped (ARKit 52 by region, then the 15
 * visemes). Sliders edit preview-only overrides (previewStore.rigWeights); "Save to expression" writes them into
 * config.face.weights (undoable, exported). Keys the character's meshes lack are disabled.
 */
export function RigPanel() {
  const mode = usePreview((s) => s.view.mode);
  const overrides = usePreview((s) => s.rigWeights);
  const shapes = usePreview((s) => s.rigShapes);
  const face = useEditor((s) => s.config.face);
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState('');
  const base = useMemo(() => faceWeights(face), [face]);
  const w = previewWeights(base, overrides);
  const keys = filterShapes(query, FACE_SHAPE_KEYS);
  const groups = useMemo(() => {
    const out = new Map<string, FaceShapeKey[]>();
    for (const k of keys) out.set(shapeGroup(k), [...(out.get(shapeGroup(k)) ?? []), k]);
    return out;
  }, [keys.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  if (mode !== 'rig') return null;
  const edited = Object.keys(overrides).length;
  const saved = Object.keys(face.weights ?? {}).length;
  const save = () => {
    const weights = saveRigWeights(face, overrides);
    editorStore.getState().update((d) => {
      if (Object.keys(weights).length) d.face.weights = weights;
      else delete d.face.weights;
    });
    previewStore.getState().resetRig();
  };
  const clearSaved = () => editorStore.getState().update((d) => { delete d.face.weights; });

  return (
    <aside className={`rig-panel${open ? '' : ' collapsed'}`} aria-label="Blendshapes">
      <header>
        <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? '▾' : '▸'} Blendshapes{edited ? ` (${edited} edited)` : ''}
        </button>
      </header>
      {open && (
        <>
          <div className="rig-tools">
            <input type="search" placeholder="Search (e.g. smile, viseme)" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search blendshapes" />
            <button type="button" disabled={!edited} onClick={() => previewStore.getState().resetRig()} title="Drop every preview edit">Reset</button>
          </div>
          <div className="rig-tools">
            <button type="button" className="primary" disabled={!edited} onClick={save}
              title="Store the edits as offsets on top of the expression (undoable; exported)">Save to expression</button>
            <button type="button" disabled={!saved} onClick={clearSaved} title="Remove saved rig offsets from the character">Clear saved ({saved})</button>
          </div>
          {!shapes.length && <p className="hint">This character has no ARKit / viseme morphs loaded yet; sliders are disabled.</p>}
          <div className="rig-sliders">
            {[...groups].map(([g, ks]) => (
              <fieldset key={g}>
                <legend>{g}</legend>
                {ks.map((k) => {
                  const has = shapes.includes(k);
                  const val = w[k] ?? 0;
                  return (
                    <label key={k} className={`rig-slider${k in overrides ? ' edited' : ''}`} title={has ? k : `${k}: not on this character`}>
                      <span>{k}</span>
                      <input type="range" min={0} max={1} step={0.01} value={val} disabled={!has}
                        onChange={(e) => previewStore.getState().setRigWeights({ [k]: Number(e.target.value) })}
                        onDoubleClick={() => previewStore.getState().resetRig([k])} />
                      <output>{val.toFixed(2)}</output>
                    </label>
                  );
                })}
              </fieldset>
            ))}
          </div>
        </>
      )}
    </aside>
  );
}
