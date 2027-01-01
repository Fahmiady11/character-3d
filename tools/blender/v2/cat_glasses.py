"""Catalog category GLASSES (slot `glasses`). Owns public/parts/v2/glasses/. Budget 1.5k tris (export LOD =
subdivision level 0: size the cage segments).

  blender -b --factory-startup -P tools/blender/v2/cat_glasses.py -- [--out public/parts/v2] [--only v2-round]

Round glasses (accessories-sheet 'Round Glasses'): BOLD round rims (flattened acetate section), keyhole-arched
bridge, end pieces, nose pads on short arms, temples running back over the ears and hooking down behind them.
Fine relief (Q53b): a subtle moulded-acetate ripple on the rims (normal map).
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

import body as B  # noqa: E402
import common as C  # noqa: E402
import hair as H  # noqa: E402
import normalmaps as NMP  # noqa: E402
import pipeline as PL  # noqa: E402
import rig as RG  # noqa: E402

R_RIM = 0.0410          # rim centre-line radius (symmetric circles)
RIM_AX, RIM_RAD = 0.0072, 0.0088   # Q73: chunky ROUND clay section (concentric quads, smooth bevel)
LENS_OUT = 0.024        # rim plane in front of the eye surface
CLEAR = 0.0060          # skin -> temple axis


def eye_points(base):
    return {s: B.head_surface(base.f_head, (s * 0.066, 0.762 - base.center[1], 0.155)) for s in (1, -1)}


def build_round(base, segs=28, tsegs=6, tube_segs=8, suffix=""):
    f_head, center, mats = base.f_head, base.center, base.mats
    m = mats["glasses"]
    objs, rims = [], {}
    for s, (p, n) in eye_points(base).items():
        n = np.array([n[0] * 0.5, n[1] * 0.3, n[2]])
        n /= np.linalg.norm(n)
        c = p + n * LENS_OUT + np.array([0, 0.002, 0])
        rims[s] = (c, n)
        objs.append(C.torus(f"glasses_rim_{'L' if s > 0 else 'R'}{suffix}", c, n, R_RIM, RIM_AX, RIM_RAD, m, segs=segs, tsegs=tsegs))
    (ca, na), (cb, nb) = rims[1], rims[-1]
    # keyhole bridge: arches up between the rims
    pa = ca + np.array([-R_RIM - RIM_RAD * 0.3, 0.006, 0])
    pb = cb + np.array([R_RIM + RIM_RAD * 0.3, 0.006, 0])
    mid = 0.5 * (pa + pb) + np.array([0, 0.006, 0.006])      # Q73: gentle curved bridge just above the nose
    t = np.linspace(0, 1, 9)[:, None]
    bz = (1 - t) ** 2 * pa + 2 * t * (1 - t) * (2 * mid - (pa + pb) / 2) + t * t * pb
    objs.append(C.tube("glasses_bridge" + suffix, list(bz), [(0.0062, 0.0066)] * len(bz), m, segs=tube_segs))
    # nose pads on short arms from the inner-lower rim
    for s in (1, -1):
        c, n = rims[s]
        root = c + np.array([-s * R_RIM * 0.80, -R_RIM * 0.55, -0.002])
        pad = root + np.array([-s * 0.001, -0.003, -0.009])
        objs.append(C.tube(f"glasses_padarm_{'L' if s > 0 else 'R'}{suffix}", [root, 0.5 * (root + pad) + [0, 0, -0.001], pad],
                           [0.0012] * 3, m, segs=4))
        pf = C.sd_ellipsoid(pad, (0.0035, 0.0055, 0.0022))
        objs.append(C.blob(f"glasses_pad_{'L' if s > 0 else 'R'}{suffix}", pf, pad, (0.0035, 0.0055, 0.0022),
                           C.material("detail.007", "#e9e4da", 0.3), res=1, relax=0))
    # end pieces + temples (built for +X, mirrored)
    c_l, _ = rims[1]
    hinge = c_l + np.array([R_RIM + 0.0080, 0.010, -0.005])   # upper outer rim: arm runs level back
    objs_end = []
    for s_ in (1, -1):             # Q73 review: small rounded BLOCK flush with the rim (short thick cylinder), no ball
        hp = np.array([s_ * hinge[0], hinge[1], hinge[2]])
        a0 = hp + np.array([-s_ * 0.0045, 0.0, 0.0015])
        a1 = hp + np.array([s_ * 0.0010, 0.0, -0.0040])
        objs_end.append(C.tube(f"glasses_end_{'L' if s_ > 0 else 'R'}{suffix}", [a0, 0.5 * (a0 + a1), a1],
                               [(0.0078, 0.0085)] * 3, m, segs=8))
    objs += objs_end

    pts = temple_path(base)                               # shared with the hair glasses_tuck key (Q76b)
    for s_ in (1, -1):
        P = [np.array([s_ * q[0], q[1], q[2]]) for q in pts]
        objs.append(C.tube(f"glasses_temple_{'L' if s_ > 0 else 'R'}{suffix}", P,
                           [TEMPLE_R] * (len(P) - 1) + [TEMPLE_R * 0.88], m, segs=tube_segs))   # chunky round, ~85 % of the rim tube
    for o in objs:
        o["socket"] = "face"
        o["layer"] = 5
    return objs, rims


EAR_GAP = 0.0020        # Q76: temple surface >= 1.5 mm (+0.5 margin) off the ear (and the skull)


TEMPLE_R = 0.0068        # temple tube radius (~85 % of the rim tube, Q73 review)
_TEMPLE_CACHE = {}


def temple_path(base):
    """+X temple centre line (mirror x for -X): hinge on the upper outer rim, STRAIGHT back just above the helix
    top, tip down along the ear-root crease behind the helix; pushed out of skin + ears (EAR_GAP). Cached per base."""
    key = id(base)
    if key in _TEMPLE_CACHE:
        return [q.copy() for q in _TEMPLE_CACHE[key]]
    f_head, center = base.f_head, base.center
    p, n = eye_points(base)[1]
    n = np.array([n[0] * 0.5, n[1] * 0.3, n[2]])
    n /= np.linalg.norm(n)
    c_l = p + n * LENS_OUT + np.array([0, 0.002, 0])
    hinge = c_l + np.array([R_RIM + 0.0080, 0.010, -0.005])
    ec, out, up, fwd = B.ear_frame(f_head, 1)
    need = TEMPLE_R + EAR_GAP
    EA, EB, EXT = B.EAR_A * 1.05, B.EAR_B * 1.05, 1.045      # body.ear_v4 outline half-axes + rim fold bulge
    arm_y = ec[1] + EB * EXT + need                         # axis clears the helix top by EAR_GAP (by construction)
    p0 = hinge + np.array([0.0, 0.0, -0.004])
    sideways = lambda y, z: _side_x(f_head, center, y, z) + 0.0058
    z_ear = ec[2] + EA * 0.35
    p2 = np.array([sideways(arm_y, z_ear), arm_y, z_ear])
    pts = [p0, p0 + (p2 - p0) * 0.5, p2]
    for t in np.radians([100, 122, 146, 170, 192]):        # hook: just outside the helix outline, in the ear plane
        k = EXT + need / min(EA, EB)
        q = ec + up * (math.sin(t) * EB * k) + fwd * (math.cos(t) * EA * k) + out * 0.001
        pts.append(q)
    pts = clear_ear(base, pts, r=TEMPLE_R)
    _TEMPLE_CACHE[key] = [q.copy() for q in pts]
    return pts


def clear_ear(base, pts, r, iters=14):
    """Q76: densify the temple path and push it OUT of the real body skin (ears included) along the signed surface
    normal so the tube surface keeps EAR_GAP everywhere; relax the path between passes (smooth, no kinks)."""
    import hair as H
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    V = [tuple(C.np_to_bl(p[None])[0]) for p in base.Pb]
    F = [list(p.vertices) for p in base.body_x.data.polygons]
    bvh = BVHTree.FromPolygons(V, F)
    P = H._catmull(np.array(pts), 12)
    need = r + EAR_GAP
    from mathutils.kdtree import KDTree
    lab = np.array([l == "ear" for l in base.labels])
    EV = base.Pb[lab & (base.Pb[:, 0] > 0)]
    kd = KDTree(len(EV))
    for i, q in enumerate(EV):
        kd.insert(q, i)
    kd.balance()

    def push(i):
        q = Vector(C.np_to_bl(P[i][None])[0])
        loc, nrm, _, _ = bvh.find_nearest(q, 0.08)
        if loc is not None:
            d = (q - loc).dot(nrm)
            if d < need:
                P[i] = C.np_from_bl(np.array([loc + nrm * need]))[0]
    for _ in range(iters):
        for i in range(1, len(P)):
            push(i)
        Q = P.copy()
        Q[1:-1] = 0.5 * P[1:-1] + 0.25 * (P[:-2] + P[2:])
        P = Q
    for i in range(1, len(P)):
        push(i)
    return list(P)


def _side_x(f_head, center, y, z):
    """x of the head surface (left side) at height y, depth z."""
    o3 = np.array([center[0], y, z])
    return float(o3[0] + C.surface_along(f_head, o3, np.array([[1.0, 0, 0]]))[0])


def _post_keys(baked, base):
    """Q76: rebuild every body-morph key of the glasses from the HEAD SKIN under each vertex (nearest point on the
    body surface with the ear faces excluded, barycentric-interpolated deltas). The generic 6-nearest-vertex blend
    grabbed ear vertices that move a lot under some head shapes (heart / square: temple pushed into the helix)."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    from mathutils.geometry import barycentric_transform
    ear = np.array([l == "ear" for l in base.labels])
    polys = [list(p.vertices) for p in base.body_x.data.polygons]
    keep = [f for f in polys if not any(ear[i] for i in f)]
    tris = []
    for f in keep:
        for k in range(1, len(f) - 1):
            tris.append((f[0], f[k], f[k + 1]))
    Vb = [Vector(C.np_to_bl(p[None])[0]) for p in base.Pb]
    bvh = BVHTree.FromPolygons([tuple(v) for v in Vb], tris)
    for o in baked:
        ks = o.data.shape_keys
        if not ks:
            continue
        co = np.zeros(len(o.data.vertices) * 3)
        o.data.vertices.foreach_get("co", co)
        B0 = co.reshape(-1, 3)
        hits = []
        for p in B0:
            loc, nrm, fi, _ = bvh.find_nearest(Vector(p), 0.2)
            hits.append((loc, fi))
        for kb in ks.key_blocks[1:]:
            if kb.name not in base.deltas:
                continue
            Db = C.np_to_bl(base.deltas[kb.name])           # Blender-space deltas per body vertex
            out = B0.copy()
            for i, (loc, fi) in enumerate(hits):
                if loc is None:
                    continue
                a_, b_, c_ = tris[fi]
                # barycentric weights of loc in the rest triangle, applied to the deltas
                w = barycentric_transform(loc, Vb[a_], Vb[b_], Vb[c_], Vector((1, 0, 0)), Vector((0, 1, 0)),
                                          Vector((0, 0, 1)))
                out[i] = B0[i] + w.x * Db[a_] + w.y * Db[b_] + w.z * Db[c_]
            kb.data.foreach_set("co", out.ravel())


def round_glasses(base):
    objs, rims = build_round(base)
    for o in objs:
        PL.rigid(o, base, "Head")
        C.add_subsurf(o, 0, 2)
        RG.order_modifiers(o)

    def acetate(P, N):
        return 0.00003 * NMP.value_noise(P, 900.0)
    # lod1 (browser review): rebuilt coarse, NOT decimated -> keeps round rims/temples (collapse made octagons)
    lo, _ = build_round(base, segs=22, tsegs=8, tube_segs=8, suffix="_lo")
    lo = [o for o in lo if "glasses_pad" not in o.name]   # tiny nose pads: lod0 only
    for o in lo:
        PL.rigid(o, base, "Head")
        RG.order_modifiers(o)
    return PL.Part("glasses", "v2-round", "Round glasses", objs, lod=0.6, lod_objs=lo,
                   normal_maps={"glasses_rim": NMP.NM(acetate, 256)})


PRESETS = [round_glasses]


def build(base):
    return [f(base) for f in PRESETS]


if __name__ == "__main__":
    PL.main("glasses", build)
