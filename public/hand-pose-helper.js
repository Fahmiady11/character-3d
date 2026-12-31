/**
 * hand-pose-helper.js — plain ES module, no imports (Q45c).
 *
 * Finger gestures for the exported character, LAYERED over any playing clip: body clips never key the
 * 30 Mixamo finger bones, so after `mixer.update(dt)` you re-apply the stored gestures with `update(model)`
 * and the fingers keep e.g. a peace sign while the body walks.
 *
 *   import { setHandPose, applyConfiguredHandPose, update } from './hand-pose-helper.js';
 *   applyConfiguredHandPose(gltf.scene);     // the gestures picked in the builder (stored in the GLB)
 *   setHandPose(gltf.scene, 'R', 'peace');   // or set one yourself: side 'L' | 'R'
 *   // every frame:
 *   mixer.update(dt);
 *   update(gltf.scene);
 *
 * The GLB also contains one-frame clips `hand_<L|R>_<gesture>` with the same data, if you prefer to blend
 * them with an AnimationMixer yourself.
 *
 * Gestures: open, relaxed, fist, grip, point, thumbs_up, peace, clap.
 * Data: local quaternions [x, y, z, w] per finger bone (bone rest rotation is identity).
 */

export const GESTURES = {
  open: {
    LeftHandThumb1: [0, -0.121869, 0, 0.992546],
    LeftHandThumb2: [0.026258, 0.026514, -0.022587, 0.999048],
    LeftHandThumb3: [0, 0, 0, 1],
    LeftHandIndex1: [-0.004889, -0.121771, 0, 0.992546],
    LeftHandIndex2: [0, 0, 0, 1],
    LeftHandIndex3: [0, 0, 0, 1],
    LeftHandMiddle1: [-0.001046, -0.026156, 0, 0.999657],
    LeftHandMiddle2: [0, 0, 0, 1],
    LeftHandMiddle3: [0, 0, 0, 1],
    LeftHandRing1: [0.003488, 0.087086, 0, 0.996195],
    LeftHandRing2: [0, 0, 0, 1],
    LeftHandRing3: [0, 0, 0, 1],
    LeftHandPinky1: [0.007701, 0.190654, 0, 0.981627],
    LeftHandPinky2: [0, 0, 0, 1],
    LeftHandPinky3: [0, 0, 0, 1],
    RightHandThumb1: [0, 0.121869, 0, 0.992546],
    RightHandThumb2: [0.026258, -0.026514, 0.022587, 0.999048],
    RightHandThumb3: [0, 0, 0, 1],
    RightHandIndex1: [-0.004889, 0.121771, 0, 0.992546],
    RightHandIndex2: [0, 0, 0, 1],
    RightHandIndex3: [0, 0, 0, 1],
    RightHandMiddle1: [-0.001046, 0.026156, 0, 0.999657],
    RightHandMiddle2: [0, 0, 0, 1],
    RightHandMiddle3: [0, 0, 0, 1],
    RightHandRing1: [0.003488, -0.087086, 0, 0.996195],
    RightHandRing2: [0, 0, 0, 1],
    RightHandRing3: [0, 0, 0, 1],
    RightHandPinky1: [0.007701, -0.190654, 0, 0.981627],
    RightHandPinky2: [0, 0, 0, 1],
    RightHandPinky3: [0, 0, 0, 1],
  },
  relaxed: {
    LeftHandThumb1: [0.265585, 0.255287, -0.009176, 0.929628],
    LeftHandThumb2: [0.073362, 0.074079, -0.063107, 0.992546],
    LeftHandThumb3: [0.045308, 0.039842, -0.035011, 0.997564],
    LeftHandIndex1: [0.013459, -0.034781, -0.120961, 0.991956],
    LeftHandIndex2: [0.013634, 0, -0.155839, 0.987688],
    LeftHandIndex3: [0.007596, 0, -0.086824, 0.996195],
    LeftHandMiddle1: [0.00273, 0, -0.156411, 0.987688],
    LeftHandMiddle2: [0.00333, 0, -0.19078, 0.981627],
    LeftHandMiddle3: [0.001824, 0, -0.104513, 0.994522],
    LeftHandRing1: [-0.015254, 0.034497, -0.190083, 0.981043],
    LeftHandRing2: [-0.011773, 0, -0.224643, 0.97437],
    LeftHandRing3: [-0.006378, 0, -0.121702, 0.992546],
    LeftHandPinky1: [-0.045589, 0.077091, -0.219621, 0.971466],
    LeftHandPinky2: [-0.036021, 0, -0.2563, 0.965926],
    LeftHandPinky3: [-0.019369, 0, -0.137819, 0.990268],
    RightHandThumb1: [0.265585, -0.255287, 0.009176, 0.929628],
    RightHandThumb2: [0.073362, -0.074079, 0.063107, 0.992546],
    RightHandThumb3: [0.045308, -0.039842, 0.035011, 0.997564],
    RightHandIndex1: [0.013459, 0.034781, 0.120961, 0.991956],
    RightHandIndex2: [0.013634, 0, 0.155839, 0.987688],
    RightHandIndex3: [0.007596, 0, 0.086824, 0.996195],
    RightHandMiddle1: [0.00273, 0, 0.156411, 0.987688],
    RightHandMiddle2: [0.00333, 0, 0.19078, 0.981627],
    RightHandMiddle3: [0.001824, 0, 0.104513, 0.994522],
    RightHandRing1: [-0.015254, -0.034497, 0.190083, 0.981043],
    RightHandRing2: [-0.011773, 0, 0.224643, 0.97437],
    RightHandRing3: [-0.006378, 0, 0.121702, 0.992546],
    RightHandPinky1: [-0.045589, -0.077091, 0.219621, 0.971466],
    RightHandPinky2: [-0.036021, 0, 0.2563, 0.965926],
    RightHandPinky3: [-0.019369, 0, 0.137819, 0.990268],
  },
  fist: {
    LeftHandThumb1: [0.46378, 0.246362, -0.006824, 0.85098],
    LeftHandThumb2: [0.155802, 0.157325, -0.134023, 0.965926],
    LeftHandThumb3: [0.112787, 0.099181, -0.087155, 0.984808],
    LeftHandIndex1: [0.104603, -0.052877, -0.673605, 0.729739],
    LeftHandIndex2: [0.066765, 0, -0.763129, 0.642788],
    LeftHandIndex3: [0.054849, 0, -0.626926, 0.777146],
    LeftHandMiddle1: [0.023282, -0.013229, -0.681583, 0.731251],
    LeftHandMiddle2: [0.013369, 0, -0.765928, 0.642788],
    LeftHandMiddle3: [0.010983, 0, -0.629225, 0.777146],
    LeftHandRing1: [-0.036356, 0, -0.693706, 0.71934],
    LeftHandRing2: [-0.040092, 0, -0.764995, 0.642788],
    LeftHandRing3: [-0.032936, 0, -0.628458, 0.777146],
    LeftHandPinky1: [-0.110108, 0.012824, -0.698403, 0.707068],
    LeftHandPinky2: [-0.106613, 0, -0.758589, 0.642788],
    LeftHandPinky3: [-0.087584, 0, -0.623196, 0.777146],
    RightHandThumb1: [0.46378, -0.246362, 0.006824, 0.85098],
    RightHandThumb2: [0.155802, -0.157325, 0.134023, 0.965926],
    RightHandThumb3: [0.112787, -0.099181, 0.087155, 0.984808],
    RightHandIndex1: [0.104603, 0.052877, 0.673605, 0.729739],
    RightHandIndex2: [0.066765, 0, 0.763129, 0.642788],
    RightHandIndex3: [0.054849, 0, 0.626926, 0.777146],
    RightHandMiddle1: [0.023282, 0.013229, 0.681583, 0.731251],
    RightHandMiddle2: [0.013369, 0, 0.765928, 0.642788],
    RightHandMiddle3: [0.010983, 0, 0.629225, 0.777146],
    RightHandRing1: [-0.036356, 0, 0.693706, 0.71934],
    RightHandRing2: [-0.040092, 0, 0.764995, 0.642788],
    RightHandRing3: [-0.032936, 0, 0.628458, 0.777146],
    RightHandPinky1: [-0.110108, -0.012824, 0.698403, 0.707068],
    RightHandPinky2: [-0.106613, 0, 0.758589, 0.642788],
    RightHandPinky3: [-0.087584, 0, 0.623196, 0.777146],
  },
  grip: {
    LeftHandThumb1: [0.097589, 0.357322, -0.124325, 0.920511],
    LeftHandThumb2: [0.181016, 0.182786, -0.155713, 0.953717],
    LeftHandThumb3: [0.14058, 0.123621, -0.108633, 0.976296],
    LeftHandIndex1: [0.021085, 0, -0.241001, 0.970296],
    LeftHandIndex2: [0.035449, 0, -0.405189, 0.913545],
    LeftHandIndex3: [0.026208, 0, -0.299562, 0.953717],
    LeftHandMiddle1: [0.004517, 0, -0.25878, 0.965926],
    LeftHandMiddle2: [0.007513, 0, -0.430446, 0.902585],
    LeftHandMiddle3: [0.005682, 0, -0.325519, 0.945519],
    LeftHandRing1: [-0.012661, 0, -0.24159, 0.970296],
    LeftHandRing2: [-0.021287, 0, -0.406179, 0.913545],
    LeftHandRing3: [-0.016173, 0, -0.308593, 0.951057],
    LeftHandPinky1: [-0.028936, 0, -0.205888, 0.978148],
    LeftHandPinky2: [-0.048739, 0, -0.346799, 0.936672],
    LeftHandPinky3: [-0.039527, 0, -0.281251, 0.95882],
    RightHandThumb1: [0.097589, -0.357322, 0.124325, 0.920511],
    RightHandThumb2: [0.181016, -0.182786, 0.155713, 0.953717],
    RightHandThumb3: [0.14058, -0.123621, 0.108633, 0.976296],
    RightHandIndex1: [0.021085, 0, 0.241001, 0.970296],
    RightHandIndex2: [0.035449, 0, 0.405189, 0.913545],
    RightHandIndex3: [0.026208, 0, 0.299562, 0.953717],
    RightHandMiddle1: [0.004517, 0, 0.25878, 0.965926],
    RightHandMiddle2: [0.007513, 0, 0.430446, 0.902585],
    RightHandMiddle3: [0.005682, 0, 0.325519, 0.945519],
    RightHandRing1: [-0.012661, 0, 0.24159, 0.970296],
    RightHandRing2: [-0.021287, 0, 0.406179, 0.913545],
    RightHandRing3: [-0.016173, 0, 0.308593, 0.951057],
    RightHandPinky1: [-0.028936, 0, 0.205888, 0.978148],
    RightHandPinky2: [-0.048739, 0, 0.346799, 0.936672],
    RightHandPinky3: [-0.039527, 0, 0.281251, 0.95882],
  },
  point: {
    LeftHandThumb1: [0.46378, 0.246362, -0.006824, 0.85098],
    LeftHandThumb2: [0.155802, 0.157325, -0.134023, 0.965926],
    LeftHandThumb3: [0.112787, 0.099181, -0.087155, 0.984808],
    LeftHandIndex1: [-0.0007, -0.017438, 0, 0.999848],
    LeftHandIndex2: [0, 0, 0, 1],
    LeftHandIndex3: [0, 0, 0, 1],
    LeftHandMiddle1: [0.023282, -0.013229, -0.681583, 0.731251],
    LeftHandMiddle2: [0.013369, 0, -0.765928, 0.642788],
    LeftHandMiddle3: [0.010983, 0, -0.629225, 0.777146],
    LeftHandRing1: [-0.036356, 0, -0.693706, 0.71934],
    LeftHandRing2: [-0.040092, 0, -0.764995, 0.642788],
    LeftHandRing3: [-0.032936, 0, -0.628458, 0.777146],
    LeftHandPinky1: [-0.110108, 0.012824, -0.698403, 0.707068],
    LeftHandPinky2: [-0.106613, 0, -0.758589, 0.642788],
    LeftHandPinky3: [-0.087584, 0, -0.623196, 0.777146],
    RightHandThumb1: [0.46378, -0.246362, 0.006824, 0.85098],
    RightHandThumb2: [0.155802, -0.157325, 0.134023, 0.965926],
    RightHandThumb3: [0.112787, -0.099181, 0.087155, 0.984808],
    RightHandIndex1: [-0.0007, 0.017438, 0, 0.999848],
    RightHandIndex2: [0, 0, 0, 1],
    RightHandIndex3: [0, 0, 0, 1],
    RightHandMiddle1: [0.023282, 0.013229, 0.681583, 0.731251],
    RightHandMiddle2: [0.013369, 0, 0.765928, 0.642788],
    RightHandMiddle3: [0.010983, 0, 0.629225, 0.777146],
    RightHandRing1: [-0.036356, 0, 0.693706, 0.71934],
    RightHandRing2: [-0.040092, 0, 0.764995, 0.642788],
    RightHandRing3: [-0.032936, 0, 0.628458, 0.777146],
    RightHandPinky1: [-0.110108, -0.012824, 0.698403, 0.707068],
    RightHandPinky2: [-0.106613, 0, 0.758589, 0.642788],
    RightHandPinky3: [-0.087584, 0, 0.623196, 0.777146],
  },
  thumbs_up: {
    LeftHandThumb1: [0, -0.34202, 0, 0.939693],
    LeftHandThumb2: [0, 0, 0, 1],
    LeftHandThumb3: [0, 0, 0, 1],
    LeftHandIndex1: [0.104603, -0.052877, -0.673605, 0.729739],
    LeftHandIndex2: [0.066765, 0, -0.763129, 0.642788],
    LeftHandIndex3: [0.054849, 0, -0.626926, 0.777146],
    LeftHandMiddle1: [0.023282, -0.013229, -0.681583, 0.731251],
    LeftHandMiddle2: [0.013369, 0, -0.765928, 0.642788],
    LeftHandMiddle3: [0.010983, 0, -0.629225, 0.777146],
    LeftHandRing1: [-0.036356, 0, -0.693706, 0.71934],
    LeftHandRing2: [-0.040092, 0, -0.764995, 0.642788],
    LeftHandRing3: [-0.032936, 0, -0.628458, 0.777146],
    LeftHandPinky1: [-0.110108, 0.012824, -0.698403, 0.707068],
    LeftHandPinky2: [-0.106613, 0, -0.758589, 0.642788],
    LeftHandPinky3: [-0.087584, 0, -0.623196, 0.777146],
    RightHandThumb1: [0, 0.34202, 0, 0.939693],
    RightHandThumb2: [0, 0, 0, 1],
    RightHandThumb3: [0, 0, 0, 1],
    RightHandIndex1: [0.104603, 0.052877, 0.673605, 0.729739],
    RightHandIndex2: [0.066765, 0, 0.763129, 0.642788],
    RightHandIndex3: [0.054849, 0, 0.626926, 0.777146],
    RightHandMiddle1: [0.023282, 0.013229, 0.681583, 0.731251],
    RightHandMiddle2: [0.013369, 0, 0.765928, 0.642788],
    RightHandMiddle3: [0.010983, 0, 0.629225, 0.777146],
    RightHandRing1: [-0.036356, 0, 0.693706, 0.71934],
    RightHandRing2: [-0.040092, 0, 0.764995, 0.642788],
    RightHandRing3: [-0.032936, 0, 0.628458, 0.777146],
    RightHandPinky1: [-0.110108, -0.012824, 0.698403, 0.707068],
    RightHandPinky2: [-0.106613, 0, 0.758589, 0.642788],
    RightHandPinky3: [-0.087584, 0, 0.623196, 0.777146],
  },
  peace: {
    LeftHandThumb1: [0.46378, 0.246362, -0.006824, 0.85098],
    LeftHandThumb2: [0.155802, 0.157325, -0.134023, 0.965926],
    LeftHandThumb3: [0.112787, 0.099181, -0.087155, 0.984808],
    LeftHandIndex1: [-0.004194, -0.104444, 0, 0.994522],
    LeftHandIndex2: [0, 0, 0, 1],
    LeftHandIndex3: [0, 0, 0, 1],
    LeftHandMiddle1: [0.003136, 0.078396, 0, 0.996917],
    LeftHandMiddle2: [0, 0, 0, 1],
    LeftHandMiddle3: [0, 0, 0, 1],
    LeftHandRing1: [-0.036356, 0, -0.693706, 0.71934],
    LeftHandRing2: [-0.040092, 0, -0.764995, 0.642788],
    LeftHandRing3: [-0.032936, 0, -0.628458, 0.777146],
    LeftHandPinky1: [-0.110108, 0.012824, -0.698403, 0.707068],
    LeftHandPinky2: [-0.106613, 0, -0.758589, 0.642788],
    LeftHandPinky3: [-0.087584, 0, -0.623196, 0.777146],
    RightHandThumb1: [0.46378, -0.246362, 0.006824, 0.85098],
    RightHandThumb2: [0.155802, -0.157325, 0.134023, 0.965926],
    RightHandThumb3: [0.112787, -0.099181, 0.087155, 0.984808],
    RightHandIndex1: [-0.004194, 0.104444, 0, 0.994522],
    RightHandIndex2: [0, 0, 0, 1],
    RightHandIndex3: [0, 0, 0, 1],
    RightHandMiddle1: [0.003136, -0.078396, 0, 0.996917],
    RightHandMiddle2: [0, 0, 0, 1],
    RightHandMiddle3: [0, 0, 0, 1],
    RightHandRing1: [-0.036356, 0, 0.693706, 0.71934],
    RightHandRing2: [-0.040092, 0, 0.764995, 0.642788],
    RightHandRing3: [-0.032936, 0, 0.628458, 0.777146],
    RightHandPinky1: [-0.110108, -0.012824, 0.698403, 0.707068],
    RightHandPinky2: [-0.106613, 0, 0.758589, 0.642788],
    RightHandPinky3: [-0.087584, 0, 0.623196, 0.777146],
  },
  clap: {
    LeftHandThumb1: [0.031253, 0.150805, -0.030043, 0.987613],
    LeftHandThumb2: [0.031505, 0.031813, -0.027101, 0.99863],
    LeftHandThumb3: [0, 0, 0, 1],
    LeftHandIndex1: [0.005049, 0.034884, -0.069661, 0.996948],
    LeftHandIndex2: [0.007596, 0, -0.086824, 0.996195],
    LeftHandIndex3: [0.004561, 0, -0.052137, 0.99863],
    LeftHandMiddle1: [0.001033, 0.00872, -0.078456, 0.996879],
    LeftHandMiddle2: [0.001673, 0, -0.095831, 0.995396],
    LeftHandMiddle3: [0.000913, 0, -0.052328, 0.99863],
    LeftHandRing1: [-0.003739, -0.017433, -0.087103, 0.99604],
    LeftHandRing2: [-0.005471, 0, -0.104385, 0.994522],
    LeftHandRing3: [-0.003195, 0, -0.060965, 0.998135],
    LeftHandPinky1: [-0.010942, -0.04355, -0.095404, 0.994425],
    LeftHandPinky2: [-0.015755, 0, -0.112102, 0.993572],
    LeftHandPinky3: [-0.009708, 0, -0.069078, 0.997564],
    RightHandThumb1: [0.031253, -0.150805, 0.030043, 0.987613],
    RightHandThumb2: [0.031505, -0.031813, 0.027101, 0.99863],
    RightHandThumb3: [0, 0, 0, 1],
    RightHandIndex1: [0.005049, -0.034884, 0.069661, 0.996948],
    RightHandIndex2: [0.007596, 0, 0.086824, 0.996195],
    RightHandIndex3: [0.004561, 0, 0.052137, 0.99863],
    RightHandMiddle1: [0.001033, -0.00872, 0.078456, 0.996879],
    RightHandMiddle2: [0.001673, 0, 0.095831, 0.995396],
    RightHandMiddle3: [0.000913, 0, 0.052328, 0.99863],
    RightHandRing1: [-0.003739, 0.017433, 0.087103, 0.99604],
    RightHandRing2: [-0.005471, 0, 0.104385, 0.994522],
    RightHandRing3: [-0.003195, 0, 0.060965, 0.998135],
    RightHandPinky1: [-0.010942, 0.04355, 0.095404, 0.994425],
    RightHandPinky2: [-0.015755, 0, 0.112102, 0.993572],
    RightHandPinky3: [-0.009708, 0, 0.069078, 0.997564],
  },
};

const SIDE_PREFIX = { L: 'LeftHand', R: 'RightHand' };
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
const STATE_KEY = 'handPose';

/** Gesture names. */
export function listGestures() {
  return Object.keys(GESTURES);
}

function findBone(model, id) {
  // three.js / GLTFLoader name Mixamo bones "mixamorigLeftHandIndex1" (the ":" is sanitised away).
  return model.getObjectByName('mixamorig' + id) || model.getObjectByName('mixamorig:' + id) || model.getObjectByName(id);
}

function stateOf(model) {
  let s = model.userData[STATE_KEY];
  if (!s) {
    s = { sides: {}, bones: {} };
    model.userData[STATE_KEY] = s;
  }
  return s;
}

/** The finger bones of one side, cached on the model: [{ id, bone }]. */
function bonesOf(model, side) {
  const s = stateOf(model);
  if (!s.bones[side]) {
    const list = [];
    for (const f of FINGERS) {
      for (let j = 1; j <= 3; j++) {
        const id = SIDE_PREFIX[side] + f + j;
        const bone = findBone(model, id);
        if (bone) list.push({ id, bone });
      }
    }
    s.bones[side] = list;
  }
  return s.bones[side];
}

function apply(model, side, gesture, weight) {
  const data = GESTURES[gesture];
  if (!data) return 0;
  let n = 0;
  for (const { id, bone } of bonesOf(model, side)) {
    const q = data[id];
    if (!q) continue;
    if (weight >= 1) bone.quaternion.set(q[0], q[1], q[2], q[3]);
    else {
      // Blend from the rest (flat) hand, so re-applying every frame is stable. Uses the bone's own
      // quaternion class (no three import needed).
      const t = bone.quaternion.clone().set(q[0], q[1], q[2], q[3]);
      bone.quaternion.set(0, 0, 0, 1).slerp(t, Math.max(0, weight));
    }
    n++;
  }
  return n;
}

/**
 * Set (and immediately apply) the gesture of one hand. `side` = 'L' | 'R'. `options.weight` (0..1, default 1)
 * blends from the rest (flat) hand. Returns the number of finger bones found (0 = no finger rig / bad name).
 * Pass `gesture = null` to clear the hand (fingers go back to whatever the clips do).
 */
export function setHandPose(model, side, gesture, options = {}) {
  if (side !== 'L' && side !== 'R') throw new Error(`setHandPose: side must be "L" or "R", got ${side}`);
  const s = stateOf(model);
  if (gesture == null) {
    delete s.sides[side];
    return 0;
  }
  if (!GESTURES[gesture]) throw new Error(`setHandPose: unknown gesture "${gesture}" (${listGestures().join(', ')})`);
  const weight = options.weight == null ? 1 : options.weight;
  s.sides[side] = { gesture, weight };
  return apply(model, side, gesture, weight);
}

/**
 * Apply the gestures picked in the builder: the export stores them in the root node's glTF extras as
 * `userData.handGestures = { L, R }` (the GLB is in rest pose, i.e. flat fingers). Searches `model` and its
 * descendants. Returns how many hands were set (0 when the file has no stored gestures).
 */
export function applyConfiguredHandPose(model, options = {}) {
  let stored = null;
  model.traverse((o) => {
    if (!stored && o.userData && o.userData.handGestures) stored = o.userData.handGestures;
  });
  if (!stored) return 0;
  let n = 0;
  for (const side of ['L', 'R']) {
    const g = stored[side];
    if (typeof g === 'string' && GESTURES[g]) {
      setHandPose(model, side, g, options);
      n++;
    }
  }
  return n;
}

/** Current gesture of a hand, or null. */
export function getHandPose(model, side) {
  const s = model.userData[STATE_KEY];
  return (s && s.sides[side] && s.sides[side].gesture) || null;
}

/** Re-apply the stored gestures. Call every frame AFTER mixer.update() so they layer over the clip. */
export function update(model) {
  const s = model.userData[STATE_KEY];
  if (!s) return;
  for (const side of ['L', 'R']) {
    const h = s.sides[side];
    if (h) apply(model, side, h.gesture, h.weight);
  }
}
