import * as THREE from 'three';
import type { FaceConfig } from '../config/schema';
import {
  ATLAS_COLS, ATLAS_ROWS, EXPRESSIONS, cellTransform, createAtlasInfo, effectiveFlipY,
  type ExpressionSpec, type FaceAtlasInfo,
} from './expressions';
import { drawBrow, drawCheeks, drawEye, drawMouth, EYE_X } from './features';

export interface CanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): CanvasRenderingContext2D | null;
}
export type CanvasFactory = (width: number, height: number) => CanvasLike | null;

export interface FaceAtlasOptions {
  /** Pixels per (square) cell (default 512 => 2048px-wide atlas, 4x4 grid). */
  cellSize?: number;
  /** Override canvas creation (tests / workers). Default: DOM canvas, then OffscreenCanvas, else none. */
  canvasFactory?: CanvasFactory;
}

export interface FaceAtlas {
  texture: THREE.CanvasTexture;
  material: THREE.MeshStandardMaterial;
  cells: Record<string, [number, number]>;
  /** True when no canvas was available (node): texture has no pixels. */
  headless: boolean;
  setExpression(target: THREE.Material | THREE.Texture, name: string): boolean;
  dispose(): void;
}

export const defaultCanvasFactory: CanvasFactory = (w, h) => {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h) as unknown as CanvasLike;
  return null;
};

/** Apply expression `name` to a face material or texture carrying userData.faceAtlas. Returns false if unknown. */
export function setExpression(target: THREE.Material | THREE.Texture, name: string): boolean {
  const mat = target as THREE.Material & { map?: THREE.Texture | null };
  const tex: THREE.Texture | null | undefined = (target as THREE.Texture).isTexture ? (target as THREE.Texture) : mat.map;
  const info = (target.userData.faceAtlas ?? tex?.userData.faceAtlas) as FaceAtlasInfo | undefined;
  if (!tex || !info) return false;
  const cell = info.cells[name];
  if (!cell) return false;
  const t = cellTransform(info.cols, info.rows, cell[0], cell[1], effectiveFlipY(info, tex));
  tex.repeat.set(t.repeat[0], t.repeat[1]);
  tex.offset.set(t.offset[0], t.offset[1]);
  info.current = name;
  return true;
}

function lighten(hex: string): string {
  const c = new THREE.Color(hex);
  c.lerp(new THREE.Color(1, 1, 1), 0.35);
  return `#${c.getHexString()}`;
}

/** Draw one expression's features into the unit square (caller sets up transform + clip). */
function drawCellFeatures(ctx: CanvasRenderingContext2D, cfg: FaceConfig, e: ExpressionSpec) {
  drawCheeks(ctx, cfg.cheeks.preset, e.cheek, cfg.cheeks.color);
  drawBrow(ctx, cfg.brows.preset, 'L', EYE_X[0], e.browRaise, e.browTilt, cfg.brows.color);
  drawBrow(ctx, cfg.brows.preset, 'R', EYE_X[1], e.browRaiseR ?? e.browRaise, e.browTilt, cfg.brows.color);
  drawEye(ctx, cfg.eyes.preset, e.eyeL, EYE_X[0], cfg.eyes.color);
  drawEye(ctx, cfg.eyes.preset, e.eyeR, EYE_X[1], cfg.eyes.color);
  drawMouth(ctx, cfg.mouth.preset, e.mouth, cfg.mouth.color, lighten(cfg.cheeks.color));
}

function drawAtlas(ctx: CanvasRenderingContext2D, cell: number, cfg: FaceConfig) {
  EXPRESSIONS.forEach((e, i) => {
    ctx.save();
    ctx.translate((i % ATLAS_COLS) * cell, Math.floor(i / ATLAS_COLS) * cell);
    ctx.beginPath();
    ctx.rect(0, 0, cell, cell);
    ctx.clip();
    ctx.scale(cell, cell);
    drawCellFeatures(ctx, cfg, e);
    ctx.restore();
  });
}

export interface FaceThumbnailOptions {
  /** Square size in px (default 96). */
  size?: number;
  /** Fill behind the features (e.g. skin colour); transparent when omitted. */
  background?: string;
  canvasFactory?: CanvasFactory;
}

/**
 * Draw a single atlas cell (one expression) as a small standalone canvas — used for the
 * editor's face feature / expression option cards. Returns null when no canvas is available.
 * Unknown expression names fall back to 'neutral'.
 */
export function drawFaceThumbnail(faceConfig: FaceConfig, expression: string, opts: FaceThumbnailOptions = {}): CanvasLike | null {
  const size = opts.size ?? 96;
  const canvas = (opts.canvasFactory ?? defaultCanvasFactory)(size, size);
  const ctx = canvas?.getContext('2d') ?? null;
  if (!canvas || !ctx) return null;
  if (opts.background) {
    ctx.fillStyle = opts.background;
    ctx.fillRect(0, 0, size, size);
  }
  const e = EXPRESSIONS.find((x) => x.name === expression) ?? EXPRESSIONS[0]!;
  ctx.save();
  ctx.scale(size, size);
  drawCellFeatures(ctx, faceConfig, e);
  ctx.restore();
  return canvas;
}

export function drawFaceAtlas(faceConfig: FaceConfig, opts: FaceAtlasOptions = {}): FaceAtlas {
  const cell = opts.cellSize ?? 512;
  const w = cell * ATLAS_COLS;
  const h = cell * ATLAS_ROWS;
  const canvas = (opts.canvasFactory ?? defaultCanvasFactory)(w, h);
  const ctx = canvas?.getContext('2d') ?? null;
  const headless = !canvas || !ctx;
  if (ctx) drawAtlas(ctx, cell, faceConfig);

  // Headless (node, no canvas): inert stub so material/userData logic still works.
  const source = (canvas ?? { width: w, height: h }) as unknown as HTMLCanvasElement;
  const texture = new THREE.CanvasTexture(source);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false; // avoids bleeding between cells
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = !headless;

  const info = createAtlasInfo(faceConfig.expression);
  const material = new THREE.MeshStandardMaterial({
    map: texture, transparent: true, depthWrite: false, roughness: 1, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  material.name = 'face';
  material.userData.faceAtlas = info;
  texture.userData.faceAtlas = info;

  const set = (target: THREE.Material | THREE.Texture, name: string) => setExpression(target, name);
  set(material, faceConfig.expression in info.cells ? faceConfig.expression : 'neutral');
  return {
    texture, material, cells: info.cells, headless,
    setExpression: set,
    dispose() { texture.dispose(); material.dispose(); },
  };
}

/** Face material for `new MaterialFactory({ faceMaterial })`. Call `.dispose()` on the old one when rebuilding. */
export function createFaceMaterial(faceConfig: FaceConfig, opts?: FaceAtlasOptions): THREE.MeshStandardMaterial {
  return drawFaceAtlas(faceConfig, opts).material;
}
