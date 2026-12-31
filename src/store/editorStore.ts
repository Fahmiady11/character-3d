import { createStore, useStore, type StoreApi } from 'zustand';
// Populate the parts registry before anything below (incl. the module-level store's
// initial readSaved) sanitizes preset ids against it.
import '../parts';
import {
  ConfigVersionError, createDefaultConfig, migrate,
  type CharacterConfig, type GestureId, type HandSide, type SlotId,
} from '../config';
import { applyAutoGrip, handheldSide, type GripOverride } from '../hands';
import { randomConfig, type Rng } from '../config/random';
import { getPresetCharacter, sanitizeConfig } from '../config/presets';
import type { MaterialMode } from '../parts/materials';

export const AUTOSAVE_KEY = 'character-builder:autosave';
/** Where an autosave written by a newer app version is preserved before we touch the main key. */
export const AUTOSAVE_BACKUP_KEY = 'character-builder:autosave:newer-version-backup';
export const HISTORY_LIMIT = 100;
/** Same-key edits within this window (ms) merge into one undo step. */
export const COALESCE_MS = 1000;

export type GizmoMode = 'off' | 'translate' | 'rotate' | 'scale';

/** `animate` = play `clip`; `pose` = show the static pose preset (config.pose). */
export type AnimMode = 'animate' | 'pose';

export interface AnimState {
  clip: string;
  playing: boolean;
  speed: number;
  mode: AnimMode;
}

/** Hands panel UI flags (not part of the character config, not undoable). */
export interface HandUiState {
  /** "Same for both": a gesture pick applies to both hands. */
  mirror: boolean;
  /** Hands where the user replaced the automatic `grip` while holding an item (see applyAutoGrip). */
  gripOverride: GripOverride;
}

export interface CommitOptions {
  /**
   * Edits with the same key (e.g. "proportions.height") made in quick succession
   * collapse into a single history entry — use for slider drags / colour pickers.
   * Call endCoalesce() on pointer-up to close the group early.
   */
  coalesce?: string;
}

export interface EditorState {
  config: CharacterConfig;
  activeSlot: SlotId;
  anim: AnimState;
  handUi: HandUiState;
  previewMode: MaterialMode;
  gizmoMode: GizmoMode;
  exportOpen: boolean;
  past: CharacterConfig[];
  future: CharacterConfig[];
  /** Last load/import error message, if any. */
  error: string | null;

  /** Replace the config (undoable). */
  setConfig(next: CharacterConfig, opts?: CommitOptions): void;
  /** Mutate a structured clone of the config (undoable). */
  update(recipe: (draft: CharacterConfig) => void, opts?: CommitOptions): void;
  endCoalesce(): void;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;

  setActiveSlot(slot: SlotId): void;
  setAnim(patch: Partial<AnimState>): void;
  /** Pick a gesture (undoable); both hands when `handUi.mirror`. Marks a grip override on an item hand. */
  setGesture(side: HandSide, gesture: GestureId): void;
  /** Toggle "same for both" (turning it on copies the right hand's gesture to the left). */
  setHandMirror(on: boolean): void;
  setPreviewMode(mode: MaterialMode): void;
  setGizmoMode(mode: GizmoMode): void;
  setExportOpen(open: boolean): void;
  setError(msg: string | null): void;

  randomize(rng?: Rng): void;
  applyPresetCharacter(id: string): boolean;
  reset(): void;
  /** Parse + migrate JSON text; returns false (and sets `error`) on failure. */
  importJson(text: string): boolean;
  exportJson(): string;
  /**
   * Write the current config to storage immediately (explicit save: also re-enables
   * autosave if it was paused because the stored config came from a newer version).
   */
  saveNow(): void;
  /** Load the autosaved config (undoable); returns false when nothing valid was stored. */
  loadSaved(): boolean;
}

export interface EditorStoreOptions {
  /** Storage used for autosave; null disables persistence. */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** Autosave debounce in ms (0 = synchronous). */
  autosaveDelay?: number;
  now?: () => number;
  /** Where to listen for beforeunload/pagehide to flush a pending autosave. Default: window (if any). */
  unloadTarget?: Pick<EventTarget, 'addEventListener'> | null;
}

/** Parse + migrate + sanitize (unknown preset ids -> registered fallback). Throws on bad JSON / newer version. */
export function parseConfig(text: string): CharacterConfig {
  return sanitizeConfig(migrate(JSON.parse(text)));
}

export interface SavedResult {
  config: CharacterConfig | null;
  /** Set when the stored config was written by a newer app version. */
  newer?: { version: number; raw: string };
}

export function readSavedResult(storage: EditorStoreOptions['storage']): SavedResult {
  if (!storage) return { config: null };
  let raw: string | null = null;
  try {
    raw = storage.getItem(AUTOSAVE_KEY);
    return { config: raw ? parseConfig(raw) : null };
  } catch (e) {
    if (e instanceof ConfigVersionError && raw) return { config: null, newer: { version: e.version, raw } };
    return { config: null };
  }
}

export function readSaved(storage: EditorStoreOptions['storage']): CharacterConfig | null {
  return readSavedResult(storage).config;
}

/** Structural equality for plain JSON-like data (configs). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  }
  return true;
}

export function createEditorStore(opts: EditorStoreOptions = {}): StoreApi<EditorState> {
  const storage = opts.storage ?? null;
  const now = opts.now ?? (() => Date.now());
  const delay = opts.autosaveDelay ?? 300;

  // Coalescing bookkeeping lives outside state (it never needs to re-render).
  let lastKey: string | null = null;
  let lastTime = 0;

  // Autosave is paused while the stored config belongs to a newer app version.
  let autosavePaused = false;
  const protectNewer = (newer: NonNullable<SavedResult['newer']>): string => {
    autosavePaused = true;
    let backedUp = false;
    try {
      storage?.setItem(AUTOSAVE_BACKUP_KEY, newer.raw);
      backedUp = true;
    } catch {
      /* quota — autosave stays paused so the original is not overwritten */
    }
    return `Saved character is from a newer version (v${newer.version}); autosave is paused`
      + (backedUp ? ` and the original was backed up to "${AUTOSAVE_BACKUP_KEY}"` : '')
      + '. Click Save to overwrite it.';
  };
  const initial = readSavedResult(storage);
  const initialError = initial.newer ? protectNewer(initial.newer) : null;

  const store = createStore<EditorState>()((set, get) => {
    const commit = (proposed: CharacterConfig, o: CommitOptions = {}) => {
      const { config, past } = get();
      // Auto-grip: a hand that receives a handheld item switches to `grip` (unless overridden).
      const next = applyAutoGrip(config, proposed, get().handUi.gripOverride);
      if (next === config || deepEqual(next, config)) return;
      const t = now();
      const merge = o.coalesce !== undefined && o.coalesce === lastKey && t - lastTime <= COALESCE_MS && past.length > 0;
      lastKey = o.coalesce ?? null;
      lastTime = t;
      if (merge) {
        set({ config: next, future: [] });
      } else {
        set({ config: next, past: [...past, config].slice(-HISTORY_LIMIT), future: [] });
      }
    };

    return {
      config: initial.config ?? createDefaultConfig(),
      activeSlot: 'head',
      anim: { clip: 'idle', playing: true, speed: 1, mode: 'animate' },
      handUi: { mirror: false, gripOverride: { L: false, R: false } },
      previewMode: 'standard',
      gizmoMode: 'off',
      exportOpen: false,
      past: [],
      future: [],
      error: initialError,

      setConfig: (next, o) => commit(next, o),
      update: (recipe, o) => {
        const draft = structuredClone(get().config);
        recipe(draft);
        commit(draft, o);
      },
      endCoalesce: () => {
        lastKey = null;
      },
      undo: () => {
        const { past, future, config } = get();
        const prev = past[past.length - 1];
        if (!prev) return;
        lastKey = null;
        set({ config: prev, past: past.slice(0, -1), future: [config, ...future] });
      },
      redo: () => {
        const { past, future, config } = get();
        const next = future[0];
        if (!next) return;
        lastKey = null;
        set({ config: next, past: [...past, config], future: future.slice(1) });
      },
      canUndo: () => get().past.length > 0,
      canRedo: () => get().future.length > 0,

      setActiveSlot: (activeSlot) => set({ activeSlot }),
      setAnim: (patch) => set({ anim: { ...get().anim, ...patch } }),
      setGesture: (side, gesture) => {
        const { handUi, config } = get();
        const sides: HandSide[] = handUi.mirror ? ['L', 'R'] : [side];
        const holding = handheldSide(config);
        if (holding && sides.includes(holding)) {
          set({ handUi: { ...handUi, gripOverride: { ...handUi.gripOverride, [holding]: gesture !== 'grip' } } });
        }
        lastKey = null;
        const draft = structuredClone(config);
        for (const sd of sides) draft.hands[sd].gesture = gesture;
        commit(draft);
      },
      setHandMirror: (mirror) => {
        set({ handUi: { ...get().handUi, mirror } });
        if (mirror) {
          const { hands } = get().config;
          if (hands.L.gesture !== hands.R.gesture) get().setGesture('R', hands.R.gesture);
        }
      },
      setPreviewMode: (previewMode) => set({ previewMode }),
      setGizmoMode: (gizmoMode) => set({ gizmoMode }),
      setExportOpen: (exportOpen) => set({ exportOpen }),
      setError: (error) => set({ error }),

      randomize: (rng) => {
        const next = randomConfig(rng);
        next.name = get().config.name;
        lastKey = null;
        commit(next);
      },
      applyPresetCharacter: (id) => {
        const next = getPresetCharacter(id);
        if (!next) return false;
        lastKey = null;
        commit(next);
        return true;
      },
      reset: () => {
        lastKey = null;
        commit(createDefaultConfig());
      },
      importJson: (text) => {
        try {
          const next = parseConfig(text);
          lastKey = null;
          commit(next);
          set({ error: null });
          return true;
        } catch (e) {
          set({ error: `Could not load character: ${e instanceof Error ? e.message : String(e)}` });
          return false;
        }
      },
      exportJson: () => JSON.stringify(get().config, null, 2),
      saveNow: () => {
        autosavePaused = false;
        try {
          storage?.setItem(AUTOSAVE_KEY, JSON.stringify(get().config));
        } catch {
          /* quota / private mode — ignore */
        }
      },
      loadSaved: () => {
        const res = readSavedResult(storage);
        if (res.newer) {
          set({ error: protectNewer(res.newer) });
          return false;
        }
        if (!res.config) return false;
        lastKey = null;
        commit(res.config);
        return true;
      },
    };
  });

  // A hand's grip override only lasts while it holds the item: clear it whenever the item changes hands
  // (equip / unequip / socket move, incl. undo/redo), so the next equip auto-grips again.
  store.subscribe((s, prev) => {
    if (s.config === prev.config || handheldSide(s.config) === handheldSide(prev.config)) return;
    const o = s.handUi.gripOverride;
    if (o.L || o.R) store.setState({ handUi: { ...s.handUi, gripOverride: { L: false, R: false } } });
  });

  // Autosave on every config change (debounced). Skipped while paused (newer-version data).
  if (storage) {
    const autosave = () => {
      if (autosavePaused) return;
      try {
        storage.setItem(AUTOSAVE_KEY, JSON.stringify(store.getState().config));
      } catch {
        /* quota / private mode — ignore */
      }
    };
    let timer: ReturnType<typeof setTimeout> | null = null;
    store.subscribe((s, prev) => {
      if (s.config === prev.config) return;
      if (delay <= 0) {
        autosave();
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        autosave();
      }, delay);
    });
    // Don't lose the last edits when the tab closes inside the debounce window.
    const flush = () => {
      if (!timer) return;
      clearTimeout(timer);
      timer = null;
      autosave();
    };
    const target = opts.unloadTarget !== undefined
      ? opts.unloadTarget
      : (typeof window !== 'undefined' ? window : null);
    target?.addEventListener('beforeunload', flush);
    target?.addEventListener('pagehide', flush);
  }

  return store;
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** The app-wide editor store (vanilla API: editorStore.getState() / subscribe). */
export const editorStore = createEditorStore({ storage: browserStorage() });

/** React hook: `const config = useEditor((s) => s.config)`. */
export function useEditor<T>(selector: (s: EditorState) => T): T {
  return useStore(editorStore, selector);
}
