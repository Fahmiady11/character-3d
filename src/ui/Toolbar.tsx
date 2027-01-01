import { useEffect, useMemo, useRef, useState } from 'react';
import { getPresetCharacter, listPresetCharacters } from '../config/presets';
import { useCharacterThumb } from '../thumbs';
import type { MaterialMode } from '../parts/materials';
import { ThumbCard } from './ThumbCard';
import { downloadBlob } from '../export/exportGlb';
import { editorStore, useEditor } from '../store/editorStore';
import { budgetMessage, tierLabel } from '../parts/budget';
import { usePreview } from './previewStore';
import { ViewMenu } from './ViewMenu';

const store = () => editorStore.getState();

export function safeFileName(name: string, fallback = 'character'): string {
  const s = name.trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-');
  return s || fallback;
}

function PresetCharacterCard({ id, label, mode, onPick }: { id: string; label: string; mode: MaterialMode; onPick(): void }) {
  // Preset configs are static; resolve once per card.
  const config = useMemo(() => getPresetCharacter(id) ?? null, [id]);
  const t = useCharacterThumb(id, config, mode);
  return <ThumbCard label={label} url={t.failed ? null : t.url} pending={t.pending} className="char-card" onClick={onPick} />;
}

/** "Presets" button opening a popover grid of full-body preset character cards. */
function PresetCharacters() {
  const [open, setOpen] = useState(false);
  const mode = useEditor((s) => s.previewMode);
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
        className={open ? 'active' : ''} title="Preset characters">
        Presets ▾
      </button>
      {open && (
        <div className="popover" role="dialog" aria-label="Preset characters">
          <div className="char-grid">
            {listPresetCharacters().map((p) => (
              <PresetCharacterCard key={p.id} id={p.id} label={p.label} mode={mode}
                onPick={() => { store().applyPresetCharacter(p.id); setOpen(false); }} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function Toolbar() {
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const name = useEditor((s) => s.config.name);
  const mode = useEditor((s) => s.previewMode);
  const fileRef = useRef<HTMLInputElement>(null);

  const save = () => {
    store().saveNow();
    downloadBlob(store().exportJson(), `${safeFileName(name)}.json`, 'application/json');
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) store().importJson(await file.text());
  };

  return (
    <header className="toolbar">
      <h1><span aria-hidden>🧸</span> Character Builder</h1>
      <input className="name-input" value={name} aria-label="Character name" spellCheck={false}
        onChange={(e) => store().update((d) => { d.name = e.target.value; }, { coalesce: 'name' })}
        onBlur={() => store().endCoalesce()} />

      <div className="tb-group">
        <button type="button" disabled={!canUndo} onClick={() => store().undo()} title="Undo (Ctrl/⌘+Z)">↶ Undo</button>
        <button type="button" disabled={!canRedo} onClick={() => store().redo()} title="Redo (Shift+Ctrl/⌘+Z)">↷ Redo</button>
      </div>

      <div className="tb-group">
        <button type="button" onClick={() => store().randomize()} title="Random character">🎲 Randomize</button>
        <PresetCharacters />
      </div>

      <div className="tb-group">
        <button type="button" onClick={save} title="Download character as JSON">Save</button>
        <button type="button" onClick={() => fileRef.current?.click()} title="Load character JSON">Load</button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={onFile} />
      </div>

      <div className="segmented" title="Preview material">
        <button type="button" className={mode === 'toon' ? 'active' : ''} onClick={() => store().setPreviewMode('toon')}>Toon</button>
        <button type="button" className={mode === 'standard' ? 'active' : ''} onClick={() => store().setPreviewMode('standard')}>Standard</button>
      </div>
      <ViewMenu />

      <div className="spacer" />
      <BudgetChip />
      <button type="button" className="primary" onClick={() => store().setExportOpen(true)}>Export GLB</button>
    </header>
  );
}

/** Triangle count + quality tier on screen (Q77); ⓘ / ⚠ + tooltip when parts stepped down or still over budget. */
function BudgetChip() {
  const budget = usePreview((s) => s.budget);
  if (!budget) return null;
  const msg = budgetMessage(budget);
  const tier = tierLabel(budget);
  const icon = budget.over ? '⚠ ' : msg ? 'ⓘ ' : '';
  return (
    <span className={`budget-chip${budget.over ? ' over' : ''}`} role="status" title={msg ?? `${tier} quality`}>
      {icon}{tier} · {(budget.total / 1000).toFixed(1)}k tris
    </span>
  );
}
