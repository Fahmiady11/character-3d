import { useEffect, useRef, useState } from 'react';
import type { CharacterConfig, GestureId, HandSide, MeshSlotId, PoseId } from '../config/schema';
import { drawFaceThumbnail } from '../face';
import type { MaterialMode } from '../parts/materials';
import { snapshotFraction } from './anim';
import {
  SLOT_REGION, animThumbKey, characterThumbKey, face3dThumbKey, faceThumbKey, gestureThumbKey, handSide, partThumbKey, poseThumbKey,
  withGesture, withPose, withPreset,
} from './keys';
import { CancelledError } from './queue';
import { releaseThumbMaterials, renderThumbnail, type ThumbSpec } from './renderer';
import { glbFace3D } from '../parts/glb/loader';
import { PRIORITY, createThumbService } from './service';

/** App-wide thumbnail service (one queue, one cache, one renderer). */
export const thumbService = createThumbService({ onIdle: releaseThumbMaterials });

export interface ThumbState {
  /** Image for the current key, or the last one shown while a new one is pending. */
  url: string | null;
  /** True while the current key has no image yet. */
  pending: boolean;
  /** Rendering failed (e.g. no WebGL) — show a label-only card. */
  failed: boolean;
}

/** Value that only updates after `delay` ms without changes (first value is immediate). */
export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    if (Object.is(value, v)) return;
    const t = setTimeout(() => setV(value), delay);
    return () => clearTimeout(t);
  }, [value, v, delay]);
  return v;
}

/**
 * Subscribe to the thumbnail for `key`; `render` is only called (via the queue) on a cache
 * miss. Unmounting / changing the key cancels a not-yet-started job.
 */
export function useThumbnail(key: string | null, render: () => string, priority = 0): ThumbState {
  const renderRef = useRef(render);
  renderRef.current = render;
  const [shown, setShown] = useState<{ key: string | null; url: string | null; failed: boolean }>(
    () => ({ key, url: key ? thumbService.cache.peek(key) ?? null : null, failed: false }),
  );

  useEffect(() => {
    if (!key) return;
    const hit = thumbService.get(key);
    if (hit !== undefined) {
      setShown({ key, url: hit, failed: false });
      return;
    }
    let alive = true;
    const h = thumbService.request(key, () => renderRef.current(), priority);
    h.promise.then(
      (url) => { if (alive) setShown({ key, url, failed: false }); },
      (e) => {
        if (!alive || e instanceof CancelledError) return;
        console.warn('[thumbs] render failed', key, e);
        setShown((s) => ({ key, url: s.url, failed: true }));
      },
    );
    return () => {
      alive = false;
      h.cancel();
    };
  }, [key, priority]);

  const cached = key ? thumbService.cache.peek(key) : undefined;
  if (cached !== undefined) return { url: cached, pending: false, failed: false };
  return { url: shown.url, pending: !!key && shown.key !== key, failed: shown.key === key && shown.failed };
}

const render = (spec: ThumbSpec) => () => renderThumbnail(spec);

/** Current character with `preset` in `slot`, framed on the slot's region. */
export function usePartThumb(config: CharacterConfig, slot: MeshSlotId, preset: string, mode: MaterialMode): ThumbState {
  const key = partThumbKey(config, slot, preset, mode);
  const cand = withPreset(config, slot, preset);
  return useThumbnail(key, render({
    config: cand, mode, region: SLOT_REGION[slot], handSocket: handSide(cand),
  }), PRIORITY.part);
}

/** Gesture card: `side` hand raised, showing `gesture`. */
export function useGestureThumb(config: CharacterConfig, side: HandSide, gesture: GestureId, mode: MaterialMode): ThumbState {
  const key = gestureThumbKey(config, side, gesture, mode);
  return useThumbnail(key, render({
    config: withGesture(config, side, gesture), mode, region: 'hand', handSocket: side === 'L' ? 'hand_L' : 'hand_R',
    showHand: side, size: 128,
  }), PRIORITY.part);
}

/** Pose card: full body holding pose `pose`. */
export function usePoseThumb(config: CharacterConfig, pose: PoseId, mode: MaterialMode): ThumbState {
  const key = poseThumbKey(config, pose, mode);
  return useThumbnail(key, render({ config: withPose(config, pose), mode, region: 'body', pose, size: 128 }), PRIORITY.part);
}

export function useAnimThumb(config: CharacterConfig, clip: string, mode: MaterialMode): ThumbState {
  const key = animThumbKey(config, clip, mode);
  return useThumbnail(key, render({
    config, mode, region: 'body', clip, clipFraction: snapshotFraction(clip), size: 128,
  }), PRIORITY.anim);
}

/** `config` may be null while not visible (no render requested). */
export function useCharacterThumb(id: string, config: CharacterConfig | null, mode: MaterialMode): ThumbState {
  const key = config ? characterThumbKey(id, config, mode) : null;
  return useThumbnail(key, () => renderThumbnail({ config: config!, mode, region: 'body', size: 160 }), PRIORITY.character);
}

/** 2D face thumbnail (drawn synchronously from the face atlas cell; cached by the same LRU). */
export function useFaceThumb(face: CharacterConfig['face'], skin: string, expression: string): string | null {
  const key = faceThumbKey(face, skin, expression);
  const hit = thumbService.get(key);
  if (hit !== undefined) return hit;
  const canvas = drawFaceThumbnail(face, expression, { size: 96, background: skin }) as HTMLCanvasElement | null;
  if (!canvas || typeof canvas.toDataURL !== 'function') return null;
  const url = canvas.toDataURL('image/png');
  thumbService.put(key, url);
  return url;
}

/**
 * Face / expression card (Q67): rendered from the 3D head when the body has the 3D face (rev10+), else the 2D
 * atlas cell drawing (unchanged). `face` = the candidate face config (feature preset / expression to show).
 */
export function useFaceCardThumb(config: CharacterConfig, face: CharacterConfig['face'], mode: MaterialMode): string | null {
  const is3d = glbFace3D('body', config.body.preset);
  const cand = { ...config, face };
  const key = is3d ? `face3d|${face3dThumbKey(cand, mode)}` : null;
  const t = useThumbnail(key, () => renderThumbnail({ config: cand, mode, region: 'head', size: 96 }), PRIORITY.part);
  const flat = useFaceThumb(face, config.skin.color, face.expression);
  return is3d ? (t.failed ? flat : t.url) : flat;
}
