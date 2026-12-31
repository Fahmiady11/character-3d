"""Catalog category GLASSES (slot `glasses`). Owns public/parts/v2/glasses/. Budget 1.5k tris (export LOD =
subdivision level 0: size the cage segments).

  blender -b --factory-startup -P tools/blender/v2/cat_glasses.py -- [--out public/parts/v2] [--only v2-round]

Round glasses (accessories-sheet 'Round Glasses'): BOLD round rims (flattened acetate section), keyhole-arched
bridge, end pieces, nose pads on short arms, temples running back over the ears and hooking down behind them.
Fine relief (Q53b): a subtle moulded-acetate ripple on the rims (normal map).
"""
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

R_RIM = 0.0410          # rim centre-line radius
RIM_AX, RIM_RAD = 0.0078, 0.0125   # rim section: front-back depth, radial width (half sizes)
LENS_OUT = 0.024        # rim plane in front of the eye surface
CLEAR = 0.0060          # skin -> temple axis


def eye_points(base):
    return {s: B.head_surface(base.f_head, (s * 0.066, 0.762 - base.center[1], 0.155)) for s in (1, -1)}


def build_round(base):
    f_head, center, mats = base.f_head, base.center, base.mats
    m = mats["glasses"]
    objs, rims = [], {}
    for s, (p, n) in eye_points(base).items():
        n = np.array([n[0] * 0.5, n[1] * 0.3, n[2]])
        n /= np.linalg.norm(n)
        c = p + n * LENS_OUT + np.array([0, 0.002, 0])
        rims[s] = (c, n)
        objs.append(C.torus(f"glasses_rim_{'L' if s > 0 else 'R'}", c, n, R_RIM, RIM_AX, RIM_RAD, m, segs=24, tsegs=6))
    (ca, na), (cb, nb) = rims[1], rims[-1]
    # keyhole bridge: arches up between the rims
    pa = ca + np.array([-R_RIM - RIM_RAD * 0.3, 0.006, 0])
    pb = cb + np.array([R_RIM + RIM_RAD * 0.3, 0.006, 0])
    mid = 0.5 * (pa + pb) + np.array([0, 0.010, 0.004])
    t = np.linspace(0, 1, 9)[:, None]
    bz = (1 - t) ** 2 * pa + 2 * t * (1 - t) * (2 * mid - (pa + pb) / 2) + t * t * pb
    objs.append(C.tube("glasses_bridge", list(bz), [(0.0072, 0.0080)] * len(bz), m, segs=6))
    # nose pads on short arms from the inner-lower rim
    for s in (1, -1):
        c, n = rims[s]
        root = c + np.array([-s * R_RIM * 0.80, -R_RIM * 0.55, -0.002])
        pad = root + np.array([-s * 0.001, -0.003, -0.009])
        objs.append(C.tube(f"glasses_padarm_{'L' if s > 0 else 'R'}", [root, 0.5 * (root + pad) + [0, 0, -0.001], pad],
                           [0.0012] * 3, m, segs=4))
        pf = C.sd_ellipsoid(pad, (0.0035, 0.0055, 0.0022))
        objs.append(C.blob(f"glasses_pad_{'L' if s > 0 else 'R'}", pf, pad, (0.0035, 0.0055, 0.0022),
                           C.material("detail.007", "#e9e4da", 0.3), res=1, relax=0))
    # end pieces + temples (built for +X, mirrored)
    c_l, _ = rims[1]
    hinge = c_l + np.array([R_RIM + 0.0090, 0.003, -0.006])
    objs_end = []
    for s_ in (1, -1):
        hp = np.array([s_ * hinge[0], hinge[1], hinge[2]])
        ef = C.sd_ellipsoid(hp, (0.0080, 0.0110, 0.0100))
        objs_end.append(C.blob(f"glasses_end_{'L' if s_ > 0 else 'R'}", ef, hp, (0.0080, 0.0110, 0.0100), m, res=1,
                               relax=0))
    objs += objs_end

    # temples (P0 user review): a straight thick clay arm from the hinge back ABOVE the ear (clear of the ear rim
    # top and the hair surface), then a short rounded hook down behind the ear. Few control points = no wobble.
    ear_top = 0.752 + 0.040 + 0.010           # ear centre (body.ears_nose) + rim half-height + margin
    back_z = center[2] - 0.085                # behind the ear
    p0 = hinge + np.array([0.0, 0.0, -0.004])
    sideways = lambda z: _side_x(f_head, center, ear_top, z) + 0.0058    # close to the skin: runs UNDER the hair, not through it
    p1 = np.array([max(p0[0], sideways(p0[2] - 0.03)), 0.5 * (p0[1] + ear_top), p0[2] - 0.03])
    p2 = np.array([sideways(center[2] - 0.035), ear_top, center[2] - 0.035])
    p3 = np.array([sideways(back_z), ear_top - 0.004, back_z])
    p4 = np.array([sideways(back_z - 0.006) - 0.004, ear_top - 0.020, back_z - 0.008])
    p5 = np.array([sideways(back_z - 0.004) - 0.008, ear_top - 0.034, back_z - 0.002])
    pts = [p0, p1, p2, p3, p4, p5]
    for s_ in (1, -1):
        P = [np.array([s_ * q[0], q[1], q[2]]) for q in pts]
        objs.append(C.tube(f"glasses_temple_{'L' if s_ > 0 else 'R'}", P,
                           [(0.0042, 0.0062)] * (len(P) - 1) + [(0.0040, 0.0050)], m, segs=8))
    for o in objs:
        o["socket"] = "face"
        o["layer"] = 5
    return objs, rims


def _side_x(f_head, center, y, z):
    """x of the head surface (left side) at height y, depth z."""
    o3 = np.array([center[0], y, z])
    return float(o3[0] + C.surface_along(f_head, o3, np.array([[1.0, 0, 0]]))[0])


def round_glasses(base):
    objs, rims = build_round(base)
    for o in objs:
        PL.rigid(o, base, "Head")
        C.add_subsurf(o, 0, 2)
        RG.order_modifiers(o)

    def acetate(P, N):
        return 0.00003 * NMP.value_noise(P, 900.0)
    return PL.Part("glasses", "v2-round", "Round glasses", objs, lod=0.6,
                   normal_maps={"glasses_rim": NMP.NM(acetate, 256)})


PRESETS = [round_glasses]


def build(base):
    return [f(base) for f in PRESETS]


if __name__ == "__main__":
    PL.main("glasses", build)
