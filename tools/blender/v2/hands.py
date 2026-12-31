"""v2 chubby 5-finger hands: one spec drives the body SDF, the skin-cage skeleton, the Mixamo finger bones,
the gesture quaternions (gestures.json) and the finger penetration checks.

Rest pose = T-pose, palm down (-Y), fingers along +X (left) / -X (right), thumb toward the front (+Z).
Finger bones (per side, Mixamo-sanitised): {Side}HandThumb1..3, Index1..3, Middle1..3, Ring1..3, Pinky1..3,
parented chain-wise to {Side}Hand. Bone heads sit on the joints (CMC/MCP, PIP/IP, DIP); the third bone's tail
is the finger tip.
"""
import json
import math
import os

import numpy as np

import common as C

HAND_Y = 0.5560
REV10 = True   # body rev10 (Q65): no extra thumb-base loop
FINGERS = ["Thumb", "Index", "Middle", "Ring", "Pinky"]
# left-hand joint chains (4 points: joint1, joint2, joint3, tip) + radius at base / tip
_L = {
    # thumb roots from the palm ~1/3 up (fat thenar pad, sdf_groups), short and round (body-parts-sheet)
    # (root on the palm side so it never breaks the back of the hand)
    "Thumb": ([(0.3045, 0.5455, 0.0165), (0.3135, 0.5455, 0.0285), (0.3215, 0.5455, 0.0378), (0.3285, 0.5458, 0.0472)],
              0.0110, 0.0100),
}
_MCP_X = 0.332
# round sausage fingers with a small gap between them (spacing > diameter): webbing only at the base
for name, z, lens, r, ang in (("Index", 0.0225, (0.0155, 0.0110, 0.0090), 0.0070, 5),
                              ("Middle", 0.0075, (0.0165, 0.0120, 0.0095), 0.0072, 1),
                              ("Ring", -0.0075, (0.0155, 0.0110, 0.0090), 0.0068, -3),
                              ("Pinky", -0.0220, (0.0125, 0.0095, 0.0080), 0.0061, -8)):
    d = np.array([math.cos(math.radians(ang)), -0.04, math.sin(math.radians(ang))])
    d /= np.linalg.norm(d)
    p = np.array([_MCP_X, HAND_Y + 0.0005, z])
    pts = [p]
    for ln in lens:
        p = p + d * ln
        pts.append(p)
    rr = r * 1.05
    _L[name] = ([tuple(q) for q in pts], rr, rr * 0.96)   # round, barely tapered chubby tips
# Q59: the whole hand (palm + fingers) is scaled up about the wrist joint (Hand bone head, rig.json) to match the
# chunky hands of body-parts-sheet; the forearm tapers into a clear wrist (body.side_parts).
HAND_SCALE = 1.32
WRIST = np.array([0.288, HAND_Y, 0.0])


def _hs(p):
    return tuple(float(c) for c in WRIST + (np.asarray(p, float) - WRIST) * HAND_SCALE)


for _f, (_pts, _r0, _r1) in list(_L.items()):
    _L[_f] = ([_hs(q) for q in _pts], _r0 * HAND_SCALE, _r1 * HAND_SCALE)
PALM_C = _hs((0.3100, HAND_Y, 0.0005))
PALM_R = tuple(r * HAND_SCALE for r in (0.0265, 0.0160, 0.0310))   # thicker, wider palm (chunky clay hand)
KNUCKLE_C = _hs((0.326, HAND_Y + 0.0005, 0.0005))
KNUCKLE_R = tuple(r * HAND_SCALE for r in (0.0105, 0.0125, 0.0290))
THENAR_C = _hs((0.3025, HAND_Y - 0.0050, 0.0120))   # fat thumb pad on the palm side
THENAR_R = tuple(r * HAND_SCALE for r in (0.0150, 0.0095, 0.0115))


def chain(side, finger):
    """Joint points (4, three space) for side 'Left'/'Right'."""
    pts, r0, r1 = _L[finger]
    s = 1 if side == "Left" else -1
    return np.array([(s * x, y, z) for x, y, z in pts]), r0, r1


def bone_names(side):
    return [f"{side}Hand{f}{i}" for f in FINGERS for i in (1, 2, 3)]


def bone_rest(side):
    """{bone: (head, tail)} rest positions (three)."""
    out = {}
    for f in FINGERS:
        P, _, _ = chain(side, f)
        for i in range(3):
            out[f"{side}Hand{f}{i + 1}"] = (P[i], P[i + 1])
    return out


def all_bones():
    out = {}
    for side in ("Left", "Right"):
        out.update(bone_rest(side))
    return out


def parent_of(bone):
    side = "Left" if bone.startswith("Left") else "Right"
    i = int(bone[-1])
    return f"{side}Hand" if i == 1 else bone[:-1] + str(i - 1)


# ------------------------------------------------------------------- SDF ----

def sdf_groups(s):
    side = "Left" if s > 0 else "Right"
    pc = (s * PALM_C[0], PALM_C[1], PALM_C[2])
    g = {f"hand": [(C.sd_ellipsoid(pc, PALM_R), 0.014),
                   # knuckle pad: fuller, slightly squarer palm front
                   (C.sd_ellipsoid((s * KNUCKLE_C[0], KNUCKLE_C[1], KNUCKLE_C[2]), KNUCKLE_R), 0.008),
                   (C.sd_ellipsoid((s * THENAR_C[0], THENAR_C[1], THENAR_C[2]), THENAR_R), 0.010)]}
    for f in FINGERS:
        P, r0, r1 = chain(side, f)
        rs = np.linspace(r0, r1, 4)
        prims = []
        for i in range(3):
            prims.append((C.sd_cone(P[i], P[i + 1], rs[i], rs[i + 1]), 0.0 if i == 0 else 0.002))
        g[f.lower()] = prims
    return g


JOIN = {"hand": 0.025, "thumb": 0.008,       # hand: soft wrist -> palm blend (no pinch at the back of the wrist)
        "index": 0.0025, "middle": 0.0025, "ring": 0.0025, "pinky": 0.0025}


def tip_points():
    """Finger tip centres (three, both sides) + radius: body.reduce_hands keeps full resolution around them."""
    out = []
    for side in ("Left", "Right"):
        for f in FINGERS:
            P, r0, r1 = chain(side, f)
            out.append((P[3], r1))   # thumb: whole domed end stays fine
    return out




def skin_nodes(add, s, wrist):
    """Add hand nodes to the skin skeleton under `wrist` node index."""
    side = "Left" if s > 0 else "Right"
    pc = _hs((0.309, HAND_Y, 0.0))
    palm = add((s * pc[0], pc[1], pc[2]), 0.021 * HAND_SCALE, wrist)
    for f in FINGERS[1:]:
        P, r0, r1 = chain(side, f)
        prev = add(tuple(P[0]), r0 * 0.95, palm)
        for i in range(1, 4):
            prev = add(tuple(P[i] - (P[i] - P[i - 1]) * (0.45 if i == 3 else 0)), r0 * (0.92 if i == 3 else 0.9), prev)
    P, r0, r1 = chain(side, "Thumb")
    th = (s * THENAR_C[0], THENAR_C[1] + 0.005, THENAR_C[2] - 0.002)
    t = add(th, r0 * 0.95, palm)   # thumb branches off the PALM node: a wrist branch left a flap that tore open (P0)          # thenar pad node: the thumb grows out of the palm, no web from the wrist
    t = add(tuple(P[0]), r0, t)
    if not REV10:      # rev10: no extra base loop (it pinched a ring at the thumb root)
        t = add(tuple(0.5 * (P[0] + P[1])), r0 * 0.95, t)     # extra loop at the thumb base
    for i in range(1, 4):
        # end node near the real tip with the tip radius: the cage cap already matches the round SDF tip, so the
        # projection does not stretch 4 cap vertices into one flat face (box stump)
        t = add(tuple(P[i] - (P[i] - P[i - 1]) * (0.12 if i == 3 else 0)), (r1 * 0.92 if i == 3 else r0 * 0.85), t)


# -------------------------------------------------------------- gestures ----
# per finger: (spread deg toward thumb side at joint 1, curl deg for joints 1..3); thumb: (spread, curl1..3, opp)
_FIST = {"Index": (8, 86, 100, 78), "Middle": (2, 86, 100, 78), "Ring": (0, 88, 100, 78), "Pinky": (-2, 90, 100, 78)}
_FIST_THUMB = (-15, 20, 30, 20, 45)      # wraps across the front of the curled index/middle
GESTURE_SPEC = {
    # open palm / wave: fingers splayed so the gaps read, thumb out at ~45 deg
    "open": {"Thumb": (14, 0, 5, 0, 0), "Index": (14, 0, 0, 0), "Middle": (3, 0, 0, 0), "Ring": (-10, 0, 0, 0),
             "Pinky": (-22, 0, 0, 0)},
    # relaxed: thumb lies along the side of the index
    "relaxed": {"Thumb": (-22, 12, 14, 8, 25), "Index": (4, 14, 18, 10), "Middle": (0, 18, 22, 12),
                "Ring": (-4, 22, 26, 14), "Pinky": (-9, 26, 30, 16)},
    "fist": {"Thumb": _FIST_THUMB, **_FIST},
    # grip: phalanges are chords of a circle of radius GRIP_RADIUS + finger radius through the finger root
    # (curl_i = half the chord angles either side) -> the fingers close around a GRIP_RADIUS handle
    "grip": {"Thumb": (-30, 22, 35, 25, 0), "Index": (0, 28, 48, 35), "Middle": (0, 30, 51, 38),
             "Ring": (0, 28, 48, 36), "Pinky": (0, 24, 41, 33)},
    "point": {"Thumb": _FIST_THUMB, "Index": (2, 0, 0, 0), **{k: v for k, v in _FIST.items() if k != "Index"}},
    # thumb straight along the hand's radial (finger-row) axis: UP when the palm faces sideways/forward
    "thumbs_up": {"Thumb": (40, 0, 0, 0, 0), **_FIST},
    "peace": {"Thumb": _FIST_THUMB, "Index": (12, 0, 0, 0), "Middle": (-9, 0, 0, 0),
              "Ring": _FIST["Ring"], "Pinky": _FIST["Pinky"]},
    # clapping / cupped: flat fingers held together, only a slight cup
    "clap": {"Thumb": (-14, 6, 6, 0, 0), "Index": (-4, 8, 10, 6), "Middle": (-1, 9, 11, 6),
             "Ring": (2, 10, 12, 7), "Pinky": (5, 11, 13, 8)},
}
GRIP_RADIUS = 0.0125     # 2.5 cm handle; the grip curls are solved for it (see GESTURE_SPEC grip)


def _axis_angle_q(axis, deg):
    axis = np.asarray(axis, float)
    axis /= np.linalg.norm(axis)
    h = math.radians(deg) / 2
    return np.array([*(axis * math.sin(h)), math.cos(h)])   # x y z w


def _qmul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return np.array([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
                     aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz])


def gesture_quats(name):
    """{bone: [x,y,z,w]} (three local; rest rotation identity) for both sides."""
    spec = GESTURE_SPEC[name]
    out = {}
    palm_n = np.array([0, -1.0, 0])
    for side in ("Left", "Right"):
        for f in FINGERS:
            P, _, _ = chain(side, f)
            v = spec[f]
            spread, curls = v[0], v[1:4]
            sx = 1.0 if side == "Left" else -1.0
            pad = palm_n if f != "Thumb" else np.array([-sx * 0.15, -0.55, -0.82])   # thumb flexes across the palm
            for i in range(3):
                d = P[i + 1] - P[i]
                d /= np.linalg.norm(d)
                q = _axis_angle_q(np.cross(d, pad), curls[i])
                if i == 0:
                    q = _qmul(_axis_angle_q(np.cross(d, [0, 0, 1.0]), spread), q)
                    if f == "Thumb":
                        # opposition: swing the thumb across the palm about the forearm axis
                        fa = np.array([1.0 if side == "Left" else -1.0, 0, 0])
                        q = _qmul(_axis_angle_q(fa, v[4] * (1 if side == "Left" else -1)), q)
                out[f"{side}Hand{f}{i + 1}"] = [round(float(c), 6) for c in q]
    return out


def write_gestures(path=None):
    path = path or os.path.join(C.HERE, "gestures.json")
    data = {"space": "three local quaternions [x,y,z,w], rest rotation identity; bone -> quat per side",
            "grip_cylinder_radius_m": GRIP_RADIUS,
            "gestures": {g: gesture_quats(g) for g in GESTURE_SPEC}}
    with open(path, "w") as f:
        json.dump(data, f, indent=1)
    return data


def write_rig(path=None):
    """Finger bone rest positions (to merge into rig.json in stage 2)."""
    path = path or os.path.join(C.HERE, "rig_fingers.json")
    bones = {}
    for b, (h, t) in all_bones().items():
        bones[b] = {"name": "mixamorig" + b, "parent": parent_of(b), "position": [round(float(c), 6) for c in h],
                    "tail": [round(float(c), 6) for c in t]}
    with open(path, "w") as f:
        json.dump({"space": C.RIG["space"], "bones": bones,
                   "radii": {f: [_L[f][1], _L[f][2]] for f in FINGERS},
                   "palm": {"center_left": PALM_C, "radii": PALM_R}}, f, indent=1)
    return bones
