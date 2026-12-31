/**
 * Face feature drawing presets — soft vinyl-toy style. All coordinates are in cell units (cell = 1x1).
 * Pure canvas-2d, no three. Gradient creation tolerates stub canvases (returns a flat fallback colour).
 */
import type { EyeState, MouthMood } from './expressions';

export const EYE_PRESETS = ['dot', 'round', 'oval', 'sparkle'] as const;
export const BROW_PRESETS = ['soft', 'thick', 'straight', 'none'] as const;
export const MOUTH_PRESETS = ['smile', 'cat', 'flat', 'open', 'tiny'] as const;
export const CHEEK_PRESETS = ['blush', 'stripes', 'round', 'none'] as const;

type Ctx = CanvasRenderingContext2D;

/*
 * Layout (cell units, v from the top) tuned for the clay face plate (parts/body/common.ts
 * clayFacePlate: square covering most of the head front): big, wide-set eyes a bit below the
 * plate centre, brows just above, small mouth under the 3D nose, blush under the outer eyes.
 * (EYE_X / EYE_SCALE tuned against the reference faces: centres at 0.30 / 0.70 of the plate.)
 */
const EYE_Y = 0.565;   // Q62: eye centres ~ head mid-height, wider set
const BROW_Y = 0.395;
const MOUTH_Y = 0.745;
const CHEEK_Y = 0.66;
export const EYE_X = [0.275, 0.725] as const;
/** Global eye size multiplier (iris/sclera presets are authored at 1). */
const EYE_SCALE = 1.42;   // Q62: larger bead eyes (ref-turnaround-boy)
const CHEEK_X = [0.2, 0.8] as const;

/* ---------- colour helpers ---------- */

function parseHex(hex: string): [number, number, number] {
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(n)) return [0, 0, 0];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Mix `a` toward `b` by t (0..1). Returns #rrggbb. */
function mix(a: string, b: string, t: number): string {
  const A = parseHex(a);
  const B = parseHex(b);
  const c = A.map((v, i) => Math.round(v + (B[i]! - v) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function rgba(hex: string, a: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a))})`;
}

type Stops = readonly (readonly [number, string])[];

function applyStops(g: CanvasGradient | undefined | null, stops: Stops, fallback: string): string | CanvasGradient {
  if (!g || typeof g.addColorStop !== 'function') return fallback;
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}

function radial(
  ctx: Ctx, x0: number, y0: number, r0: number, x1: number, y1: number, r1: number, stops: Stops, fallback: string,
) {
  return applyStops(ctx.createRadialGradient(x0, y0, r0, x1, y1, r1), stops, fallback);
}

/* ---------- primitives ---------- */

function ellipsePath(ctx: Ctx, x: number, y: number, rx: number, ry: number) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
}

function fillEllipse(ctx: Ctx, x: number, y: number, rx: number, ry: number) {
  ellipsePath(ctx, x, y, rx, ry);
  ctx.fill();
}

function stroke(ctx: Ctx, color: string, w: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

function arc(ctx: Ctx, x0: number, y0: number, cx: number, cy: number, x1: number, y1: number) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo(cx, cy, x1, y1);
  ctx.stroke();
}

/** Soft line: faint wide halo + core stroke (reads as a rounded vinyl-paint stroke). */
function softArc(
  ctx: Ctx, color: string, w: number, x0: number, y0: number, cx: number, cy: number, x1: number, y1: number,
) {
  ctx.save();
  ctx.globalAlpha *= 0.12;
  stroke(ctx, color, w * 1.5);
  arc(ctx, x0, y0, cx, cy, x1, y1);
  ctx.restore();
  stroke(ctx, color, w);
  arc(ctx, x0, y0, cx, cy, x1, y1);
}

/* ---------- clay emboss ---------- */

const EMBOSS = 0.0065;

/**
 * Fake raised clay relief: a soft dark shadow offset to the lower-right and a light rim offset
 * to the upper-left are drawn first (same shapes, recoloured), then the feature on top.
 */
function embossed(ctx: Ctx, draw: (c: Ctx) => void) {
  const passes: [number, number, string][] = [
    [EMBOSS, EMBOSS * 1.3, 'rgba(70,32,20,0.28)'],
    [-EMBOSS, -EMBOSS, 'rgba(255,255,255,0.45)'],
  ];
  for (const [dx, dy, tint] of passes) {
    ctx.save();
    ctx.translate(dx, dy);
    draw(new Proxy(ctx, {
      get(t, k) {
        const v = Reflect.get(t, k) as unknown;
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
      set(t, k, v) {
        return Reflect.set(t, k, k === 'fillStyle' || k === 'strokeStyle' ? tint : v);
      },
    }));
    ctx.restore();
  }
  draw(ctx);
}

export function drawEye(ctx: Ctx, preset: string, state: EyeState, x: number, color: string) {
  embossed(ctx, (c) => drawEyeRaw(c, preset, state, x, color));
}

export function drawBrow(
  ctx: Ctx, preset: string, side: 'L' | 'R', x: number, raise: number, tilt: number, color: string,
) {
  embossed(ctx, (c) => drawBrowRaw(c, preset, side, x, raise, tilt, color));
}

/* ---------- eyes ---------- */

interface IrisStyle {
  /** Half-size of the iris ellipse. */
  rx: number;
  ry: number;
  /** White sclera behind the iris (rx, ry of the eye white), or null for iris-only eyes. */
  sclera: [number, number] | null;
  sparkle?: boolean;
}

function irisStyle(preset: string): IrisStyle {
  switch (preset) {
    case 'round': return { rx: 0.046, ry: 0.052, sclera: null };
    case 'oval': return { rx: 0.04, ry: 0.062, sclera: null };
    case 'sparkle': return { rx: 0.046, ry: 0.062, sclera: null, sparkle: true };
    case 'dot':
    default: return { rx: 0.046, ry: 0.062, sclera: null };
  }
}

/** Clay-sheet eye: solid dark-brown oval + ONE small white highlight top-right. Centered at origin. */
function drawIris(ctx: Ctx, st: IrisStyle, color: string) {
  const { rx, ry } = st;
  ctx.fillStyle = color;
  fillEllipse(ctx, 0, 0, rx, ry);
  ctx.fillStyle = '#ffffff';
  ctx.globalAlpha *= 0.85;
  fillEllipse(ctx, rx * 0.34, -ry * 0.36, rx * 0.17, rx * 0.17);
  ctx.globalAlpha /= 0.85;
  if (st.sparkle) {
    ctx.globalAlpha = 0.8;
    fillEllipse(ctx, -rx * 0.4, ry * 0.4, rx * 0.1, rx * 0.1);
    ctx.globalAlpha = 1;
  }
}

function drawOpenEye(ctx: Ctx, preset: string, color: string, dir: number, cover = 0, droop = false) {
  const st = irisStyle(preset);
  const [sx, sy] = st.sclera ?? [st.rx, st.ry];
  const top = -Math.max(sy, st.ry);
  const bottom = Math.max(sy, st.ry);
  ctx.save();
  if (cover > 0) {
    // lid covers the upper part of the eye
    ctx.beginPath();
    ctx.rect(-0.2, top + (bottom - top) * cover, 0.4, 0.4);
    ctx.clip();
  }
  if (st.sclera) {
    ctx.fillStyle = radial(ctx, 0, 0, sx * 0.3, 0, 0, sx * 1.1, [[0, '#ffffff'], [0.7, '#fbf7f4'], [1, '#e8dfdb']], '#ffffff');
    fillEllipse(ctx, 0, 0, sx, sy);
  }
  drawIris(ctx, st, color);
  ctx.restore();
  if (cover > 0) {
    // flat heavy lid line at the cover edge
    const ly = top + (bottom - top) * cover;
    const w = Math.max(sx, st.rx) * 1.1;
    const lineColor = color;
    stroke(ctx, lineColor, 0.02);
    arc(ctx, -w, ly + (droop ? -dir * 0.008 : 0), 0, ly - 0.012, w, ly + (droop ? dir * 0.008 : 0));
    if (droop) {
      // faint bag line under the eye
      ctx.save();
      ctx.globalAlpha = 0.35;
      softArc(ctx, mix(color, '#7a4a3a', 0.4), 0.01, -w * 0.8, bottom + 0.022, 0, bottom + 0.04, w * 0.8, bottom + 0.022);
      ctx.restore();
    }
  } else {
  }
}

function drawEyeRaw(ctx: Ctx, preset: string, state: EyeState, x: number, color: string) {
  const y = EYE_Y;
  const dir = x < 0.5 ? -1 : 1;
  const lineColor = color;
  if (state === 'closed' || state === 'happy') {
    // soft curved lines: closed = gentle downward smile-curve (lashes), happy = upward arch
    const bend = state === 'happy' ? -0.062 : 0.034;
    stroke(ctx, lineColor, 0.042);
    arc(ctx, x - 0.075, y + (state === 'happy' ? 0.012 : 0), x, y + bend * 2 + (state === 'happy' ? 0.012 : 0), x + 0.075, y + (state === 'happy' ? 0.012 : 0));
    return;
  }
  if (state === 'squeeze') {
    // >< eyes: image-left '>' (tip points inward/right), image-right '<'
    const d = x < 0.5 ? 1 : -1;
    const hw = 0.055;
    const hh = 0.05;
    const tipX = x + d * hw * 0.8;
    softArc(ctx, lineColor, 0.042, x - d * hw, y - hh, x - d * hw * 0.1, y - hh * 0.35, tipX, y);
    softArc(ctx, lineColor, 0.042, tipX, y, x - d * hw * 0.1, y + hh * 0.35, x - d * hw, y + hh);
    return;
  }
  const s = (state === 'wide' ? 1.15 : state === 'round' ? 1.08 : 1) * EYE_SCALE;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  if (state === 'half') drawOpenEye(ctx, preset, color, dir, 0.5);
  else if (state === 'droop') drawOpenEye(ctx, preset, color, dir, 0.4, true);
  else drawOpenEye(ctx, preset, color, dir);
  ctx.restore();
}

/* ---------- brows ---------- */

function drawBrowRaw(
  ctx: Ctx, preset: string, side: 'L' | 'R', x: number, raise: number, tilt: number, color: string,
) {
  if (preset === 'none') return;
  ctx.save();
  ctx.translate(x, BROW_Y - raise);
  // image-left brow: inner end is on the right => + rotation lowers it; mirror for the right brow
  ctx.rotate(side === 'L' ? tilt : -tilt);
  ctx.globalAlpha = 0.9;
  ctx.scale(1.35, 1.35);
  if (preset === 'thick') {
    softArc(ctx, color, 0.058, -0.05, 0.005, 0, -0.012, 0.05, 0.005);   // Q62: thick brow
  } else if (preset === 'straight') {
    softArc(ctx, color, 0.03, -0.055, 0, 0, 0, 0.055, 0);
  } else {
    softArc(ctx, color, 0.03, -0.055, 0.007, 0, -0.022, 0.055, 0.007);
  }
  ctx.restore();
}

/* ---------- mouth ---------- */

function mouthFill(color: string) {
  return mix(mix(color, '#7a2a2a', 0.5), '#000000', 0.25);
}

/** Closed-lips filled blob with tongue tint, clipped. Used by grin / laugh / open. */
function openMouth(
  ctx: Ctx, x: number, y: number, w: number, depth: number, topCurve: number,
  color: string, tongue: string, tongueSize = 0.6,
) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x - w, y);
  ctx.quadraticCurveTo(x, y + topCurve, x + w, y);
  ctx.bezierCurveTo(x + w * 0.95, y + depth * 1.15, x + w * 0.35, y + depth * 1.3, x, y + depth * 1.3);
  ctx.bezierCurveTo(x - w * 0.35, y + depth * 1.3, x - w * 0.95, y + depth * 1.15, x - w, y);
  ctx.closePath();
  ctx.fillStyle = mouthFill(color);
  ctx.fill();
  ctx.clip();
  // tongue
  ctx.fillStyle = radial(ctx, x, y + depth * 1.15, 0.005, x, y + depth * 1.15, w * 0.9,
    [[0, mix(tongue, '#ffffff', 0.25)], [1, mix(tongue, '#c04a5a', 0.4)]], tongue);
  fillEllipse(ctx, x, y + depth * 1.3, w * tongueSize, depth * 0.55);
  ctx.restore();
  // soft lip outline
  stroke(ctx, mix(color, '#000000', 0.2), 0.011);
  ctx.beginPath();
  ctx.moveTo(x - w, y);
  ctx.quadraticCurveTo(x, y + topCurve, x + w, y);
  ctx.bezierCurveTo(x + w * 0.95, y + depth * 1.15, x + w * 0.35, y + depth * 1.3, x, y + depth * 1.3);
  ctx.bezierCurveTo(x - w * 0.35, y + depth * 1.3, x - w * 0.95, y + depth * 1.15, x - w, y);
  ctx.closePath();
  ctx.stroke();
}

export function drawMouth(ctx: Ctx, preset: string, mood: MouthMood, color: string, tongue: string) {
  embossed(ctx, (c) => {
    c.save();
    c.translate(0.5, MOUTH_Y);
    c.scale(1.6, 1.6);
    c.translate(-0.5, -MOUTH_Y);
    drawMouthShape(c, preset, mood, color, tongue);
    c.restore();
  });
}

function drawMouthShape(ctx: Ctx, preset: string, mood: MouthMood, color: string, tongue: string) {
  const x = 0.5;
  const y = MOUTH_Y;
  const lw = 0.024;
  ctx.fillStyle = color;
  stroke(ctx, color, lw);
  const pinkTongue = mix(tongue, '#e0607a', 0.5);
  switch (mood) {
    case 'grin': // happy = closed thick smile
      softArc(ctx, color, lw, x - 0.055, y - 0.006, x, y + 0.046, x + 0.055, y - 0.006);
      return;
    case 'laugh':
      openMouth(ctx, x, y - 0.018, 0.05, 0.05, 0.01, color, tongue, 0.62);
      return;
    case 'o':
      ctx.fillStyle = mouthFill(color);
      fillEllipse(ctx, x, y + 0.026, 0.04, 0.055);
      ctx.fillStyle = pinkTongue;
      fillEllipse(ctx, x, y + 0.05, 0.026, 0.02);
      return;
    case 'cheeky':
      ctx.fillStyle = pinkTongue;
      ctx.beginPath();
      ctx.moveTo(x - 0.02, y + 0.012);
      ctx.lineTo(x - 0.02, y + 0.032);
      ctx.bezierCurveTo(x - 0.02, y + 0.075, x + 0.035, y + 0.075, x + 0.035, y + 0.032);
      ctx.lineTo(x + 0.035, y + 0.012);
      ctx.closePath();
      ctx.fill();
      stroke(ctx, mix(pinkTongue, '#7a2a3a', 0.5), 0.008);
      arc(ctx, x + 0.008, y + 0.04, x + 0.01, y + 0.05, x + 0.008, y + 0.06);
      stroke(ctx, color, lw);
      softArc(ctx, color, lw, x - 0.05, y - 0.004, x, y + 0.04, x + 0.05, y - 0.004);
      return;
    case 'curious':
      ctx.fillStyle = mouthFill(color);
      fillEllipse(ctx, x, y + 0.012, 0.014, 0.018);
      return;
    case 'sad':
      softArc(ctx, color, lw, x - 0.04, y + 0.025, x, y - 0.008, x + 0.04, y + 0.025);
      return;
    case 'angry':
      softArc(ctx, color, lw, x - 0.045, y + 0.022, x, y - 0.008, x + 0.045, y + 0.022);
      return;
    case 'smirk':
      softArc(ctx, color, lw, x - 0.04, y + 0.008, x + 0.012, y + 0.016, x + 0.05, y - 0.014);
      return;
    case 'sleepy':
      ctx.fillStyle = mouthFill(color);
      fillEllipse(ctx, x, y + 0.012, 0.016, 0.013);
      return;
    case 'tired':
      softArc(ctx, color, lw, x - 0.04, y + 0.014, x - 0.02, y - 0.002, x, y + 0.012);
      softArc(ctx, color, lw, x, y + 0.012, x + 0.02, y + 0.026, x + 0.04, y + 0.01);
      return;
    default:
      break;
  }
  const smile = mood === 'smile';
  switch (preset) {
    case 'cat': {
      const w = smile ? 0.03 : 0.025;
      const d = smile ? 0.024 : 0.015;
      softArc(ctx, color, lw, x - w * 2, y, x - w, y + d * 2, x, y);
      softArc(ctx, color, lw, x, y, x + w, y + d * 2, x + w * 2, y);
      break;
    }
    case 'flat':
      if (smile) softArc(ctx, color, lw, x - 0.05, y, x, y + 0.036, x + 0.05, y);
      else softArc(ctx, color, lw, x - 0.035, y + 0.008, x, y + 0.01, x + 0.035, y + 0.008);
      break;
    case 'open':
      if (smile) openMouth(ctx, x, y - 0.004, 0.04, 0.032, 0.008, color, tongue, 0.5);
      else {
        ctx.fillStyle = mouthFill(color);
        fillEllipse(ctx, x, y + 0.01, 0.016, 0.014);
      }
      break;
    case 'tiny':
      if (smile) softArc(ctx, color, lw, x - 0.03, y, x, y + 0.026, x + 0.03, y);
      else {
        ctx.fillStyle = color;
        fillEllipse(ctx, x, y + 0.008, 0.01, 0.008);
      }
      break;
    case 'smile':
    default:
      if (smile) softArc(ctx, color, lw, x - 0.07, y - 0.002, x, y + 0.042, x + 0.07, y - 0.002);   // Q62: wider, softer
      else softArc(ctx, color, lw, x - 0.036, y + 0.006, x, y + 0.008, x + 0.036, y + 0.006);
      break;
  }
}

/* ---------- cheeks ---------- */

export function drawCheeks(ctx: Ctx, preset: string, intensity: number, color: string) {
  if (preset === 'none') return;
  for (const x of CHEEK_X) {
    switch (preset) {
      case 'stripes': {
        ctx.save();
        ctx.globalAlpha = Math.min(1, 0.75 * intensity);
        for (let i = -1; i <= 1; i++) {
          const cx = x + i * 0.034;
          softArc(ctx, color, 0.012, cx - 0.014, CHEEK_Y + 0.03, cx, CHEEK_Y, cx + 0.014, CHEEK_Y - 0.03);
        }
        ctx.restore();
        break;
      }
      case 'round': {
        const a = Math.min(1, 0.8 * intensity);
        ctx.fillStyle = radial(ctx, x, CHEEK_Y, 0.004, x, CHEEK_Y, 0.05,
          [[0, rgba(color, a)], [0.6, rgba(color, a * 0.85)], [1, rgba(color, 0)]], rgba(color, a * 0.6));
        fillEllipse(ctx, x, CHEEK_Y, 0.05, 0.05);
        break;
      }
      case 'blush':
      default: {
        const a = Math.min(1, 0.72 * intensity);   // Q62/Q63: soft rosy blush, readable on both frames
        ctx.save();
        ctx.translate(x, CHEEK_Y);
        ctx.scale(1, 0.65);
        ctx.fillStyle = radial(ctx, 0, 0, 0, 0, 0, 0.1,
          [[0, rgba(color, a)], [0.6, rgba(color, a * 0.6)], [1, rgba(color, 0)]], rgba(color, a * 0.4));
        ctx.fillRect(-0.11, -0.11, 0.22, 0.22);
        ctx.restore();
        break;
      }
    }
  }
}
