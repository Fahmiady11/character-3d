"""Layer penetration test for the v2 character.

  blender -b --factory-startup -P tools/blender/v2/check_penetration.py -- [--blend /tmp/cb-v2/character.blend]
        [--out /tmp/cb-v2/penetration] [--clips walk,run,...] [--tol 0.0005]

Poses the armature with every frame in poses.json (sampled from src/anim presets by dump-poses.mjs), evaluates
the skinned meshes at export LOD and counts, per pose:
  * inner-layer vertices that end up OUTSIDE an outer layer they were under at rest
    (body<pants, body<shirt, pants<shirt, body<shoes) — nearest point on the outer *shell* (no solidify), sign by
    its outward face normal; nearest points on open-boundary faces are ignored (openings, not penetration);
  * outer-layer vertices INSIDE the body / head (shirt, collar, pants, cuffs, shoes, hat, glasses);
  * under-hat hair vertices above the hat band outside the hat crown; glasses vertices inside hair/ears.
Everything rides on the same skeleton; hair/hat/glasses are Head-rigid.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402

import rig as RG  # noqa: E402
from layercheck import VIEW_DIRS, Layer, evaluate, visible_mask  # noqa: E402,F401

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(n, d=None):
    return argv[argv.index(n) + 1] if n in argv else d


BLEND = arg("--blend", "/tmp/cb-v2/character.blend")
OUT = arg("--out", "/tmp/cb-v2/penetration")
TOL = float(arg("--tol", "0.0005"))
if "--blend" not in argv or True:
    bpy.ops.wm.open_mainfile(filepath=BLEND)
arm = bpy.data.objects["Armature"]
O = bpy.data.objects
poses = RG.load_poses()
clips = arg("--clips", ",".join(poses.keys())).split(",")


def objs(prefixes):
    """Rendered meshes by name prefix (the hidden check-only `body_full` copy is never included)."""
    return [o for o in O if o.type == "MESH" and o.name.startswith(tuple(prefixes)) and not o.get("check_only")]


INNER_OUTER = [
    ("body<shirt", ["body"], ["shirt"]),
    ("body<pants", ["body"], ["pants"]),
    ("pants<shirt", ["pants"], ["shirt"]),
    ("body<shoes", ["body"], ["shoe_", "sole_"]),
]
# outer-layer verts *under visible skin*: tested against the kept (visible) body faces only; nearest points on
# the holes' boundary faces are ignored (hidden interiors such as the shoe around a deleted foot don't count)
INSIDE_BODY = [
    ("shirt/rib/cuffs in body", ["shirt", "collar", "cuff_", "placket", "button", "neck_rib"]),
    ("pants/cuffs in body", ["pants", "pcuff"]),
    ("shoes in body", ["shoe_", "sole_", "lace_"]),
    ("glasses in head/ears", ["glasses"]),
]


def verts_of(ob_list, solid=False):
    return evaluate(ob_list, solid)[0]


def rest_candidates():
    """At rest: which inner verts sit under each outer layer (signed distance in (-3cm, 0))."""
    RG.apply_pose(arm, None)
    cand = {}
    for name, inn, out in INNER_OUTER:
        lay = Layer(objs(out), solid=not name.startswith(("body<shirt", "body<pants", "pants<shirt")))
        pts = verts_of(objs(inn))
        sd, bnd = lay.signed(pts, 0.03)
        cand[name] = np.nonzero((sd < 0) & ~bnd)[0]
    return cand


RENDER_PREFIX = ["body", "shirt", "pants", "cuff_", "pcuff", "neck_rib", "collar", "placket", "button", "shoe_",
                 "sole_", "lace_", "hair_cap", "lock_", "glasses"]


def run_frame(cand):
    res = {}
    scene = Layer(objs(RENDER_PREFIX), solid=True).bvh
    for name, inn, out in INNER_OUTER:
        shell = name.startswith(("body<shirt", "body<pants", "pants<shirt"))
        lay = Layer(objs(out), solid=not shell)
        pts = verts_of(objs(inn))
        idx = cand[name]
        sub = [pts[i] for i in idx]
        sd, bnd = lay.signed(sub, 0.03)
        hit = (sd > TOL) & ~bnd
        res[name] = int(np.sum(hit))
        res[name + " VISIBLE"] = int(np.sum(visible_mask([p for p, h in zip(sub, hit) if h], scene)))
    vis = Layer([O["body"]], solid=True)
    for name, prefixes in INSIDE_BODY:
        pts = verts_of(objs(prefixes), solid=True)
        sd, bnd = vis.signed(pts, 0.02)
        hit = (sd < -TOL) & ~bnd
        res[name] = int(np.sum(hit))
        res[name + " VISIBLE"] = int(np.sum(visible_mask([p for p, h in zip(pts, hit) if h], scene)))
    # with a hat the builder shows the under-hat hair variant (hair.build_hat_hair) instead of the full hair
    hair = objs(["hathair_"])
    crown = Layer(objs(["hat_crown"]), solid=True)
    import accessories as A  # band height
    hp = verts_of(hair, solid=True)
    hp3 = np.array([[p.x, p.z, -p.y] for p in hp])
    # hat & hair are Head-rigid: transform into head rest space is unnecessary for a count of "outside crown"
    bp = verts_of([O["body"]], solid=True)
    sd_b, _ = crown.signed(bp, 0.2)
    sd, _ = crown.signed(hp, 0.2)
    head_m = arm.pose.bones[RG.NAME["Head"]].matrix @ arm.data.bones[RG.NAME["Head"]].matrix_local.inverted()
    inv = head_m.inverted()
    rest = np.array([list((inv @ p)) for p in hp])
    rest3 = np.stack([rest[:, 0], rest[:, 2], -rest[:, 1]], 1)
    above = rest3[:, 1] > A.band_y(rest3) + 0.002
    res["hair through hat"] = int(np.sum(above & (np.nan_to_num(sd, nan=1.0) > TOL)))
    rb = np.array([list((inv @ p)) for p in bp])
    rb3 = np.stack([rb[:, 0], rb[:, 2], -rb[:, 1]], 1)
    head_above = (rb3[:, 1] > A.band_y(rb3) + 0.002) & (rb3[:, 1] > 0.70)
    res["head through hat"] = int(np.sum(head_above & (np.nan_to_num(sd_b, nan=1.0) > TOL)))
    hl = Layer(objs(["hair_cap", "lock_"]), solid=True)   # glasses vs the full (no-hat) hair
    gp = verts_of(objs(["glasses"]), solid=True)
    sd, bnd = hl.signed(gp, 0.005)     # open thin cap: sign is only meaningful close to the surface
    hit = (sd < -TOL) & ~bnd          # open cap edge faces give no inside/outside answer
    res["glasses in hair"] = int(np.sum(hit))
    res["glasses in hair VISIBLE"] = int(np.sum(visible_mask([p for p, h in zip(gp, hit) if h], scene)))
    return res


# ------------------------------------------------------------ finger checks ----
import hands as HN  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402


def _three(v):
    return np.array([v.x, v.z, -v.y])


def finger_checks(gesture_quats, tol=0.001):
    """Posed analytic volumes: finger capsules (bone head->tail, spec radii) and the palm ellipsoid in Hand space.
    Counts body vertices owned (dominant weight) by one finger that sit inside another finger's capsule or inside
    the palm, excluding vertices already inside at rest (webbing / finger roots). Grip: hand verts in the cylinder."""
    body = O["body"]
    W = RG.weight_matrix(body)
    dom = W.argmax(1)
    bones = RG.BONES

    def owner(i):
        b = bones[dom[i]]
        for f in HN.FINGERS:
            if f"Hand{f}" in b:
                return b.split("Hand")[0], f
        return (b[:-4], "palm") if b in ("LeftHand", "RightHand") else (None, None)
    own = [owner(i) for i in range(len(dom))]

    def volumes():
        vol = {}
        for side in ("Left", "Right"):
            for f in HN.FINGERS:
                _, r0, r1 = HN.chain(side, f)
                rs = np.linspace(r0, r1, 4)
                segs = []
                for k in range(3):
                    pb = arm.pose.bones[f"mixamorig{side}Hand{f}{k + 1}"]
                    segs.append((_three(arm.matrix_world @ pb.head), _three(arm.matrix_world @ pb.tail), rs[k], rs[k + 1]))
                vol[(side, f)] = segs
            hb = arm.pose.bones[f"mixamorig{side}Hand"]
            D = arm.matrix_world @ hb.matrix @ arm.data.bones[hb.name].matrix_local.inverted()
            vol[(side, "palm")] = D.inverted()
        return vol

    def inside_capsules(p, segs):
        for a, b, ra, rb in segs:
            ba = b - a
            h = np.clip((p - a) @ ba / (ba @ ba), 0, 1)
            if np.linalg.norm(p - a - ba * h) < (ra + (rb - ra) * h) - tol:
                return True
        return False

    def inside_palm(p, Dinv, side):
        q = Dinv @ Vector((p[0], -p[2], p[1]))
        q3 = np.array([q.x, q.z, -q.y])
        s = 1 if side == "Left" else -1
        c = np.array([s * HN.PALM_C[0], HN.PALM_C[1], HN.PALM_C[2]])
        r = np.array(HN.PALM_R) - tol
        return np.sum(((q3 - c) / r) ** 2) < 1.0

    def scan():
        vol = volumes()
        P = np.array([_three(v) for v in evaluate([body], True)[0]])
        ff, fp = set(), set()
        for i, (side, f) in enumerate(own):
            if side is None or f == "palm":
                continue
            for g in HN.FINGERS:
                if g != f and inside_capsules(P[i], vol[(side, g)]):
                    ff.add(i)
            if inside_palm(P[i], vol[(side, "palm")], side):
                fp.add(i)
        return ff, fp, P
    RG.apply_pose(arm, None)
    ff0, fp0, _ = scan()
    out = {}
    for g, quats in gesture_quats.items():
        RG.apply_pose(arm, {b: {"q": q} for b, q in quats.items()})
        ff, fp, P = scan()
        r = {"finger/finger": len(ff - ff0), "finger/palm": len(fp - fp0)}
        if g == "grip":
            for side in ("Left",):
                c = np.array([0.343, HN.HAND_Y - 0.0135 - HN.GRIP_RADIUS + 0.001, 0])
                hand = np.array([o[0] == side for o in own])
                d = np.hypot(P[hand, 0] - c[0], P[hand, 1] - c[1])
                r["hand in grip cylinder"] = int(np.sum((d < HN.GRIP_RADIUS - tol) & (np.abs(P[hand, 2]) < 0.045)))
        out[g] = r
        print("[pen] gesture", g, r, flush=True)
    RG.apply_pose(arm, None)
    return out


cand = rest_candidates()
report = {"tol_m": TOL, "candidates": {k: int(len(v)) for k, v in cand.items()}, "rest": None, "poses": {}}
RG.apply_pose(arm, None)
report["rest"] = run_frame(cand)
print("[pen] rest", report["rest"], flush=True)
for clip in clips:
    for fr in poses[clip]:
        RG.apply_pose(arm, fr["bones"])
        r = run_frame(cand)
        report["poses"][f"{clip}@{fr['t']}"] = r
        print(f"[pen] {clip}@{fr['t']}", r, flush=True)
RG.apply_pose(arm, None)

gest = json.load(open(os.path.join(RG.C.HERE, "gestures.json")))["gestures"]
report["gestures"] = finger_checks(gest)

keys = list(report["rest"].keys())
lines = ["| pose | " + " | ".join(keys) + " |", "|" + "---|" * (len(keys) + 1)]
lines.append("| rest | " + " | ".join(str(report["rest"][k]) for k in keys) + " |")
for clip in clips:
    fr = {k: v for k, v in report["poses"].items() if k.startswith(clip + "@")}
    mx = {k: max(v[k] for v in fr.values()) for k in keys}
    lines.append(f"| {clip} (max of {len(fr)}) | " + " | ".join(str(mx[k]) for k in keys) + " |")
gk = sorted({k for v in report["gestures"].values() for k in v})
lines += ["", "| gesture | " + " | ".join(gk) + " |", "|" + "---|" * (len(gk) + 1)]
for g, v in report["gestures"].items():
    lines.append(f"| {g} | " + " | ".join(str(v.get(k, "-")) for k in gk) + " |")
md = "\n".join(lines)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT + ".json", "w") as f:
    json.dump(report, f, indent=1)
with open(OUT + ".md", "w") as f:
    f.write(f"# Penetration counts (vertices, tol {TOL * 1000:.1f} mm)\n\ncandidates under each outer layer at rest: "
            f"{report['candidates']}\n\n{md}\n")
print(md)
