import { createStore, useStore } from 'zustand';
import { QUALITY_TIERS, type BudgetReport, type QualityTier } from '../parts/budget';
import type { EffectorId } from '../config/schema';
import type { FaceWeights } from '../face/blendshapes';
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
  /** Hair secondary motion (Q74 spring on hair bones, src/anim/spring.ts); on by default. */
  hairPhysics: boolean;
  /**
   * Viewport quality tier (SPEC Q77): 'hi' by default (parts without a HI copy show STD; over HI_BUDGET parts drop
   * to STD). Thumbnails always render STD.
   */
  quality: QualityTier;
}

export const DEFAULT_VIEW: ViewSettings = {
  mode: 'shaded', weightBone: 'Spine1', shadows: true, shadowType: 'pcfsoft', shadowMapSize: 2048, dof: false, hairPhysics: true, quality: 'hi',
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
    hairPhysics: typeof r.hairPhysics === 'boolean' ? r.hairPhysics : DEFAULT_VIEW.hairPhysics,
    quality: pick(QUALITY_TIERS, r.quality, DEFAULT_VIEW.quality),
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
  /**
   * Rig view (Q78) blendshape overrides: replace the config's face weights for their keys while the view mode is
   * `rig`. Preview-only (not undoable, not persisted) until "Save to expression" writes config.face.weights.
   */
  rigWeights: FaceWeights;
  setRigWeights(patch: FaceWeights): void;
  resetRig(keys?: readonly string[]): void;
  /** Face morph names the character on screen actually has (set by the Viewport; sliders for others are disabled). */
  rigShapes: readonly string[];
  setRigShapes(names: readonly string[]): void;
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
  rigWeights: {},
  setRigWeights: (patch) => set({ rigWeights: { ...get().rigWeights, ...patch } }),
  resetRig: (keys) => {
    if (!keys) return set({ rigWeights: {} });
    const next = { ...get().rigWeights } as Record<string, number>;
    for (const k of keys) delete next[k];
    set({ rigWeights: next });
  },
  rigShapes: [],
  setRigShapes: (names) => {
    const cur = get().rigShapes;
    if (cur.length !== names.length || cur.some((n, i) => n !== names[i])) set({ rigShapes: [...names] });
  },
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
