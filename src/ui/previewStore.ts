import { createStore, useStore } from 'zustand';
import type { BudgetReport } from '../parts/budget';
import type { EffectorId } from '../config/schema';
import { BODY_BONE_NAMES, type BodyBoneId } from '../rig/bones';
import { VIEW_MODES, type ViewMode } from './viewModes';
import { SHADOW_MAP_SIZES, SHADOW_TYPES, type ShadowMapSize, type ShadowType } from './lighting/cozy';

/** View menu settings (SPEC Q66/Q69). Not part of the character (not undoable); persisted in localStorage. */
export interface ViewSettings {
  mode: ViewMode;
  /** Bone shown by the Skin weights heatmap. */
  weightBone: BodyBoneId;
  /** Key-light PCF shadows on/off, filter softness and shadow map size (bias tuned per size, see cozy.ts). */
  shadows: boolean;
  shadowType: ShadowType;
  shadowMapSize: ShadowMapSize;
  /** Depth of field (focus on the head bone); off by default. */
  dof: boolean;
}

export const DEFAULT_VIEW: ViewSettings = {
  mode: 'shaded', weightBone: 'Spine1', shadows: true, shadowType: 'pcfsoft', shadowMapSize: 2048, dof: false,
};

export const VIEW_STORAGE_KEY = 'cb.view.v1';

/** Validate persisted / imported view settings (unknown or bad fields → defaults). */
export function sanitizeView(raw: unknown): ViewSettings {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const pick = <T,>(ids: readonly T[], v: unknown, d: T): T => ((ids as readonly unknown[]).includes(v) ? (v as T) : d);
  return {
    mode: pick(VIEW_MODES, r.mode, DEFAULT_VIEW.mode),
    weightBone: pick(BODY_BONE_NAMES, r.weightBone, DEFAULT_VIEW.weightBone),
    shadows: typeof r.shadows === 'boolean' ? r.shadows : DEFAULT_VIEW.shadows,
    shadowType: pick(SHADOW_TYPES, r.shadowType, DEFAULT_VIEW.shadowType),
    shadowMapSize: pick(SHADOW_MAP_SIZES, r.shadowMapSize, DEFAULT_VIEW.shadowMapSize),
    dof: typeof r.dof === 'boolean' ? r.dof : DEFAULT_VIEW.dof,
  };
}

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function loadView(): ViewSettings {
  try {
    const s = storage()?.getItem(VIEW_STORAGE_KEY);
    return sanitizeView(s ? JSON.parse(s) : null);
  } catch {
    return { ...DEFAULT_VIEW };
  }
}

/** Transient UI-only preview state (not undoable). Only `view` is persisted. */
interface PreviewState {
  /** Clip being previewed while hovering an animation card (overrides anim.clip). */
  hoverClip: string | null;
  setHoverClip(clip: string | null): void;
  /** Triangle budget of the character on screen (set by the Viewport after each build). */
  budget: BudgetReport | null;
  setBudget(budget: BudgetReport | null): void;
  view: ViewSettings;
  setView(patch: Partial<ViewSettings>): void;
  /** Custom pose editing (Q68b): drag handles on hands/feet are shown; `ikHandle` = the one with the gizmo. */
  poseEdit: boolean;
  ikHandle: EffectorId | null;
  setPoseEdit(on: boolean): void;
  setIkHandle(id: EffectorId | null): void;
}

export const previewStore = createStore<PreviewState>()((set, get) => ({
  hoverClip: null,
  setHoverClip: (hoverClip) => set({ hoverClip }),
  budget: null,
  setBudget: (budget) => set({ budget }),
  poseEdit: false,
  ikHandle: null,
  setPoseEdit: (poseEdit) => set({ poseEdit, ...(poseEdit ? {} : { ikHandle: null }) }),
  setIkHandle: (ikHandle) => set({ ikHandle }),
  view: loadView(),
  setView: (patch) => {
    const view = sanitizeView({ ...get().view, ...patch });
    set({ view });
    try {
      storage()?.setItem(VIEW_STORAGE_KEY, JSON.stringify(view));
    } catch {
      /* quota / private mode: keep in memory */
    }
  },
}));

export function usePreview<T>(selector: (s: PreviewState) => T): T {
  return useStore(previewStore, selector);
}
