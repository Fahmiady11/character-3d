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
        objs.append(_ellipsoid_mesh(f"{name}_{i}", pc, np.eye(3), (r, r, r), mat, res=2))   # round, not faceted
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

# ------------------------------------------------------------------------------ Q79 clumped: short textured ----
HL_CLUMP_TEX = make_hairline(
    [(0.0, 0.868), (0.50, 0.862), (0.80, 0.836), (1.05, 0.812), (1.35, 0.806), (1.62, 0.812), (1.90, 0.750),
     (2.05, 0.690), (2.40, 0.650), (math.pi, 0.634)], [])


def _c(pts, w, th=0.30, grooves=2, gdepth=0.28, flick=0.0, mirror=False):
    return dict(pts=pts, w=w * 0.88, th=th, grooves=grooves, gdepth=gdepth, flick=flick, mirror=mirror)


CLUMPS_TEX = [
    # bangs: 4 thick rounded clumps from the crown front, swept to the character's right (-X), over the forehead
    _c([(0.95, 1.30, 0.004), (0.55, 1.05, 0.010), (0.30, 0.52, 0.010)], 0.072, grooves=2),
    _c([(0.55, 1.26, 0.004), (0.15, 1.08, 0.012), (-0.08, 0.46, 0.010)], 0.078, grooves=3),
    _c([(0.10, 1.30, 0.004), (-0.30, 1.08, 0.012), (-0.52, 0.50, 0.010)], 0.076, grooves=2),
    _c([(-0.35, 1.34, 0.004), (-0.78, 1.02, 0.010), (-0.98, 0.58, 0.010)], 0.066, grooves=2),
    # top: big plump clumps from the crown whorl forward / sideways (volume)
    _c([(2.95, 1.30, 0.004), (1.60, 1.46, 0.013), (0.70, 1.30, 0.018)], 0.092, grooves=3),
    _c([(2.95, 1.30, 0.004), (2.00, 1.30, 0.013), (1.30, 1.00, 0.018)], 0.086, grooves=2, mirror=True),
    # side clump in front of the ear (one per side), down to ear-top level
    _c([(1.02, 1.15, 0.004), (1.08, 0.70, 0.012), (1.12, 0.10, 0.008)], 0.078, grooves=1, mirror=True),
    # above / behind the ear
    _c([(1.75, 1.15, 0.004), (1.80, 0.60, 0.018), (1.95, 0.05, 0.010)], 0.070, grooves=2, flick=0.004, mirror=True),
    # back (t1p: no pumpkin ribs): 2 layered tiers of VARIED clumps. Upper tier = 3 broad clumps from the crown that
    # end mid-back and overlap the lower tier; lower tier = 4 shorter clumps of different widths covering the nape,
    # tips staggered. Grooves only appear where clumps meet (clump borders), never full height.
    dict(_c([(2.95, 1.25, 0.004), (2.45, 0.70, 0.012), (2.35, 0.05, 0.012)], 0.108, grooves=2, flick=0.002), edge=True),
    dict(_c([(3.00, 1.28, 0.004), (3.10, 0.70, 0.013), (3.15, -0.05, 0.013)], 0.118, grooves=3, flick=0.002), edge=True),
    dict(_c([(3.05, 1.25, 0.004), (3.70, 0.72, 0.012), (3.82, 0.10, 0.012)], 0.098, grooves=2, flick=0.002), edge=True),
    *[dict(_c([(a0, 0.35, 0.003), (a0 + da * 0.5, -0.25, 0.003), (a0 + da, te, 0.002)], w, th=0.22, grooves=g),
           taper=True)                          # flat against the nape, tapering down (no outward puff)
      for a0, da, te, w, g in ((2.22, -0.06, -0.70, 0.070, 1), (2.72, 0.04, -0.84, 0.090, 2),
                               (3.30, -0.02, -0.78, 0.082, 2), (3.88, 0.07, -0.66, 0.066, 1))],
    # ONE plump fused cowlick curl at the crown back (t1p: replaces the 2 thin flick tufts that made the pit)
    _c([(3.00, 1.18, 0.006), (2.90, 1.30, 0.014), (2.70, 1.34, 0.020)], 0.048, th=0.55, grooves=1),
]

STYLE_CLUMP_TEX = dict(hairline_fn=HL_CLUMP_TEX, shell_thick=0.005, shell_res=28, clumps=CLUMPS_TEX, budget=4900,
                       fuse=True)

# ------------------------------------------------------------------------------ Q79 clumped: low ponytail ----
PONY_TIE = (math.pi, -0.42)          # centre back, low (nape)
HL_CLUMP_PONY = make_hairline(
    [(0.0, 0.870), (0.50, 0.864), (0.80, 0.838), (1.05, 0.790), (1.22, 0.745), (1.42, 0.806), (1.62, 0.812),
     (1.95, 0.720), (2.40, 0.676), (math.pi, 0.662)], [])

def _pony_tail():
    """World-space teardrop tail: from just behind the tie straight down past the collar, tips curving a little."""
    import body as B
    import common as C_
    fh = B.group_sdf(B.build_parts()["head"])
    d = np.array([math.sin(PONY_TIE[0]) * math.cos(PONY_TIE[1]), math.sin(PONY_TIE[1]),
                  math.cos(PONY_TIE[0]) * math.cos(PONY_TIE[1])])
    r = C_.surface_along(fh, B.HEAD_C, d[None])[0]
    t0 = B.HEAD_C + d * (r + 0.014)
    out = []
    for dx, dz, L, tipx, w, g in ((0.000, -0.006, 0.150, 0.010, 0.034, 2), (-0.011, 0.000, 0.128, -0.016, 0.028, 1),
                                  (0.011, 0.000, 0.124, 0.018, 0.026, 1)):
        p0 = t0 + np.array([dx * 0.3, 0.0, 0.0])
        p1 = t0 + np.array([dx, -L * 0.40, -0.030 + dz])
        p2 = t0 + np.array([dx * 1.4, -L * 0.78, -0.030 + dz])
        p3 = t0 + np.array([dx * 1.4 + tipx, -L, -0.022 + dz])
        out.append(([p0, p1, p2, p3], w, g))
    return out


PONY_TAIL = _pony_tail()

CLUMPS_PONY = [
    # bangs: 3 thick rounded side-swept clumps (part on the character's left, sweep to the right)
    _c([(0.75, 1.32, 0.004), (0.35, 1.02, 0.010), (0.05, 0.50, 0.008)], 0.080, grooves=2),
    _c([(0.35, 1.36, 0.004), (-0.10, 1.02, 0.011), (-0.42, 0.52, 0.008)], 0.082, grooves=3),
    _c([(-0.10, 1.34, 0.004), (-0.55, 0.98, 0.010), (-0.85, 0.50, 0.008)], 0.072, grooves=2),
    # one plump side clump per side in front of the ear, down past the cheek
    _c([(0.92, 1.18, 0.004), (1.02, 0.50, 0.012), (1.10, -0.35, 0.010), (1.14, -0.62, 0.008)], 0.068, grooves=1,
       mirror=True),                                           # long side-framing clump down to ~jaw level
    # smooth top: broad clumps combed from the part backwards into the tie
    _c([(0.60, 1.40, 0.004), (2.20, 1.25, 0.010), (3.00, 0.30, 0.008), (PONY_TIE[0] - 0.05, PONY_TIE[1] + 0.05, 0.006)],
       0.100, grooves=2),
    _c([(-0.40, 1.40, 0.004), (-2.20, 1.25, 0.010), (-3.00, 0.30, 0.008), (-PONY_TIE[0] + 0.05, PONY_TIE[1] + 0.05, 0.006)],
       0.100, grooves=2),
    # sides behind the ears swept back into the tie
    _c([(1.55, 1.10, 0.004), (1.95, 0.40, 0.010), (2.60, -0.25, 0.008), (PONY_TIE[0] - 0.10, PONY_TIE[1], 0.006)],
       0.085, grooves=2, mirror=True),
    # teardrop tail: 3 plump clumps hanging DOWN from the tie (world space), gently curved tips
    *[dict(world=w, w=ww, th=0.75, grooves=g, gdepth=0.22, flick=0.0, mirror=False, point=True) for w, ww, g in PONY_TAIL],
]


def pony_accessories(f_head, center, hair, mats):
    """Cream round bead ring (touching beads) around the ponytail root."""
    az, el = PONY_TIE
    c, n = _surf(f_head, center, az, el, 0.018)
    c = c + np.array([0.0, -0.012, -0.010])                    # on the gathered root, just below the tie
    down = c + np.array([0.0, -0.05, -0.02])
    beads = bead_tie("tie_pony", c, down - c, 0.0360, mats["detail"], beads=10, r=0.0085)   # fat scrunchie Ø17 mm beads OUTSIDE the root
    return [(o, ("nohat", "hat")) for o in beads]


STYLE_CLUMP_PONY = dict(hairline_fn=HL_CLUMP_PONY, shell_thick=0.005, shell_res=28, clumps=CLUMPS_PONY, budget=3900,
                        fuse=True,
                        accessories=pony_accessories, tie=PONY_TIE)

# ------------------------------------------------------------------------------ Q79 clumped: short pigtails ----
PIG_TIE = {1: (2.05, -0.44), -1: (-2.05, -0.44)}
HL_CLUMP_PIG = make_hairline(
    [(0.0, 0.872), (0.50, 0.866), (0.80, 0.840), (1.05, 0.800), (1.22, 0.760), (1.42, 0.800), (1.62, 0.790),
     (1.95, 0.690), (2.40, 0.650), (math.pi, 0.638)], [])


def _pig_tails():
    """World-space short fat pigtails: from each tie down and OUT (~45 deg), 3 clumps, rounded pointed tips."""
    import body as B
    import common as C_
    fh = B.group_sdf(B.build_parts()["head"])
    out = []
    for sd in (1, -1):
        az, el = PIG_TIE[sd]
        d = np.array([math.sin(az) * math.cos(el), math.sin(el), math.cos(az) * math.cos(el)])
        r = C_.surface_along(fh, B.HEAD_C, d[None])[0]
        t0 = B.HEAD_C + d * (r + 0.012)
        o = np.array([sd * 1.0, 0.0, -0.35])
        o /= np.linalg.norm(o)
        for k, (spread, L, w) in enumerate(((0.00, 0.115, 0.042), (-0.40, 0.100, 0.036), (0.40, 0.096, 0.035),
                                            (-0.15, 0.108, 0.034))):
            dn = np.array([0.0, -1.0, 0.0]) * 0.72 + o * 0.70 + np.array([0, 0, spread * 0.5])
            dn /= np.linalg.norm(dn)
            p1 = t0 + dn * L * 0.45
            p2 = t0 + dn * L * 0.85 + o * 0.006
            p3 = t0 + dn * L + np.array([0.0, 0.004, 0.0])
            out.append(([t0, p1, p2, p3], w, 2 if k == 0 else 1))
    return out


PIG_TAILS = _pig_tails()

CLUMPS_PIG = [
    # side-swept bangs (from the character's left towards the right)
    _c([(0.75, 1.32, 0.004), (0.35, 1.02, 0.010), (0.05, 0.50, 0.008)], 0.080, grooves=2),
    _c([(0.35, 1.36, 0.004), (-0.10, 1.02, 0.011), (-0.42, 0.52, 0.008)], 0.082, grooves=3),
    _c([(-0.10, 1.34, 0.004), (-0.55, 0.98, 0.010), (-0.85, 0.50, 0.008)], 0.072, grooves=2),
    # side-framing clump in front of each ear (to the cheek)
    _c([(0.92, 1.18, 0.004), (1.02, 0.50, 0.012), (1.10, -0.18, 0.008)], 0.066, grooves=1, mirror=True),
    # centre part: each half combed down/back into its tie
    _c([(3.10, 1.40, 0.004), (2.40, 0.90, 0.010), (2.15, 0.10, 0.008), (PIG_TIE[1][0] + 0.02, PIG_TIE[1][1] + 0.06, 0.006)],
       0.100, grooves=2, mirror=True),
    _c([(1.40, 1.30, 0.004), (1.85, 0.60, 0.010), (2.00, -0.15, 0.008), (PIG_TIE[1][0] - 0.02, PIG_TIE[1][1] + 0.05, 0.006)],
       0.085, grooves=2, mirror=True),
    _c([(3.14, 0.90, 0.004), (2.70, 0.20, 0.008), (PIG_TIE[1][0] + 0.06, PIG_TIE[1][1], 0.006)], 0.090, grooves=2,
       mirror=True),
    # nape coverage between the ties: flat tapered clumps down to the neck (no bare scalp)
    *[dict(_c([(a0, 0.20, 0.003), (a0, -0.35, 0.003), (a0 + da, -0.78, 0.002)], w, th=0.22, grooves=1), taper=True)
      for a0, da, w in ((2.62, -0.04, 0.100), (3.1416, 0.0, 0.115), (3.66, 0.04, 0.100))],
    # centre back clump from the crown down to tie level: fills the V between the two ties
    _c([(3.1416, 1.30, 0.004), (3.1416, 0.50, 0.010), (3.1416, -0.40, 0.006)], 0.120, grooves=2),
    # pigtail tails (world space)
    *[dict(world=w, w=ww, th=0.75, grooves=g, gdepth=0.22, flick=0.0, mirror=False, pinch=0.38, point=True) for w, ww, g in PIG_TAILS],
]


def pig_accessories(f_head, center, hair, mats):
    out = []
    for sd, nm in ((1, "L"), (-1, "R")):
        az, el = PIG_TIE[sd]
        c, n = _surf(f_head, center, az, el, 0.016)
        o = np.array([sd * 1.0, -0.7, -0.35])
        out += [(b, ("nohat", "hat")) for b in bead_tie(f"tie_{nm}", c + o / np.linalg.norm(o) * 0.012, o, 0.0200,
                                                     mats["accent"], beads=8, r=0.0075)]   # tight touching ring   # outside the tail root
    out += [(o_, ("nohat",)) for o_ in flower_clip(f_head, center, hair, mats["accent"], mats["detail"])]
    return out


STYLE_CLUMP_PIG = dict(hairline_fn=HL_CLUMP_PIG, shell_thick=0.005, shell_res=28, clumps=CLUMPS_PIG, budget=2750,
                       fuse=True, accessories=pig_accessories)

# ------------------------------------------------------------------------------ Q79 clumped: side part ----
HL_CLUMP_SIDE = make_hairline(
    [(0.0, 0.870), (0.50, 0.864), (0.80, 0.838), (1.05, 0.812), (1.35, 0.806), (1.62, 0.812), (1.90, 0.752),
     (2.05, 0.692), (2.40, 0.652), (math.pi, 0.636)], [])

CLUMPS_SIDE = [
    # part on the character's left: big smooth swoop clumps lifting over the forehead towards the right
    _c([(0.55, 1.20, 0.004), (0.05, 1.18, 0.018), (-0.60, 0.98, 0.016), (-1.05, 0.62, 0.010)], 0.100, grooves=2),
    _c([(0.60, 1.42, 0.004), (-0.20, 1.32, 0.018), (-0.95, 1.05, 0.014), (-1.45, 0.62, 0.010)], 0.105, grooves=3),
    _c([(0.70, 1.00, 0.004), (0.25, 0.86, 0.014), (-0.25, 0.60, 0.010)], 0.078, grooves=2),
    # part side: combed down / back, flat, over the ear top
    _c([(0.70, 1.20, 0.004), (1.20, 0.90, 0.012), (1.70, 0.40, 0.008)], 0.090, grooves=2),
    _c([(0.95, 0.95, 0.004), (1.10, 0.55, 0.010), (1.15, 0.12, 0.006)], 0.066, grooves=1),
    # other side above the ear, combed back
    _c([(-1.15, 1.10, 0.004), (-1.55, 0.70, 0.012), (-1.90, 0.20, 0.008)], 0.090, grooves=2),
    _c([(-1.00, 0.95, 0.004), (-1.10, 0.55, 0.010), (-1.15, 0.12, 0.006)], 0.066, grooves=1),
    # back: layered upper clumps with shingle steps + flat tapered nape clumps
    dict(_c([(2.90, 1.30, 0.004), (2.40, 0.70, 0.012), (2.30, 0.05, 0.012)], 0.108, grooves=2), edge=True),
    dict(_c([(3.00, 1.30, 0.004), (3.14, 0.70, 0.013), (3.18, -0.05, 0.013)], 0.118, grooves=3), edge=True),
    dict(_c([(3.10, 1.30, 0.004), (3.80, 0.72, 0.012), (3.90, 0.10, 0.012)], 0.098, grooves=2), edge=True),
    *[dict(_c([(a0, 0.35, 0.003), (a0 + da * 0.5, -0.25, 0.003), (a0 + da, te, 0.002)], w, th=0.22, grooves=g),
           taper=True)
      for a0, da, te, w, g in ((2.24, -0.05, -0.68, 0.072, 1), (2.75, 0.03, -0.82, 0.088, 2),
                               (3.32, -0.03, -0.80, 0.084, 2), (3.90, 0.06, -0.66, 0.068, 1))],
]
STYLE_CLUMP_SIDE = dict(hairline_fn=HL_CLUMP_SIDE, shell_thick=0.005, shell_res=28, clumps=CLUMPS_SIDE, budget=4900,
                        fuse=True)

# ------------------------------------------------------------------------------ Q74/Q79 clumped: low twintails ----
TWIN_TIE = {1: (2.30, -0.50), -1: (-2.30, -0.50)}   # low, behind the ears
HL_CLUMP_TWIN = make_hairline(
    [(0.0, 0.870), (0.50, 0.864), (0.80, 0.838), (1.05, 0.795), (1.22, 0.750), (1.42, 0.800), (1.62, 0.790),
     (1.95, 0.690), (2.40, 0.650), (math.pi, 0.638)], [])


def _twin_tails():
    """Q74: 2 plump TEARDROP low twin-tails hanging behind the ears (3 clumps each, gently curved tips)."""
    import body as B
    import common as C_
    fh = B.group_sdf(B.build_parts()["head"])
    out = []
    for sd in (1, -1):
        az, el = TWIN_TIE[sd]
        d = np.array([math.sin(az) * math.cos(el), math.sin(el), math.cos(az) * math.cos(el)])
        r = C_.surface_along(fh, B.HEAD_C, d[None])[0]
        t0 = B.HEAD_C + d * (r + 0.012)
        side = np.array([sd * 1.0, 0.0, 0.0])
        for dx, L, tipx, w, g in ((0.000, 0.175, 0.016, 0.046, 2), (-0.012, 0.150, -0.012, 0.038, 1),
                                  (0.012, 0.146, 0.024, 0.036, 1)):     # plump teardrops to ~chin level
            p0 = t0
            p1 = t0 + np.array([0.0, -L * 0.40, -0.018]) + side * (0.010 + dx)
            p2 = t0 + np.array([0.0, -L * 0.78, -0.016]) + side * (0.016 + dx)
            p3 = t0 + np.array([0.0, -L, -0.008]) + side * (0.014 + dx + tipx)
            out.append(([p0, p1, p2, p3], w, g))
    return out


TWIN_TAILS = _twin_tails()

CLUMPS_TWIN = [
    # side-swept bangs framing the forehead, clearance around the ears
    _c([(0.75, 1.32, 0.004), (0.35, 1.02, 0.010), (0.05, 0.50, 0.008)], 0.080, grooves=2),
    _c([(0.35, 1.30, 0.004), (-0.10, 1.02, 0.011), (-0.42, 0.52, 0.008)], 0.082, grooves=3),
    _c([(-0.10, 1.28, 0.004), (-0.55, 0.98, 0.010), (-0.85, 0.50, 0.008)], 0.072, grooves=2),
    _c([(0.92, 1.18, 0.004), (1.00, 0.60, 0.010), (1.05, 0.10, 0.008)], 0.060, grooves=1, mirror=True),
    # back centre parting: each half combed down into its tie
    _c([(3.10, 1.40, 0.004), (2.70, 0.80, 0.010), (2.45, 0.05, 0.008), (TWIN_TIE[1][0], TWIN_TIE[1][1] + 0.06, 0.006)],
       0.100, grooves=2, mirror=True),
    _c([(1.45, 1.25, 0.004), (1.90, 0.55, 0.010), (2.15, -0.20, 0.008), (TWIN_TIE[1][0] - 0.03, TWIN_TIE[1][1] + 0.05, 0.006)],
       0.085, grooves=2, mirror=True),
    _c([(3.14, 0.85, 0.004), (2.85, 0.15, 0.008), (TWIN_TIE[1][0] + 0.05, TWIN_TIE[1][1], 0.006)], 0.090, grooves=2,
       mirror=True),
    # nape coverage between the ties: flat tapered clumps down to the neck (no bare scalp)
    *[dict(_c([(a0, 0.20, 0.003), (a0, -0.35, 0.003), (a0 + da, -0.78, 0.002)], w, th=0.22, grooves=1), taper=True)
      for a0, da, w in ((2.70, -0.05, 0.080), (3.1416, 0.0, 0.090), (3.58, 0.05, 0.080))],
    *[dict(world=w, w=ww, th=0.75, grooves=g, gdepth=0.22, flick=0.0, mirror=False, pinch=0.38, point=True) for w, ww, g in TWIN_TAILS],
]


def twin_accessories(f_head, center, hair, mats):
    """Smooth beaded ties (Q74): fat ring of 8 beads around each tail root."""
    out = []
    for sd, nm in ((1, "L"), (-1, "R")):
        az, el = TWIN_TIE[sd]
        c, n = _surf(f_head, center, az, el, 0.014)
        c = c + np.array([0.0, -0.012, -0.010])
        out += [(b, ("nohat", "hat")) for b in bead_tie(f"tie_{nm}", c, np.array([0.0, -0.05, -0.02]), 0.0210,
                                                     mats["detail"], beads=8, r=0.0080)]   # tight touching ring   # outside the fuller root
    return out


STYLE_CLUMP_TWIN = dict(hairline_fn=HL_CLUMP_TWIN, shell_thick=0.005, shell_res=28, clumps=CLUMPS_TWIN, budget=2950,
                        fuse=True, accessories=twin_accessories)

def _joints(path):
    P = np.asarray(path, float)
    seg = np.linalg.norm(np.diff(P, axis=0), axis=1)
    cs = np.concatenate([[0], np.cumsum(seg)])
    return [np.array([np.interp(f * cs[-1], cs, P[:, i]) for i in range(3)]) for f in (0.0, 0.45, 0.85)]


STYLE_CLUMP_PIG["chains"] = {"Hair_TailL": _joints(PIG_TAILS[0][0]), "Hair_TailR": _joints(PIG_TAILS[4][0])}
STYLE_CLUMP_TWIN["chains"] = {"Hair_TailL": _joints(TWIN_TAILS[0][0]), "Hair_TailR": _joints(TWIN_TAILS[3][0])}
STYLE_CLUMP_PONY["chains"] = {"Hair_Pony": _joints(PONY_TAIL[0][0])}

STYLES2 = {"clump_side": STYLE_CLUMP_SIDE, "clump_twin": STYLE_CLUMP_TWIN, "clump_pig": STYLE_CLUMP_PIG, "clump_pony": STYLE_CLUMP_PONY, "clump_textured": STYLE_CLUMP_TEX, "short_textured": STYLE_TEXTURED, "short_pigtails": STYLE_PIGTAILS}
