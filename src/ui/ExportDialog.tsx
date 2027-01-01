import { useEffect, useState } from 'react';
import { ANIM_PRESETS } from '../anim';
import { buildCharacter, countTriangles } from '../build/buildCharacter';
import { cozyLightingSource } from '../export/cozyLightingSource';
import { exportClips, exportExtras } from '../export/clips';
import { groundInfo } from '../ik/ground';
import { collectGripTargets } from '../ik/grip';
import { hairSpecOf } from '../rig/hairBones';
import { QUALITY_LABEL, QUALITY_TIERS, TRIANGLE_BUDGET, budgetMessage, tierLabel, type QualityTier } from '../parts/budget';
import { handPoseSource } from '../export/handPoseSource';
import { exportBuildOptions } from '../export/quality';
import { downloadBlob, exportGlb } from '../export/exportGlb';
import { MaterialFactory } from '../parts/materials';
import { editorStore, useEditor } from '../store/editorStore';
import { disposeFaceMaterial, getFaceHelperSource, makeFaceMaterial } from './faceBridge';
import { safeFileName } from './Toolbar';

const QUALITY_HINT: Record<QualityTier, string> = {
  hi: 'Smooth subdivided meshes for renders (parts without one use Standard). No triangle budget.',
  std: 'Game default: auto-fits the triangle budget with lighter parts where needed.',
  lite: 'Lightest meshes everywhere (parts without one use Standard).',
};

export function ExportDialog() {
  const open = useEditor((s) => s.exportOpen);
  const config = useEditor((s) => s.config);
  const [name, setName] = useState('');
  const [clips, setClips] = useState<Set<string>>(() => new Set(ANIM_PRESETS.map((a) => a.id)));
  const [scale, setScale] = useState(1);
  const [helper, setHelper] = useState(true);
  const [cozy, setCozy] = useState(false);
  const [handHelper, setHandHelper] = useState(true);
  const [fullDetail, setFullDetail] = useState(false);
  const [quality, setQuality] = useState<QualityTier>('std');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const close = () => editorStore.getState().setExportOpen(false);

  useEffect(() => {
    if (open) {
      setName(safeFileName(config.name));
      setStatus(null);
    }
    // only when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  const toggle = (id: string) => {
    const next = new Set(clips);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setClips(next);
  };

  const doExport = async () => {
    setBusy(true);
    setStatus('Exporting…');
    const face = makeFaceMaterial(config.face);
    const materials = new MaterialFactory({ mode: 'standard', faceMaterial: face });
    try {
      const built = buildCharacter(config, { materials, onMissingPreset: () => {}, ...exportBuildOptions(quality, fullDetail) });
      const file = safeFileName(name);
      const glb = await exportGlb(built.root, {
        scale,
        clips: exportClips(built.clips, config, clips, {
          ground: groundInfo(built.meshes, built.rig), grips: collectGripTargets(built.meshes, config), meshes: built.meshes,
          hair: hairSpecOf(built.rig),
        }),
        extras: exportExtras(config, built.meshes),
      });
      downloadBlob(glb, `${file}.glb`);
      if (helper) downloadBlob(getFaceHelperSource(), 'face-helper.js', 'text/javascript');
      if (handHelper) downloadBlob(handPoseSource, 'hand-pose-helper.js', 'text/javascript');
      if (cozy) downloadBlob(cozyLightingSource, 'cozy-lighting.js', 'text/javascript');
      const kb = (glb.byteLength / 1024).toFixed(0);
      const note = budgetMessage(built.budget);
      setStatus(`Done — ${file}.glb (${kb} KB, ${countTriangles(built.root)} triangles, ${tierLabel(built.budget)}).${note ? ` ${note}` : ''}`);
      built.root.traverse((o) => (o as { geometry?: { dispose(): void } }).geometry?.dispose());
    } catch (e) {
      console.error(e);
      setStatus(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      materials.dispose();
      disposeFaceMaterial(face);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="export-title">
        <h2 id="export-title">Export character</h2>

        <label className="field">
          <span>File name</span>
          <div className="with-suffix">
            <input value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} />
            <span>.glb</span>
          </div>
        </label>

        <fieldset className="field">
          <legend>
            Animation clips
            <button type="button" className="link-btn" onClick={() => setClips(new Set(ANIM_PRESETS.map((a) => a.id)))}>All</button>
            <button type="button" className="link-btn" onClick={() => setClips(new Set())}>None</button>
          </legend>
          <div className="checks">
            {ANIM_PRESETS.map((a) => (
              <label key={a.id} className="check">
                <input type="checkbox" checked={clips.has(a.id)} onChange={() => toggle(a.id)} />
                {a.label}
              </label>
            ))}
          </div>
        </fieldset>

        <label className="field">
          <span>Scale</span>
          <input type="number" min={0.01} step={0.1} value={scale}
            onChange={(e) => setScale(Math.max(0.01, Number(e.target.value) || 1))} />
          <small className="hint">1 = about 1 m tall.</small>
        </label>

        <label className="check">
          <input type="checkbox" checked={helper} onChange={(e) => setHelper(e.target.checked)} />
          <span>Also download <code>face-helper.js</code> (expressions, blinking, toon)</span>
        </label>

        <label className="check">
          <input type="checkbox" checked={cozy} onChange={(e) => setCozy(e.target.checked)} />
          <span>Also download <code>cozy-lighting.js</code> (soft lighting, shadows, AgX; optional)</span>
        </label>

        <label className="check">
          <input type="checkbox" checked={handHelper} onChange={(e) => setHandHelper(e.target.checked)} />
          <span>Also download <code>hand-pose-helper.js</code> (finger gestures layered over any clip; <code>applyConfiguredHandPose(model)</code> restores the gestures picked here)</span>
        </label>

        <fieldset className="field">
          <legend>Quality</legend>
          <div className="segmented" role="radiogroup" aria-label="Export quality">
            {QUALITY_TIERS.map((t) => (
              <button key={t} type="button" role="radio" aria-checked={quality === t} className={quality === t ? 'active' : ''}
                onClick={() => setQuality(t)}>{QUALITY_LABEL[t]}</button>
            ))}
          </div>
          <small className="hint">{QUALITY_HINT[quality]}</small>
        </fieldset>

        <label className="check">
          <input type="checkbox" checked={fullDetail || quality === 'hi'} disabled={quality === 'hi'} onChange={(e) => setFullDetail(e.target.checked)} />
          <span>Ignore the {TRIANGLE_BUDGET / 1000}k triangle budget (no lighter parts){quality === 'hi' ? ' — High has no budget' : ''}</span>
        </label>

        {status && <p className="status">{status}</p>}

        <div className="modal-actions">
          <button type="button" onClick={close}>Close</button>
          <button type="button" className="primary" disabled={busy || !name.trim()} onClick={doExport}>
            {busy ? 'Exporting…' : 'Download'}
          </button>
        </div>
      </div>
    </div>
  );
}
