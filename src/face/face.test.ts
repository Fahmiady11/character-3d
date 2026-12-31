import { describe, it, expect, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createDefaultConfig } from '../config/defaults';
import {
  drawFaceAtlas, createFaceMaterial, setExpression, ATLAS_COLS, ATLAS_ROWS, EXPRESSION_NAMES,
  cellTransform, buildCellMap, EYE_PRESETS, BROW_PRESETS, MOUTH_PRESETS, CHEEK_PRESETS,
  type CanvasFactory,
} from './index';
import faceHelperSource from '../export/faceHelperSource';

const face = () => createDefaultConfig().face;

/** Recording fake canvas: counts draw calls, accepts any property. */
function mockCanvas() {
  const calls: string[] = [];
  const ctx = new Proxy({}, {
    get: (_t, k: string) => (...a: unknown[]) => { calls.push(k); return k.startsWith('create') ? { addColorStop() {} } : a; },
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
  const factory: CanvasFactory = (width, height) => ({ width, height, getContext: () => ctx });
  return { calls, factory };
}

describe('cell math', () => {
  it('maps cells with flipY (top row = high v)', () => {
    expect(cellTransform(4, 2, 0, 0, true)).toEqual({ repeat: [0.25, 0.5], offset: [0, 0.5] });
    expect(cellTransform(4, 2, 3, 1, true)).toEqual({ repeat: [0.25, 0.5], offset: [0.75, 0] });
  });
  it('maps cells without flipY', () => {
    expect(cellTransform(4, 2, 3, 1, false).offset).toEqual([0.75, 0.5]);
  });
  it('lays out names row-major and has required expressions', () => {
    const cells = buildCellMap();
    expect(cells.neutral).toEqual([0, 0]);
    expect(cells.wink).toEqual([3, 1]);
    for (const n of ['neutral', 'smile', 'blink', 'happy', 'surprised', 'sad', 'angry']) {
      expect(EXPRESSION_NAMES).toContain(n);
    }
    expect(EXPRESSION_NAMES.length).toBeLessThanOrEqual(ATLAS_COLS * ATLAS_ROWS);
    expect([ATLAS_COLS, ATLAS_ROWS]).toEqual([4, 4]);
    expect(EXPRESSION_NAMES).toEqual(['neutral', 'smile', 'blink', 'happy', 'surprised', 'sad', 'angry', 'wink', 'sleepy', 'smirk', 'tired', 'laugh', 'cheeky', 'curious']);
    expect(cells.curious).toEqual([1, 3]);
    expect(cells.laugh).toEqual([3, 2]);
  });
});

describe('drawFaceAtlas', () => {
  it('works headless (no canvas) and sets atlas userData', () => {
    const a = drawFaceAtlas(face());
    expect(a.headless).toBe(true);
    expect(a.material.userData.faceAtlas).toMatchObject({ cols: 4, rows: 4, current: 'neutral' });
    expect(a.texture.repeat.x).toBeCloseTo(0.25);
  });
  it('switches expression via offset/repeat', () => {
    const a = drawFaceAtlas(face());
    expect(a.setExpression(a.material, 'angry')).toBe(true);
    expect(a.texture.offset.x).toBeCloseTo(0.5);
    expect(a.texture.offset.y).toBeCloseTo(1 / 2);
    expect(a.material.userData.faceAtlas.current).toBe('angry');
    expect(a.setExpression(a.texture, 'smile')).toBe(true);
    expect(a.texture.offset.x).toBeCloseTo(0.25);
    expect(a.texture.offset.y).toBeCloseTo(3 / 4);
    expect(setExpression(a.material, 'nope')).toBe(false);
  });
  it('honours initial expression', () => {
    const a = drawFaceAtlas({ ...face(), expression: 'happy' });
    expect(a.texture.offset.x).toBeCloseTo(0.75);
  });
  it('draws every preset combination without throwing', () => {
    for (const eyes of EYE_PRESETS) for (const brows of BROW_PRESETS)
      for (const mouth of MOUTH_PRESETS) for (const cheeks of CHEEK_PRESETS) {
        const m = mockCanvas();
        const cfg = {
          ...face(),
          eyes: { preset: eyes, color: '#000000' }, brows: { preset: brows, color: '#111111' },
          mouth: { preset: mouth, color: '#822222' }, cheeks: { preset: cheeks, color: '#ff8888' },
        };
        const a = drawFaceAtlas(cfg, { canvasFactory: m.factory });
        expect(a.headless).toBe(false);
        expect(m.calls.length).toBeGreaterThan(20);
      }
  });
  it('unknown presets fall back instead of throwing', () => {
    const m = mockCanvas();
    const cfg = { ...face(), eyes: { preset: '???', color: '#000' }, mouth: { preset: '???', color: '#000' } };
    expect(() => drawFaceAtlas(cfg, { canvasFactory: m.factory })).not.toThrow();
  });
  it('createFaceMaterial returns the atlas material', () => {
    expect(createFaceMaterial(face()).map).toBeTruthy();
  });
});

async function loadHelper(): Promise<Record<string, (...a: any[]) => any>> {
  const url = pathToFileURL(resolve(__dirname, '../../public/face-helper.js')).href;
  return import(/* @vite-ignore */ url);
}

function model() {
  const a = drawFaceAtlas(face());
  const root = new THREE.Group();
  const head = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: 0xff0000 }));
  head.name = 'head';
  const f = new THREE.Mesh(new THREE.PlaneGeometry(), a.material);
  f.name = 'face';
  root.add(head, f);
  return { root, a, f };
}

describe('face-helper.js', () => {
  afterEach(() => vi.useRealTimers());

  it('is shipped as source string without imports', () => {
    expect(faceHelperSource).toContain('export function setExpression');
    expect(faceHelperSource).not.toMatch(/^\s*import\s/m);
  });
  it('setExpression moves the cell; flipY=false (GLTFLoader) uses top-origin v', async () => {
    const h = await loadHelper();
    const { root, a } = model();
    expect(h.setExpression!(root, 'sad')).toBe(true);
    expect(a.texture.offset.x).toBeCloseTo(0.25);
    expect(a.texture.offset.y).toBeCloseTo(1 / 2);
    expect(h.getExpression!(root)).toBe('sad');
    expect(h.setExpression!(root, 'nope')).toBe(false);
    a.texture.flipY = false;
    h.setExpression!(root, 'sad');
    expect(a.texture.offset.y).toBeCloseTo(1 / 4);
  });
  it('setExpression prefers the recorded faceAtlas.flipY over texture.flipY (exported GLB)', async () => {
    const h = await loadHelper();
    const { root, a } = model();
    a.texture.flipY = false; // as loaded by GLTFLoader
    a.material.userData.faceAtlas.flipY = true; // recorded at export
    h.setExpression!(root, 'sad');
    expect(a.texture.offset.toArray()).toEqual(cellTransform(4, 4, 1, 1, true).offset);
    expect(setExpression(a.material, 'neutral')).toBe(true);
    expect(a.texture.offset.toArray()).toEqual(cellTransform(4, 4, 0, 0, true).offset);
  });
  it('startAutoBlink blinks then restores, stop cancels', async () => {
    const h = await loadHelper();
    vi.useFakeTimers();
    const { root } = model();
    h.setExpression!(root, 'smile');
    const stop = h.startAutoBlink!(root, { minInterval: 100, maxInterval: 100, duration: 50 });
    vi.advanceTimersByTime(101);
    expect(h.getExpression!(root)).toBe('blink');
    vi.advanceTimersByTime(51);
    expect(h.getExpression!(root)).toBe('smile');
    vi.advanceTimersByTime(101);
    expect(h.getExpression!(root)).toBe('blink');
    stop();
    expect(h.getExpression!(root)).toBe('smile');
    vi.advanceTimersByTime(1000);
    expect(h.getExpression!(root)).toBe('smile');
  });
  it('does not blink over happy', async () => {
    const h = await loadHelper();
    vi.useFakeTimers();
    const { root } = model();
    h.setExpression!(root, 'happy');
    const stop = h.startAutoBlink!(root, { minInterval: 10, maxInterval: 10 });
    vi.advanceTimersByTime(500);
    expect(h.getExpression!(root)).toBe('happy');
    stop();
  });
  it('toToon swaps materials and keeps map + atlas', async () => {
    const h = await loadHelper();
    const { root, a } = model();
    h.toToon!(root, THREE);
    let faceMat: THREE.Material | undefined;
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) expect(m.material).toBeInstanceOf(THREE.MeshToonMaterial);
      if (o.name === 'face') faceMat = (o as THREE.Mesh).material as THREE.Material;
    });
    expect((faceMat as THREE.MeshToonMaterial).map).toBe(a.texture);
    expect(faceMat!.userData.faceAtlas).toBeTruthy();
    expect(h.setExpression!(root, 'blink')).toBe(true);
  });
});
