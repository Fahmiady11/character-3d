import { useEffect, useRef, useState } from 'react';
import { BODY_BONE_NAMES, type BodyBoneId } from '../rig/bones';
import { previewStore, usePreview } from './previewStore';
import { VIEW_MODES, VIEW_MODE_LABEL, type ViewMode } from './viewModes';
import { SHADOW_MAP_SIZES, type ShadowMapSize, type ShadowType } from './lighting/cozy';

const setView = (p: Parameters<ReturnType<typeof previewStore.getState>['setView']>[0]) => previewStore.getState().setView(p);

const VIEW_HINT: Record<ViewMode, string> = {
  shaded: 'Final clay look.',
  wireframe: 'Edges over the shaded model, one colour per part.',
  uv: 'Checker replaces the base colour: cell size = UV density, broken cells = seams.',
  normals: 'View-space normals incl. the tangent-space normal maps.',
  roughness: 'GGX roughness as greyscale (black = glossy, white = matte).',
  weights: 'Linear-blend skin weights of the picked bone (blue 0 → green → red 1).',
};

const boneLabel = (b: BodyBoneId) => b.replace(/([a-z])([A-Z])/g, '$1 $2');

/** Toolbar "View ▾" popover (SPEC Q66/Q69): view mode, skin-weight bone, PCF shadows, depth of field. */
export function ViewMenu() {
  const [open, setOpen] = useState(false);
  const view = usePreview((s) => s.view);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="popover-anchor" ref={ref}>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className={open || view.mode !== 'shaded' ? 'active' : ''} title="Viewport display, shadows and depth of field">
        View{view.mode !== 'shaded' ? `: ${VIEW_MODE_LABEL[view.mode]}` : ''} ▾
      </button>
      {open && (
        <div className="popover view-menu" role="dialog" aria-label="View options">
          <h4>Display</h4>
          <div className="view-modes" role="radiogroup" aria-label="View mode">
            {VIEW_MODES.map((m) => (
              <label key={m} className="check">
                <input type="radio" name="view-mode" checked={view.mode === m} onChange={() => setView({ mode: m })} />
                <span>{VIEW_MODE_LABEL[m]}</span>
              </label>
            ))}
          </div>
          {view.mode === 'weights' && (
            <label className="field">
              <span>Bone</span>
              <select value={view.weightBone} onChange={(e) => setView({ weightBone: e.target.value as BodyBoneId })}>
                {BODY_BONE_NAMES.map((b) => <option key={b} value={b}>{boneLabel(b)}</option>)}
              </select>
            </label>
          )}
          <p className="hint">{VIEW_HINT[view.mode]}</p>

          <h4>Lighting</h4>
          <label className="check">
            <input type="checkbox" checked={view.shadows} onChange={(e) => setView({ shadows: e.target.checked })} />
            <span>Key-light shadows</span>
          </label>
          <div className="segmented" title="Shadow filter">
            {(['pcf', 'pcfsoft'] as ShadowType[]).map((t) => (
              <button key={t} type="button" disabled={!view.shadows} className={view.shadowType === t ? 'active' : ''}
                onClick={() => setView({ shadowType: t })}>{t === 'pcf' ? 'PCF' : 'PCF soft'}</button>
            ))}
          </div>
          <label className="field">
            <span>Shadow map</span>
            <select disabled={!view.shadows} value={view.shadowMapSize}
              onChange={(e) => setView({ shadowMapSize: Number(e.target.value) as ShadowMapSize })}>
              {SHADOW_MAP_SIZES.map((s) => <option key={s} value={s}>{s} px</option>)}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={view.dof} onChange={(e) => setView({ dof: e.target.checked })} />
            <span>Depth of field (focus on face)</span>
          </label>
        </div>
      )}
    </div>
  );
}
