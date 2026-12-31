/**
 * face-helper.js — plain ES module, no imports. Pass three.js in where needed.
 *
 * The exported GLB's `face` mesh carries a texture atlas of expressions. glTF cannot
 * animate texture swaps, so expressions are switched at runtime by moving the texture's
 * offset/repeat onto one cell. Layout lives in material extras:
 *   material.userData.faceAtlas = { cols, rows, cells: { name: [col, row] }, current, flipY }
 * (row 0 = top row of the *original* atlas). `flipY` records the editor texture's flipY:
 * GLTFExporter bakes it into the stored image and GLTFLoader loads with flipY=false, so
 * the cell math must use the recorded value, not the loaded texture's flipY.
 *
 * 3D face (rev10+, SPEC Q67): no atlas; the face meshes carry ARKit-named morph targets and the exported root
 * node's extras hold the expression weight sets: userData.faceExpressions = { name: { eyeBlinkLeft: 1, ... } }.
 * setExpression / getExpression / startAutoBlink work the same on both kinds of export.
 *
 *   import { setExpression, startAutoBlink, toToon } from './face-helper.js';
 *   setExpression(gltf.scene, 'happy');
 *   const stop = startAutoBlink(gltf.scene);
 */

/** Meshes named "face" under `model`. */
export function findFaceMeshes(model) {
  const out = [];
  model.traverse((o) => {
    if (o.name === 'face' && (o.isMesh || o.material)) out.push(o);
  });
  return out;
}

function atlasOf(mesh) {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const m of mats) {
    if (!m) continue;
    const info = (m.userData && m.userData.faceAtlas) || (mesh.userData && mesh.userData.faceAtlas);
    if (info && m.map) return { info, tex: m.map };
  }
  return null;
}

/** Offset/repeat for a cell. flipY = faceAtlas.flipY if recorded, else texture.flipY. */
export function cellTransform(cols, rows, col, row, flipY) {
  return {
    repeat: [1 / cols, 1 / rows],
    offset: [col / cols, flipY ? 1 - (row + 1) / rows : row / rows],
  };
}

export const ARKIT_KEYS = [
  'eyeBlinkLeft', 'eyeBlinkRight', 'eyeWideLeft', 'eyeWideRight', 'eyeSquintLeft', 'eyeSquintRight',
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'jawOpen', 'mouthClose', 'mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight',
  'mouthPucker', 'mouthFunnel', 'mouthLeft', 'mouthRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight', 'tongueOut',
];

/** 3D face: { root, sets } when `model` (or an ancestor) carries userData.faceExpressions. */
function expressionSets(model) {
  for (let o = model; o; o = o.parent) {
    if (o.userData && o.userData.faceExpressions) return { root: o, sets: o.userData.faceExpressions };
  }
  let found = null;
  model.traverse((o) => { if (!found && o.userData && o.userData.faceExpressions) found = { root: o, sets: o.userData.faceExpressions }; });
  return found;
}

/** 3D face: apply a weight set to every ARKit-named morph target under `model`. */
export function applyFaceWeights(model, weights) {
  let n = 0;
  model.traverse((m) => {
    const dict = m.morphTargetDictionary;
    if (!dict || !m.morphTargetInfluences) return;
    for (const key of ARKIT_KEYS) {
      if (dict[key] === undefined) continue;
      m.morphTargetInfluences[dict[key]] = weights[key] || 0;
      n++;
    }
  });
  return n > 0;
}

/** Show expression `name` on every face mesh. Returns true if at least one mesh changed. */
export function setExpression(model, name) {
  const s3 = expressionSets(model);
  if (s3) {
    if (!s3.sets[name] || !applyFaceWeights(model, s3.sets[name])) return false;
    s3.root.userData.faceExpression = name;
    return true;
  }
  let changed = false;
  for (const mesh of findFaceMeshes(model)) {
    const a = atlasOf(mesh);
    const cell = a && a.info.cells[name];
    if (!cell) continue;
    const flipY = typeof a.info.flipY === 'boolean' ? a.info.flipY : a.tex.flipY;
    const t = cellTransform(a.info.cols, a.info.rows, cell[0], cell[1], flipY);
    a.tex.repeat.set(t.repeat[0], t.repeat[1]);
    a.tex.offset.set(t.offset[0], t.offset[1]);
    a.info.current = name;
    changed = true;
  }
  return changed;
}

/** Current expression name of the first face mesh (or null). */
export function getExpression(model) {
  const s3 = expressionSets(model);
  if (s3) return s3.root.userData.faceExpression || null;
  for (const mesh of findFaceMeshes(model)) {
    const a = atlasOf(mesh);
    if (a) return a.info.current || null;
  }
  return null;
}

/**
 * Blink at random intervals. opts: { minInterval=2000, maxInterval=5000, duration=120 (ms),
 * blinkName='blink', random=Math.random }. Only blinks from open-eyed expressions
 * (skips 'happy'/'blink'). Returns stop(); stop restores the pre-blink expression.
 */
export function startAutoBlink(model, opts = {}) {
  const minI = opts.minInterval ?? 2000;
  const maxI = opts.maxInterval ?? 5000;
  const dur = opts.duration ?? 120;
  const blinkName = opts.blinkName ?? 'blink';
  const skip = opts.skip ?? ['happy', blinkName];
  const rnd = opts.random ?? Math.random;
  let timer = null;
  let restore = null;
  let stopped = false;

  const schedule = () => {
    timer = setTimeout(blink, minI + rnd() * (maxI - minI));
  };
  const blink = () => {
    if (stopped) return;
    const cur = getExpression(model);
    if (cur && !skip.includes(cur) && setExpression(model, blinkName)) {
      restore = cur;
      timer = setTimeout(() => {
        // only restore if nobody changed the expression meanwhile
        if (getExpression(model) === blinkName) setExpression(model, restore);
        restore = null;
        if (!stopped) schedule();
      }, dur);
    } else {
      schedule();
    }
  };
  schedule();

  return function stop() {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (restore && getExpression(model) === blinkName) setExpression(model, restore);
    restore = null;
  };
}

/**
 * Replace every material under `model` with a MeshToonMaterial (keeps color, map, alpha,
 * side and the face atlas userData). Pass the three namespace: toToon(model, THREE).
 * Optional gradientMap texture as third argument.
 */
export function toToon(model, THREE, gradientMap) {
  const cache = new Map();
  const convert = (src) => {
    if (src.isMeshToonMaterial) return src;
    let out = cache.get(src);
    if (!out) {
      out = new THREE.MeshToonMaterial({
        color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
        map: src.map || null,
        transparent: !!src.transparent,
        opacity: src.opacity ?? 1,
        alphaTest: src.alphaTest || 0,
        side: src.side,
        depthWrite: src.depthWrite,
        polygonOffset: src.polygonOffset,
        polygonOffsetFactor: src.polygonOffsetFactor,
        polygonOffsetUnits: src.polygonOffsetUnits,
        gradientMap: gradientMap || null,
      });
      out.name = src.name;
      out.userData = src.userData; // keeps faceAtlas (shared object => setExpression keeps working)
      cache.set(src, out);
    }
    return out;
  };
  model.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    o.material = Array.isArray(o.material) ? o.material.map(convert) : convert(o.material);
  });
  return model;
}
