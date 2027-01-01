"""Hair stage 1za.29 (Q62/Q63): `short_textured` (default boy, ref-turnaround-boy) and `short_pigtails` (girl,
ref-turnaround-girl: side-swept fringe, low pigtails with yellow bead-ring ties, small yellow flower clip).

Styles are lock data like hair.STYLES (see hair.L for the lock fields) plus:
  tips="pointed"  chunky clay tufts closing into soft points (instead of the rounded sculpt locks)
  free=True       (per lock) hangs free off the head: no underside wall down to the scalp (pigtail tufts)
  budget          fused hair triangle budget (the accessories share the slot budget)
  accessories     fn(f_head, center, hair_obj, mats) -> [(obj, variants)] extra meshes (accent / detail regions)
"""
import math

import numpy as np

import common as C


def L(pts, w=0.046, th=0.46, tip=0.0, round_tip=False, rings=None, min_th=None, free=False):
    return dict(pts=pts, w=w, th=th, tip=tip, round_tip=round_tip, rings=rings, min_th=min_th, free=free)


def load_locks(name):
    """Hand-authored lock layout hair_locks/<name>.json (t1p: no generic rules). Entries are hair.L fields; `mirror`
    adds the -az copy (authoring convenience)."""
    import json
    import os
    d = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "hair_locks", name + ".json")))
    out = []
    for e in d["locks"]:
        lk = L([tuple(p) for p in e["pts"]], w=e["w"], th=e.get("th", 0.42), tip=e.get("tip", 0.0),
               round_tip=e.get("round_tip", False), min_th=e.get("min_th"), free=e.get("free", False))
        out.append(lk)
        if e.get("mirror"):
            out.append(dict(lk, pts=[(-a, el, l) for a, el, l in lk["pts"]]))
    return out


def _mirror(locks):
    out = []
    for lk in locks:
        out.append(lk)
        out.append(dict(lk, pts=[(-az, el, lift) for az, el, lift in lk["pts"]]))
    return out


# ------------------------------------------------------------------------------------- hairline curves ----
def make_hairline(base, tips, power=1.5):
    """y = hairline(az): base curve over |az| (list of (|az|, y)) minus pointed lock ends: tips = [(az0, half-width
    (rad), depth (m))] (signed az, +X = character's left). Triangular dips -> pointed tips after the remesh."""
    ba = np.array([b[0] for b in base])
    by = np.array([b[1] for b in base])

    def fn(az):
        az = np.asarray(az, float)
        y = np.interp(np.abs(az), ba, by)
        for a0, hw, dep in tips:
            da = np.abs((az - a0 + math.pi) % (2 * math.pi) - math.pi)
            y = y - dep * np.clip(1 - da / hw, 0, 1) ** power
        return y
    return fn


def _sym(tips):
    return tips + [(-a, hw, d) for a, hw, d in tips]


HL_TEXTURED = make_hairline(
    # t1p targets (world y): fringe tips ~0.835, temple/sideburn to ear-TOP (0.808) in front of the ear, behind the
    # ear to ear-BOTTOM (0.700), nape to the top of the neck (0.630)
    [(0.0, 0.872), (0.50, 0.866), (0.80, 0.840), (1.05, 0.812), (1.35, 0.806), (1.62, 0.812), (1.90, 0.760),
     (2.05, 0.700), (2.40, 0.660), (math.pi, 0.640)],
    # fringe: 7 points onto the forehead down to the brow top (0.835), varied lengths
    [(a, 0.14, d) for a, d in zip((-0.72, -0.48, -0.25, -0.02, 0.22, 0.46, 0.70),
                                  (0.020, 0.034, 0.026, 0.037, 0.028, 0.033, 0.018))]
    + _sym([(1.12, 0.10, 0.012), (2.00, 0.10, 0.018)])
    + _sym([(a, 0.14, 0.014) for a in (2.25, 2.53, 2.81)]) + [(math.pi, 0.14, 0.012)])

HL_PIGTAILS = make_hairline(
    [(0.0, 0.874), (0.50, 0.868), (0.80, 0.842), (1.05, 0.800), (1.22, 0.760), (1.40, 0.806), (1.62, 0.812),
     (1.90, 0.740), (2.05, 0.690), (2.40, 0.655), (math.pi, 0.640)],
    [(a, 0.14, d) for a, d in zip((-0.70, -0.45, -0.20, 0.05, 0.30, 0.55),
                                  (0.020, 0.032, 0.039, 0.033, 0.027, 0.020))]
    + _sym([(1.16, 0.10, 0.030)]) + _sym([(a, 0.14, 0.012) for a in (2.55, 2.85)]))


# ------------------------------------------------------------------------------------- short textured ----
# t1p review targets: hair hugs the skull (shell <= 10 mm, width at ear level <= head + 12 %), back covered to the
# nape with pointed tapered locks, side-swept fringe onto the forehead to ~brow top - 8 mm (y ~0.84) with varied
# lengths, temple locks ending at the ear top, 2-3 flicked crown tufts, many narrower locks + deep grooves.
WHORL = (2.95, 1.22)          # crown whorl (az, el): back/top locks radiate from here

def _fan(roots, tips, w, mid_lift=0.010, tip_lift=0.006, root_lift=0.002, tip=0.005, th=0.40, mid=0.5, min_th=0.0060):
    out = []
    for (raz, rel), (taz, tel) in zip(roots, tips):
        maz, mel = raz + (taz - raz) * mid, rel + (tel - rel) * mid
        out.append(L([(raz, rel, root_lift), (maz, mel + 0.06, mid_lift), (taz, tel, tip_lift)], w=w, th=th,
                     tip=tip, min_th=min_th))
    return out


def _textured():
    locks = []
    # fringe: 9 narrow side-swept locks from the front of the top, falling onto the forehead, varied lengths
    tel = [0.37, 0.27, 0.33, 0.25, 0.30, 0.25, 0.29, 0.26, 0.35]
    for k, t in enumerate(tel):
        az = 0.95 - k * 0.22
        locks += _fan([(az + 0.18, 1.32)], [(az - 0.16, t)], w=0.056)
    # top: from the whorl forward over the crown into the fringe roots
    for k in range(7):
        az = 1.25 - k * 0.42
        locks.append(L([(WHORL[0], WHORL[1], 0.001), (az * 0.6 + WHORL[0] * 0.4, 1.42, 0.011), (az, 1.18, 0.010)],
                       w=0.062, th=0.40, min_th=0.0052))
    # sides: temple / above-ear locks, tips ending at the ear top / just in front of the ear (both sides)
    for s in (1, -1):
        for raz, taz, te in ((1.00, 1.02, 0.06), (1.22, 1.28, 0.05), (1.45, 1.50, 0.13), (1.68, 1.78, 0.13),
                             (1.92, 2.05, 0.02)):
            locks += _fan([(s * raz, 1.25)], [(s * taz, te)], w=0.056)
    # back: from the whorl down to the nape, tapering into pointed locks that reach the top of the neck
    for k in range(11):
        az = 2.05 + k * (4.25 - 2.05) / 10                      # wraps behind (2.05 .. 4.25 = -2.03)
        c = abs(math.cos((az - math.pi) * 0.75))                # 1 at the centre back
        te = -0.62 - 0.36 * c
        locks.append(L([(WHORL[0], WHORL[1], 0.001), (az, 0.55, 0.011), (az, -0.15, 0.009), (az, te, 0.005)],
                       w=0.064, th=0.40, tip=0.003, min_th=0.0052))
    # crown: 3 thin tufts flicking up out of the whorl
    for daz, h in ((-0.25, 0.034), (0.10, 0.042), (0.42, 0.030)):
        az = WHORL[0] + daz
        locks.append(L([(az, 1.20, 0.004), (az + 0.05, 1.30, 0.016 + h * 0.4), (az + 0.25, 1.38, h)], w=0.022,
                       th=0.55, tip=0.008, min_th=0.0035))
    return locks


STYLE_TEXTURED = dict(
    hairline=(0.935, 0.800, 0.640), tips="pointed", budget=4550, forehead_cut=False, cap_scale=0.55,
    grooves=(0.0055, 0.0034), mass_iters=1, face_clear_y=0.832, locks=load_locks("short_textured"),
    hairline_fn=HL_TEXTURED, shell_thick=0.006, edge_smooth=6)

# ------------------------------------------------------------------------------------- short pigtails ----
TIE = {1: (2.05, -0.46), -1: (-2.05, -0.46)}      # pigtail tie points (az, el): ear-bottom level, behind the ears
TIE_LIFT = 0.010


def _pigtail(s):
    """SHORT, FAT pigtail flaring outward ~45 deg (down-out), 5 chunky pointed tips, gathered at the tie."""
    az, el = TIE[s]
    tufts = []
    for daz, d_el, out, w in ((0.10, -0.14, 0.115, 0.135), (0.02, -0.30, 0.105, 0.140),
                              (0.22, -0.28, 0.095, 0.130), (-0.06, -0.20, 0.120, 0.128), (0.12, -0.40, 0.088, 0.125)):
        tufts.append(L([(az, el, TIE_LIFT), (az + s * daz * 0.5, el + d_el * 0.5, TIE_LIFT + out * 0.55),
                        (az + s * daz, el + d_el, TIE_LIFT + out)], w=w, th=0.90, tip=0.010, free=True, rings=11,
                       min_th=0.012))
    return tufts


def _pigtails():
    locks = []
    # side-swept fringe covering the upper forehead (from the +X side towards -X)
    tel = [0.39, 0.29, 0.26, 0.30, 0.27, 0.32, 0.39]
    for k, t in enumerate(tel):
        az = 0.85 - k * 0.24
        locks += _fan([(az + 0.30, 1.32)], [(az - 0.22, t)], w=0.060)
    # top: from the centre part (back) forward, each half combed to its side
    for s in (1, -1):
        for k in range(4):
            taz = s * (0.25 + k * 0.32)
            locks.append(L([(s * 3.10, 1.36, 0.001), (s * (1.9 - k * 0.15), 1.42, 0.010), (taz, 1.16, 0.009)],
                           w=0.064, th=0.40, min_th=0.0052))
    for s in (1, -1):
        # in front of the ears: locks from the side down past the temple to the cheek
        locks += _fan([(s * 0.95, 1.25), (s * 1.18, 1.25)], [(s * 1.12, -0.10), (s * 1.30, 0.05)], w=0.056)
        # back half: from the centre part down and around into the pigtail root (gathered, full width)
        for k in range(5):
            r_el = 1.30 - k * 0.32
            locks.append(L([(s * 3.12, r_el, 0.001), (s * (2.75 - k * 0.04), r_el * 0.5 - 0.05, 0.010),
                            (s * 2.20, -0.30, 0.009), (s * TIE[s][0], TIE[s][1] + 0.02, 0.008)],
                           w=0.070, th=0.40, round_tip=True, min_th=0.0045))
        # above the ear: swept back into the pigtail
        locks.append(L([(s * 1.6, 1.20, 0.001), (s * 1.80, 0.55, 0.010), (s * 2.00, -0.10, 0.009),
                        (s * TIE[s][0], TIE[s][1] + 0.04, 0.008)], w=0.066, th=0.40, round_tip=True, min_th=0.0045))
    locks += _pigtail(1) + _pigtail(-1)
    return locks


STYLE_PIGTAILS = dict(
    hairline=(0.935, 0.790, 0.640), tips="pointed", budget=3350, forehead_cut=False, cap_scale=0.55,
    grooves=(0.0055, 0.0036), mass_iters=1, face_clear_y=0.832, ear_cut_depth=0.005, locks=load_locks("short_pigtails"),
    hairline_fn=HL_PIGTAILS, shell_thick=0.006, edge_smooth=6)


# ---------------------------------------------------------------------------------------- accessories ----
def _surf(f_head, center, az, el, lift):
    d = np.array([math.sin(az) * math.cos(el), math.sin(el), math.cos(az) * math.cos(el)])
    r = C.surface_along(f_head, center, d[None])[0]
    p = center + d * r
    n = C.normals(f_head, p[None])[0]
    return p + n * lift, n


def _frame(axis):
    axis = axis / np.linalg.norm(axis)
    a = np.array([0, 1.0, 0]) if abs(axis[1]) < 0.9 else np.array([1.0, 0, 0])
    u = np.cross(axis, a)
    u /= np.linalg.norm(u)
    return axis, u, np.cross(axis, u)


def bead_ring(name, c, axis, R, mat, beads=8, r0=0.0030, r1=0.0050, nu=32, nv=6):
    """Hair tie = a ring of `beads` round beads as ONE bumpy torus (cheap: nu*nv quads)."""
    ax, u, v = _frame(axis)
    V, F = [], []
    for i in range(nu):
        t = 2 * math.pi * i / nu
        bump = math.cos(t * beads / 2) ** 2
        rr = r0 + (r1 - r0) * bump
        cc = c + R * (math.cos(t) * u + math.sin(t) * v)
        radial = math.cos(t) * u + math.sin(t) * v
        for j in range(nv):
            p = 2 * math.pi * j / nv
            V.append(cc + rr * (math.cos(p) * radial + math.sin(p) * ax))
    for i in range(nu):
        for j in range(nv):
            a, b = i * nv + j, i * nv + (j + 1) % nv
            a2, b2 = ((i + 1) % nu) * nv + j, ((i + 1) % nu) * nv + (j + 1) % nv
            F.append([a, b, b2, a2])
    o = C.mesh_obj(name, np.array(V), F, mat)
    C.fix_normals(o)
    return o


def _ellipsoid_mesh(name, c, R, radii, mat, res=1):
    U, F = C.cube_sphere(res)
    V = c + (U * np.asarray(radii)) @ R
    o = C.mesh_obj(name, V, F, mat)
    C.fix_normals(o)
    return o


def _hair_surface_point(hair, center, d, fallback):
    """Outermost hit of the ray centre->d on the fused hair (BVH), else fallback."""
    import bpy
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    dg = bpy.context.evaluated_depsgraph_get()
    bvh = BVHTree.FromObject(hair, dg)
    start = center + d * 0.4                                   # three space -> blender (x, -z, y)
    s = Vector((start[0], -start[2], start[1]))
    dirv = Vector((-d[0], d[2], -d[1]))
    hit, nrm, _, _ = bvh.ray_cast(s, dirv, 0.5)
    if hit is None:
        return fallback, None
    return np.array([hit.x, hit.z, -hit.y]), np.array([nrm.x, nrm.z, -nrm.y])


def flower_clip(f_head, center, hair, mat_petal, mat_centre, az=0.95, el=0.55, k=2.4):
    """Small yellow 5-petal flower clip on the character's left (+X), sitting on the hair surface."""
    d = np.array([math.sin(az) * math.cos(el), math.sin(el), math.cos(az) * math.cos(el)])
    fb, n0 = _surf(f_head, center, az, el, 0.034)
    p, n = _hair_surface_point(hair, center, d, fb)
    n = n0 if n is None else n / np.linalg.norm(n)
    nrm, u, v = _frame(n)
    c = p + nrm * 0.0050
    objs = []
    for i in range(5):
        a = 2 * math.pi * i / 5 + 0.3
        pc = c + 0.0064 * k * (math.cos(a) * u + math.sin(a) * v)
        radial = math.cos(a) * u + math.sin(a) * v
        tang = np.cross(nrm, radial)
        R = np.stack([radial, tang, nrm])
        objs.append(_ellipsoid_mesh(f"flower_petal_{i}", pc, R, (0.0062 * k, 0.0052 * k, 0.0032 * k), mat_petal))
    R = np.stack([u, v, nrm])
    objs.append(_ellipsoid_mesh("flower_centre", c + nrm * 0.0016 * k, R, (0.0040 * k, 0.0040 * k, 0.0030 * k), mat_centre))
    return objs


def bead_tie(name, c, axis, R, mat, beads=8, r=0.0041):
    """Hair tie = a ring of `beads` separate round beads (cube-sphere, 48 tris each) around the pigtail root."""
    ax, u, v = _frame(axis)
    objs = []
    for i in range(beads):
        t = 2 * math.pi * i / beads
        pc = c + R * (math.cos(t) * u + math.sin(t) * v)
        objs.append(_ellipsoid_mesh(f"{name}_{i}", pc, np.eye(3), (r, r, r), mat))
    return objs


def pigtail_ties(f_head, center, mat, hair=None):
    out = []
    for s, nm in ((1, "L"), (-1, "R")):
        az, el = TIE[s]
        c, n = _surf(f_head, center, az, el, TIE_LIFT + 0.006)
        down, _ = _surf(f_head, center, az + s * 0.06, el - 0.14, TIE_LIFT + 0.060)
        axis = down - c
        out += bead_tie(f"tie_{nm}", c, axis, 0.0290, mat, beads=9, r=0.0100)   # touching ring, ~1.5x beads (review)   # ring around the gathered pigtail root
    return out


def pigtail_accessories(f_head, center, hair, mats):
    """-> [(obj, variants)]: ties on both hair variants, the flower clip only without a hat."""
    acc = mats["accent"]
    det = mats["detail"]
    out = [(o, ("nohat", "hat")) for o in pigtail_ties(f_head, center, acc, hair)]
    out += [(o, ("nohat",)) for o in flower_clip(f_head, center, hair, acc, det)]
    return out


STYLE_PIGTAILS["accessories"] = pigtail_accessories

STYLES2 = {"short_textured": STYLE_TEXTURED, "short_pigtails": STYLE_PIGTAILS}
