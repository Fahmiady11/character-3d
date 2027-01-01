/**
 * Rig view face controls (SPEC Q78): on-face control boxes like a face rig. Each box has a knob at (u, v) ∈ [-1, 1]²;
 * u = drag along the character's +X (character's left = image-right when seen from the front), v = up. Each axis
 * drives a pair of blendshape groups (positive / negative side). Pure data + math (no three / DOM).
 */
import { FACE_SHAPE_KEYS, faceWeights, type FaceLike, type FaceShapeKey, type FaceWeights } from './blendshapes';

export interface ControlAxis {
  /** Tooltip label, shown with the signed value: e.g. `smile -0.2`. */
  label: string;
  pos: readonly FaceShapeKey[];
  neg: readonly FaceShapeKey[];
}

export type ControlGroup = 'brows' | 'eyes' | 'cheeks' | 'nose' | 'mouth' | 'jaw';

export interface FaceControl {
  id: string;
  label: string;
  group: ControlGroup;
  /**
   * FALLBACK box centre relative to the `face` socket, as fractions of the head (x × headWidth, y × headHeight; z
   * unused: the socket plane), in Head-bone space. The rig view anchors boxes to the real eye / brow / mouth meshes
   * when present (src/ui/rig/faceAnchors.ts).
   */
  at: readonly [number, number, number];
  x?: ControlAxis;
  y?: ControlAxis;
}

const Z = 0.08; // a little in front of the face surface

export const FACE_CONTROLS: readonly FaceControl[] = [
  { id: 'brow_L', label: 'Brow L', group: 'brows', at: [0.2, 0.2, Z], y: { label: 'browOuterUp', pos: ['browOuterUpLeft'], neg: ['browDownLeft'] } },
  { id: 'brow_in', label: 'Brow inner', group: 'brows', at: [0, 0.23, Z], y: { label: 'browInnerUp', pos: ['browInnerUp'], neg: [] } },
  { id: 'brow_R', label: 'Brow R', group: 'brows', at: [-0.2, 0.2, Z], y: { label: 'browOuterUp', pos: ['browOuterUpRight'], neg: ['browDownRight'] } },
  {
    id: 'gaze', label: 'Gaze', group: 'eyes', at: [0, 0.08, Z + 0.02],
    x: { label: 'lookLeft', pos: ['eyeLookOutLeft', 'eyeLookInRight'], neg: ['eyeLookInLeft', 'eyeLookOutRight'] },
    y: { label: 'lookUp', pos: ['eyeLookUpLeft', 'eyeLookUpRight'], neg: ['eyeLookDownLeft', 'eyeLookDownRight'] },
  },
  {
    id: 'lid_L', label: 'Eye L', group: 'eyes', at: [0.3, 0.06, Z],
    x: { label: 'eyeSquint', pos: ['eyeSquintLeft'], neg: [] }, y: { label: 'eyeWide', pos: ['eyeWideLeft'], neg: ['eyeBlinkLeft'] },
  },
  {
    id: 'lid_R', label: 'Eye R', group: 'eyes', at: [-0.3, 0.06, Z],
    x: { label: 'eyeSquint', pos: [], neg: ['eyeSquintRight'] }, y: { label: 'eyeWide', pos: ['eyeWideRight'], neg: ['eyeBlinkRight'] },
  },
  {
    id: 'cheek_L', label: 'Cheek L', group: 'cheeks', at: [0.3, -0.1, Z],
    x: { label: 'cheekPuff', pos: ['cheekPuff'], neg: [] }, y: { label: 'cheekSquint', pos: ['cheekSquintLeft'], neg: [] },
  },
  {
    id: 'cheek_R', label: 'Cheek R', group: 'cheeks', at: [-0.3, -0.1, Z],
    x: { label: 'cheekPuff', pos: [], neg: ['cheekPuff'] }, y: { label: 'cheekSquint', pos: ['cheekSquintRight'], neg: [] },
  },
  {
    id: 'nose', label: 'Nose', group: 'nose', at: [0, -0.04, Z + 0.03],
    x: { label: 'sneerSide', pos: ['noseSneerLeft'], neg: ['noseSneerRight'] }, y: { label: 'noseSneer', pos: ['noseSneerLeft', 'noseSneerRight'], neg: [] },
  },
  {
    id: 'lip_up', label: 'Upper lip', group: 'mouth', at: [0, -0.13, Z],
    y: { label: 'upperUp', pos: ['mouthUpperUpLeft', 'mouthUpperUpRight'], neg: ['mouthRollUpper'] },
  },
  {
    id: 'mouth_L', label: 'Mouth L', group: 'mouth', at: [0.14, -0.19, Z],
    x: { label: 'mouthStretch', pos: ['mouthStretchLeft'], neg: ['mouthDimpleLeft'] }, y: { label: 'smile', pos: ['mouthSmileLeft'], neg: ['mouthFrownLeft'] },
  },
  {
    id: 'mouth', label: 'Mouth', group: 'mouth', at: [0, -0.19, Z + 0.02],
    x: { label: 'mouthLeft', pos: ['mouthLeft'], neg: ['mouthRight'] }, y: { label: 'pucker', pos: ['mouthPucker'], neg: ['mouthFunnel'] },
  },
  {
    id: 'mouth_R', label: 'Mouth R', group: 'mouth', at: [-0.14, -0.19, Z],
    x: { label: 'mouthStretch', pos: ['mouthDimpleRight'], neg: ['mouthStretchRight'] }, y: { label: 'smile', pos: ['mouthSmileRight'], neg: ['mouthFrownRight'] },
  },
  {
    id: 'lip_low', label: 'Lower lip', group: 'mouth', at: [0, -0.25, Z],
    y: { label: 'rollLower', pos: ['mouthRollLower'], neg: ['mouthLowerDownLeft', 'mouthLowerDownRight'] },
  },
  {
    id: 'jaw', label: 'Jaw', group: 'jaw', at: [0, -0.34, Z],
    x: { label: 'jawLeft', pos: ['jawLeft'], neg: ['jawRight'] }, y: { label: 'jawClose', pos: ['mouthClose'], neg: ['jawOpen'] },
  },
];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const axes = (c: FaceControl) => [c.x, c.y] as const;

/** Every blendshape a control drives. */
export function controlKeys(c: FaceControl): FaceShapeKey[] {
  return [...new Set(axes(c).flatMap((a) => (a ? [...a.pos, ...a.neg] : [])))];
}

/**
 * Weights for a knob position: every key of the control is set (0 when untouched), so dragging a box fully
 * defines its keys. Contributions of both axes add (e.g. nose), clamped 0..1.
 */
export function controlWeights(c: FaceControl, u: number, v: number): FaceWeights {
  const out: FaceWeights = {};
  for (const k of controlKeys(c)) out[k] = 0;
  axes(c).forEach((a, i) => {
    if (!a) return;
    const val = clamp(i === 0 ? u : v, -1, 1);
    for (const k of val >= 0 ? a.pos : a.neg) out[k] = (out[k] ?? 0) + Math.abs(val);
  });
  for (const k of Object.keys(out) as FaceShapeKey[]) out[k] = clamp(out[k]!, 0, 1);
  return out;
}

/** Knob position for current weights: per axis mean(pos) − mean(neg), in -1..1 (axisless = 0). */
export function controlValue(c: FaceControl, w: FaceWeights): [number, number] {
  const mean = (ks: readonly FaceShapeKey[]) => (ks.length ? ks.reduce((n, k) => n + (w[k] ?? 0), 0) / ks.length : 0);
  const one = (a?: ControlAxis) => (a ? clamp(mean(a.pos) - mean(a.neg), -1, 1) : 0);
  return [one(c.x), one(c.y)];
}

/** Tooltip text: `mouthStretch 0.6 / smile -0.2` (one decimal, axes that exist). */
export function formatControl(c: FaceControl, u: number, v: number): string {
  const f = (n: number) => (Math.round(n * 10) / 10 || 0).toFixed(1);
  return axes(c).map((a, i) => (a ? `${a.label} ${f(i === 0 ? u : v)}` : null)).filter(Boolean).join(' / ');
}

/** Slider groups of the rig panel (ARKit 52 by region + visemes), in FACE_SHAPE_KEYS order. */
export function shapeGroup(k: FaceShapeKey): string {
  if (k.startsWith('viseme_')) return 'Visemes';
  if (k.startsWith('brow')) return 'Brows';
  if (k.startsWith('eye')) return 'Eyes';
  if (k.startsWith('cheek')) return 'Cheeks';
  if (k.startsWith('nose')) return 'Nose';
  if (k.startsWith('jaw')) return 'Jaw';
  if (k.startsWith('tongue')) return 'Tongue';
  return 'Mouth';
}

/** Keys matching a slider-panel search (case-insensitive substring; empty = all). */
export function filterShapes(query: string, keys: readonly FaceShapeKey[] = FACE_SHAPE_KEYS): FaceShapeKey[] {
  const q = query.trim().toLowerCase();
  return q ? keys.filter((k) => k.toLowerCase().includes(q)) : [...keys];
}

/** Effective preview weights: the config's face weights with the rig-view overrides replacing their keys. */
export function previewWeights(base: FaceWeights, overrides: FaceWeights): FaceWeights {
  return { ...base, ...overrides };
}

/**
 * "Save to expression": turn preview overrides into `face.weights` offsets so that faceWeights(face) reproduces the
 * previewed values (up to clamping). Keys not overridden keep their saved offset; zero offsets are dropped.
 */
export function saveRigWeights(face: FaceLike, overrides: FaceWeights): FaceWeights {
  const base = faceWeights({ ...face, weights: undefined });
  const out: FaceWeights = { ...(face.weights ?? {}) };
  for (const [k, v] of Object.entries(overrides) as [FaceShapeKey, number][]) {
    const off = Math.round((v - (base[k] ?? 0)) * 1000) / 1000;
    if (off) out[k] = clamp(off, -1, 1);
    else delete out[k];
  }
  return out;
}
