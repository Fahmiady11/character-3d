"""Pilot clay-toy parts. Each builder creates objects in the current (empty) scene and
returns them. All coordinates are three.js character space at the default rig (see clay.py).

Registry: PARTS = [(slot, id, label, builder)]; build_parts.py exports public/parts/<slot>/<id>.glb.
"""
import math

from mathutils import Vector
from mathutils.bvhtree import BVHTree

import clay
from clay import D, bone_pos, capsule, lathe, make_obj, merge_geo, metaball_mesh, mirror_x, ring, superellipsoid

V = Vector
SIDES = (("Left", 1), ("Right", -1))

# ----------------------------------------------------------- shared shapes ----

HEAD_BASE = bone_pos("Head")
HEAD_C = HEAD_BASE + V((0, D["headHeight"] / 2, 0))
HEAD_R = V((D["headWidth"] / 2, D["headHeight"] / 2, D["headDepth"] / 2))

# Body torso cross-section half-extents (rx, rz) by height y, at default dims.
_TW, _TD = D["torsoWidth"] / 2, D["torsoDepth"] / 2
_HIPS_Y = bone_pos("Hips").y
_NECK_Y = bone_pos("Neck").y
# (y relative: 0 = hips bone, 1 = neck bone) -> (rx factor, rz factor)
_TORSO_CTRL = [
    (-0.18, 0.00, 0.00), (-0.165, 0.48, 0.50), (-0.13, 0.74, 0.78), (-0.07, 0.90, 0.92),
    (0.06, 0.985, 0.98), (0.25, 0.965, 0.965), (0.45, 0.955, 0.965), (0.65, 0.975, 0.99),
    (0.78, 0.94, 0.96), (0.88, 0.86, 0.90), (0.95, 0.74, 0.80), (1.00, 0.58, 0.62),
    (1.03, 0.32, 0.36), (1.045, 0.0, 0.0),
]
TORSO_N = 2.7  # superellipse exponent: rounded-blocky


def _lerp_ctrl(ctrl, t):
    if t <= ctrl[0][0]:
        return ctrl[0][1:]
    for (t0, a0, b0), (t1, a1, b1) in zip(ctrl, ctrl[1:]):
        if t <= t1:
            k = (t - t0) / (t1 - t0)
            k = k * k * (3 - 2 * k)  # smoothstep between control points
            return a0 + (a1 - a0) * k, b0 + (b1 - b0) * k
    return ctrl[-1][1:]


def torso_t(y):
    return (y - _HIPS_Y) / (_NECK_Y - _HIPS_Y)


def torso_y(t):
    return _HIPS_Y + t * (_NECK_Y - _HIPS_Y)


def torso_r(y, grow=0.0):
    a, b = _lerp_ctrl(_TORSO_CTRL, torso_t(y))
    return a * _TW + (grow if a > 0 else 0), b * _TD + (grow if b > 0 else 0)


def torso_lathe(y0, y1, grow=0.0, rings=18, segs=28, cap0=True, cap1=True, flare0=0.0):
    prof = []
    for i in range(rings + 1):
        y = y0 + (y1 - y0) * i / rings
        rx, rz = torso_r(y, grow)
        f = flare0 * (1 - i / rings) ** 2
        prof.append(((y - y0) / (y1 - y0), max(rx + f, 1e-4), max(rz + f, 1e-4)))
    return lathe(V((0, y0, 0)), V((0, y1, 0)), prof, segs=segs, n=TORSO_N, cap0=cap0, cap1=cap1,
                 frame=(V((1, 0, 0)), V((0, 0, 1))))


def arm_axis(side, sign):
    a = bone_pos(f"{side}Arm")
    f = bone_pos(f"{side}ForeArm")
    h = bone_pos(f"{side}Hand")
    return a, f, h


R_UP = D["limbRadius"]           # upper arm radius
R_FORE = D["limbRadius"] * 0.9
R_THIGH = D["limbRadius"] * 1.14  # legs keep their round-2 thickness (limbRadius was raised for arms)
R_SHIN = D["limbRadius"] * 0.99


# --------------------------------------------------------------------- head ----

def _head_geo():
    def warp(v, t):
        # fuller cheeks / slightly narrower chin, flatter crown
        k = 1.0
        if t < 0:
            k = 1 - 0.10 * t * t
        v.x = HEAD_C.x + (v.x - HEAD_C.x) * k
        v.z = HEAD_C.z + (v.z - HEAD_C.z) * (1 - 0.04 * t * t)
    return superellipsoid(HEAD_C, HEAD_R, n_h=HEAD_NH, n_v=HEAD_NV, segs=40, rings=26, warp=warp)


def _head_variant_delta(variant, d):
    """Radial offset (m) from the round clay head along unit direction d (from HEAD_C).
    Shapes differ mostly in the jaw / cheeks / chin; inside the hair envelope the offset is
    clamped so every clay hair fits every clay head (see _clamp_to_hair_envelope)."""
    el = math.degrees(math.asin(max(-1.0, min(1.0, d.y))))
    az = math.degrees(math.atan2(d.x, d.z))
    lower = _smoothstep(0.1, -0.55, d.y)
    if variant == "square":
        # boxy jaw: horizontal superellipse n=4.5 vs the round head's n, faded out towards the
        # chin pole (cos el) so the bottom stays one smooth rounded plane
        th = math.radians(az)
        c, s_ = abs(math.cos(th)), abs(math.sin(th))
        r_box = (c ** 4.5 + s_ ** 4.5) ** (-1 / 4.5)
        r_rnd = (c ** HEAD_NH + s_ ** HEAD_NH) ** (-1 / HEAD_NH)
        ce = math.cos(math.radians(el))
        return 0.11 * (r_box / r_rnd - 1) * lower * ce + 0.006 * _smoothstep(-0.55, -0.9, d.y) \
            - 0.004 * _smoothstep(0.5, 0.9, d.y)
    if variant == "egg":
        return -0.013 * _smoothstep(0.15, 0.9, d.y) + 0.013 * _smoothstep(-0.15, -0.8, d.y)
    if variant == "bean":
        cheek = math.exp(-((el + 24) / 16) ** 2) * _smoothstep(18, 48, abs(az)) * (1 - _smoothstep(110, 140, abs(az)))
        return 0.018 * cheek - 0.007 * _smoothstep(0.3, 0.85, d.y)
    return 0.0


def _clamp_to_hair_envelope(delta, d):
    """Hair contract: above the hairline a head may shrink (hair covers it) but grow at most
    6 mm (hair caps sit >= 13 mm above the round head); in the side/back lock band just below
    the hairline it must stay within +-6 mm (the cap dips 12 mm inside the round head there).
    The face / jaw region is free."""
    el = math.degrees(math.asin(max(-1.0, min(1.0, d.y))))
    az = math.degrees(math.atan2(d.x, d.z))
    above = _smoothstep(-6.0, 4.0, el - _hairline_el(az))
    locks = _smoothstep(55.0, 75.0, abs(az)) * _smoothstep(-34.0, -20.0, el)
    band = max(above, locks)
    lo = -0.02 if above > 0.5 else -0.006
    clamped = max(lo, min(0.006, delta))
    return clamped * band + delta * (1 - band)


def _head_geo_variant(variant):
    hv, hf = _head_geo()
    if variant != "round":
        for v in hv:
            d = (v - HEAD_C)
            if d.length < 1e-9:
                continue
            d = d.normalized()
            v += d * _clamp_to_hair_envelope(_head_variant_delta(variant, d), d)
    return hv, hf


def build_head(variant="round"):
    hv, hf = _head_geo_variant(variant)
    head = make_obj("head", hv, hf, "skin", bone="Head")
    objs = [head]
    bvh = BVHTree.FromPolygons([tuple(v) for v in hv], hf)
    # ears: C-shaped ovals on the sides, placed on this head's surface
    for side, s in SIDES:
        ey, ez = HEAD_C.y - 0.035, -0.012
        hit = bvh.ray_cast(V((s * 1.0, ey, ez)), V((-s, 0, 0)))[0]
        ex = (hit.x if hit else s * HEAD_R.x) - s * 0.008
        ev, ef = superellipsoid(V((ex, ey, ez)), V((0.03, 0.042, 0.032)), segs=16, rings=12)
        for v in ev:
            dy, dz = (v.y - ey) / 0.042, (v.z - ez) / 0.032
            r = math.hypot(dy, dz + 0.25)
            if s * (v.x - ex) > 0.006 and r < 0.75:
                v.x -= s * 0.016 * (1 - (r / 0.75) ** 2)
        objs.append(make_obj(f"ear_{side}", ev, ef, "skin", bone="Head"))
    # nose: small soft button between eyes and mouth (atlas: eyes v=0.49, mouth v=0.715)
    plate = facePlateSize()
    cy = HEAD_BASE.y + clay.RIG["facePlate"]["centerY"]
    ny = cy + plate * (0.5 - 0.61)
    hit = bvh.ray_cast(V((0, ny, 1)), V((0, 0, -1)))[0]
    nz = hit.z if hit else HEAD_R.z
    nv, nf = superellipsoid(V((0, ny, nz - 0.002)), V((0.019, 0.014, 0.014)), segs=14, rings=8)
    objs.append(make_obj("nose", nv, nf, "skin", bone="Head"))
    # face plate: same square placement/size for every clay head, conforming to this head's front
    objs.append(face_plate(bvh, cy, plate))
    return objs


def build_head_round():
    return build_head("round")


def facePlateSize():
    # == src/parts/body/common.ts clayFacePlate(dims).side (via rig.json)
    return clay.RIG["facePlate"]["side"]


def _unused_old_plate():
    return min(D["headWidth"], D["headHeight"]) * 0.7


def face_plate(bvh, cy, side, n=12, offset=0.0015):
    verts, faces = [], []
    for i in range(n + 1):
        for j in range(n + 1):
            x = -side / 2 + side * j / n
            y = cy - side / 2 + side * i / n
            hit = bvh.ray_cast(V((x, y, 1)), V((0, 0, -1)))
            if hit[0] is not None:
                p, nrm = hit[0], hit[1]
            else:
                p, nrm = bvh.find_nearest(V((x, y, HEAD_R.z)))[:2]
            verts.append(p + nrm.normalized() * offset)
    for i in range(n):
        for j in range(n):
            a = i * (n + 1) + j
            faces.append((a, a + 1, a + n + 2, a + n + 1))
    return make_obj("face", verts, faces, "face", bone="Head", fix_normals=False)


# --------------------------------------------------------------------- hair ----

def _surf(az, el, lift=0.0):
    """Point on the head ellipsoid (az 0 = front, +az towards character's left; el = elevation)."""
    ce = math.cos(el)
    d = V((math.sin(az) * ce, math.sin(el), math.cos(az) * ce))
    return V((HEAD_C.x + d.x * (HEAD_R.x + lift), HEAD_C.y + d.y * (HEAD_R.y + lift), HEAD_C.z + d.z * (HEAD_R.z + lift))), d


MB_K = 1 / 0.574  # metaball ELLIPSOID surface radius ~= 0.574 * size (stiffness 2, threshold 0.6)


def _sph(az, el, lift):
    return _surf(math.radians(az), math.radians(el), lift)


def _lock_geo(a0, e0, a1, e1, width, thick, lift0=0.02, lift1=0.012, rings=9, segs=12, curl=0.0,
              tip=0.55, taper_pow=2.6, swell=0.25):
    """Chunky hair lock swept over the head from (az0, el0) to (az1, el1) degrees: root buried in
    the cap, full body, blunt rounded tip (tip = width factor at the end). curl > 0 tucks the tip
    in towards the head, curl < 0 flicks it outwards."""
    pts, nrms, ws, ts = [], [], [], []
    for k in range(rings + 1):
        t = k / rings
        # root: thin and sunk into the cap so each lock rises smoothly out of it (no blunt start)
        ramp = 0.3 + 0.7 * _smoothstep(0.0, 0.32, t)
        lift = lift0 + (lift1 - lift0) * t - curl * t ** 3 - thick * 0.35 * (1 - _smoothstep(0.0, 0.32, t))
        p, nrm = _sph(a0 + (a1 - a0) * t, e0 + (e1 - e0) * t, lift)
        pts.append(p)
        nrms.append(nrm)
        body = 1 + swell * math.sin(math.pi * min(1.0, t * 1.4))
        f = (1 - (1 - tip) * t ** taper_pow) * body / (1 + swell)
        ws.append(width * max(f, 0.05) * ramp)
        ts.append(thick * (0.55 + 0.45 * f) * ramp)
    return clay.sweep(pts, nrms, ws, ts, segs=segs, tip_len=0.55)


def _smoothstep(e0, e1, x):
    t = min(1.0, max(0.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def _hairline_el(az_deg):
    """Hairline elevation (deg) by azimuth: forehead high, dips past the ears to the nape."""
    a = abs(((az_deg + 180) % 360) - 180)
    pts = [(0, 30), (45, 26), (70, 12), (88, -2), (110, -26), (140, -36), (180, -40)]
    for (a0, e0), (a1, e1) in zip(pts, pts[1:]):
        if a <= a1:
            k = _smoothstep(0, 1, (a - a0) / (a1 - a0))
            return e0 + (e1 - e0) * k
    return pts[-1][1]


HEAD_NH, HEAD_NV = 2.25, 2.35


def _head_surface(d):
    """Exact (analytic) point on the head superellipsoid along unit direction d from HEAD_C,
    including the cheek/chin warp of _head_geo. Smooth, unlike ray-casting the faceted mesh."""
    gx = abs(d.x / HEAD_R.x) ** HEAD_NH + abs(d.z / HEAD_R.z) ** HEAD_NH
    g = gx ** (HEAD_NV / HEAD_NH) + abs(d.y / HEAD_R.y) ** HEAD_NV
    p = d * g ** (-1.0 / HEAD_NV)
    t = p.y / HEAD_R.y
    kx = 1 - 0.10 * t * t if t < 0 else 1.0
    return HEAD_C + V((p.x * kx, p.y, p.z * (1 - 0.04 * t * t)))


def _hair_cap(segs=48, rings=30, el_min=-46.0):
    """Smooth analytic hair cap: a shell over the real head surface (ray-cast from the head
    centre), thicker on top for volume. Below the hairline the shell dips just inside the
    head, so the visible hairline is a smooth curve with no open edges or decimation noise."""
    verts, faces = [], []
    for i in range(rings + 1):
        el = el_min + (90.0 - el_min) * i / rings
        if i == rings:
            el = 89.9
        for j in range(segs):
            az = 360.0 * j / segs
            ce, se = math.cos(math.radians(el)), math.sin(math.radians(el))
            d = V((math.sin(math.radians(az)) * ce, se, math.cos(math.radians(az)) * ce)).normalized()
            surf = _head_surface(d)
            w = _smoothstep(-7.0, 7.0, el - _hairline_el(az))
            off_hair = 0.013 + 0.022 * max(0.0, se) ** 1.5 + 0.004 * max(0.0, -d.z)
            off = -0.012 + (off_hair + 0.012) * w
            verts.append(surf + d * off)
    for i in range(rings):
        for j in range(segs):
            j1 = (j + 1) % segs
            a0, a1 = i * segs + j, i * segs + j1
            b0, b1 = (i + 1) * segs + j, (i + 1) * segs + j1
            faces.append((a0, a1, b1, b0))
    # close the crown and the (hidden, inside-the-head) bottom with poles -> closed, watertight cap
    ring_top = verts[rings * segs:(rings + 1) * segs]
    top = len(verts)
    verts.append(V((sum(v.x for v in ring_top) / segs, max(v.y for v in ring_top) + 0.0005, sum(v.z for v in ring_top) / segs)))
    last = rings * segs
    for j in range(segs):
        faces.append((last + j, last + (j + 1) % segs, top))
    ring_bot = verts[:segs]
    bot = len(verts)
    verts.append(V((sum(v.x for v in ring_bot) / segs, min(v.y for v in ring_bot), sum(v.z for v in ring_bot) / segs)))
    for j in range(segs):
        faces.append(((j + 1) % segs, j, bot))
    return verts, faces


def build_hair_short():
    cv, cf = _hair_cap()
    cap = make_obj("hair", cv, cf, "hair", socket="head-top")

    L = []
    # back & nape: three broad locks, tips flick out a little
    for az in (140, 180, 220):
        L.append(_lock_geo(az, 34, az + 3, -26, 0.1, 0.062, lift0=0.004, lift1=0.012, curl=-0.01))
    # sides over the top of the ears
    for s in (1, -1):
        L.append(_lock_geo(s * 72, 40, s * 80, -4, 0.085, 0.054, lift0=0.006, lift1=0.012, curl=0.004))
        L.append(_lock_geo(s * 104, 40, s * 108, -14, 0.09, 0.056, lift0=0.006, lift1=0.012, curl=-0.006))
    # fringe from a side part (character's left) sweeping across the forehead
    L.append(_lock_geo(62, 70, 72, 30, 0.095, 0.06, lift0=0.016, lift1=0.02, curl=0.01))
    for a0, e0, a1, e1, w in ((40, 74, 4, 31, 0.115), (28, 76, -32, 29, 0.115), (14, 74, -66, 31, 0.105),
                              (2, 68, -92, 26, 0.095)):
        L.append(_lock_geo(a0, e0, a1, e1, w, 0.07, lift0=0.02, lift1=0.022, curl=0.016, tip=0.62))
    lv, lf = merge_geo(*L)
    return [cap, make_obj("hair_locks", lv, lf, "hair", socket="head-top")]


def _roll(dirv, n):
    """Roll so the clump's thin axis (local Z) points along the head normal."""
    import mathutils
    q = clay.bl_quat_from_dir(dirv)
    local_z = q @ V((0, 0, 1))
    target = clay.to_bl(n)
    axis = clay.to_bl(dirv).normalized()
    # project onto plane perpendicular to the long axis
    lz = (local_z - axis * local_z.dot(axis)).normalized()
    tg = (target - axis * target.dot(axis)).normalized()
    ang = lz.angle(tg) if lz.length and tg.length else 0.0
    if axis.dot(lz.cross(tg)) < 0:
        ang = -ang
    return ang


# -------------------------------------------------------------------- torso ----

def build_torso():
    pelvis_v, pelvis_f = torso_lathe(torso_y(-0.18), torso_y(0.42), rings=7, segs=16)
    chest_v, chest_f = torso_lathe(torso_y(0.30), torso_y(1.045), rings=10, segs=16)
    nv, nf = capsule_geo(V((0, _NECK_Y - 0.02, 0)), V((0, bone_pos("Head").y + 0.03, 0)), 0.042, 0.04)
    return [
        make_obj("torso_pelvis", pelvis_v, pelvis_f, "skin", bone="Hips"),
        make_obj("torso_chest", chest_v, chest_f, "skin", bone="Spine1"),
        make_obj("torso_neck", nv, nf, "skin", bone="Neck"),
    ]


def capsule_geo(p0, p1, r0, r1, segs=18, rings=4, depth=1.0):
    """Tapered capsule whose end domes are CENTRED ON p0/p1. Put p0/p1 on joints: a dome centred
    on a joint looks the same at any rotation, and two capsules with the same radius at a shared
    joint form one seamless surface (no shoulder hump, no knee ring)."""
    length = (p1 - p0).length
    prof = [(t, r, r * depth) for t, r in clay.rounded_profile(length, r0, r1, rings)]
    return lathe(p0, p1, prof, segs=segs)


# --------------------------------------------------------------------- arms ----

def build_arms():
    objs = []
    for side, s in SIDES:
        a, f, h = arm_axis(side, s)
        uv, uf = capsule_geo(a, f, R_UP, R_FORE)
        fv, ff = capsule_geo(f, h, R_FORE, R_FORE * 0.9)
        objs.append(make_obj(f"arm_upper_{side}", uv, uf, "skin", bone=f"{side}Arm"))
        objs.append(make_obj(f"arm_fore_{side}", fv, ff, "skin", bone=f"{side}ForeArm"))
    return objs


# -------------------------------------------------------------------- hands ----


def build_hands_mitten():
    objs = []
    hs = D["handSize"]
    for side, s in SIDES:
        h = bone_pos(f"{side}Hand")
        # mitten: soft paddle extending outward from the wrist, palm facing down in T-pose
        c = h + V((s * hs * 0.5, -0.002, 0.0))

        def warp(v, t, c=c, s=s):
            # taper towards the wrist, fuller knuckles
            k = (v.x - c.x) * s / (hs * 0.5)  # -1 wrist .. +1 tip
            w = 1 - 0.18 * max(0.0, -k) ** 2
            v.z = c.z + (v.z - c.z) * w
            v.y = c.y + (v.y - c.y) * (1 - 0.12 * max(0.0, -k))

        mv, mf = superellipsoid(c, V((hs * 0.52, hs * 0.30, hs * 0.44)), n_h=2.3, n_v=2.2, segs=18, rings=10)
        for v in mv:
            warp(v, 0)
        # thumb: chunky nub pointing forward (+Z) and slightly out
        t0 = h + V((s * hs * 0.30, -0.004, hs * 0.22))
        t1 = h + V((s * hs * 0.58, -0.002, hs * 0.62))
        tv, tf = capsule_geo(t0, t1, hs * 0.16, hs * 0.145, segs=12, rings=4)
        objs.append(make_obj(f"hand_{side}", mv, mf, "skin", bone=f"{side}Hand"))
        objs.append(make_obj(f"thumb_{side}", tv, tf, "skin", bone=f"{side}Hand"))
    return objs


# --------------------------------------------------------------------- legs ----

def build_legs():
    objs = []
    for side, s in SIDES:
        up = bone_pos(f"{side}UpLeg")
        knee = bone_pos(f"{side}Leg")
        ankle = bone_pos(f"{side}Foot")
        tv, tf = capsule_geo(up, knee, R_THIGH, R_SHIN, segs=10, rings=3)  # hidden by pants
        sv, sf = capsule_geo(knee, ankle, R_SHIN, R_SHIN * 0.9, segs=10, rings=3)
        objs.append(make_obj(f"leg_upper_{side}", tv, tf, "skin", bone=f"{side}UpLeg"))
        objs.append(make_obj(f"leg_lower_{side}", sv, sf, "skin", bone=f"{side}Leg"))
    return objs


# --------------------------------------------------------------------- feet ----

def foot_geo(side, s, grow=0.0, n_h=2.5, segs=16, rings=10):
    a = bone_pos(f"{side}Foot")
    fl, fw = D["footLength"], D["footWidth"]
    c = V((a.x, (a.y + 0.012) / 2 + 0.006, a.z + fl * 0.22))
    r = V((fw / 2 + grow, (a.y + 0.012) / 2 + grow * 0.6, fl / 2 + grow))

    def warp(v, t, c=c, r=r):
        k = (v.z - c.z) / r.z  # -1 heel .. +1 toe
        # toe rounder & lower, heel higher
        v.y = c.y + (v.y - c.y) * (1 - 0.25 * max(0.0, k) ** 2)
        v.x = c.x + (v.x - c.x) * (1 + 0.06 * k)
        v.y = max(v.y, 0.0 + grow * 0.2)

    return superellipsoid(c, r, n_h=n_h, n_v=2.4, segs=segs, rings=rings, warp=warp)


def build_feet():
    objs = []
    for side, s in SIDES:
        v, f = foot_geo(side, s)
        objs.append(make_obj(f"foot_{side}", v, f, "skin", bone=f"{side}Foot"))
    return objs


# ---------------------------------------------------------------- clothing ----

SHIRT_GROW = 0.011
PANTS_GROW = 0.007


def _open_tube(p0, p1, r0, r1, segs=20, rings=6, dome0=True, depth=1.0, dome_k=1.0, dome1=False):
    """Clothing tube p0->p1: optional joint-centred dome at p0 (hidden inside the body / the
    previous tube), open at p1 (finished by a cuff ring)."""
    length = (p1 - p0).length
    prof = []
    if dome0:
        rd = r0 * dome_k
        for k in range(rings, -1 if dome_k < 1 else 0, -1):
            ang = (math.pi / 2) * k / rings
            prof.append((-math.sin(ang) * rd / length, rd * math.cos(ang) + 1e-5, (rd * math.cos(ang) + 1e-5) * depth))
    for k in range(rings + 1):
        t = k / rings
        r = r0 + (r1 - r0) * t
        prof.append((t, r, r * depth))
    if dome1:
        rd = r1 * dome_k
        for k in range(0 if dome_k < 1 else 1, rings + 1):
            ang = (math.pi / 2) * k / rings
            prof.append((1 + math.sin(ang) * rd / length, rd * math.cos(ang) + 1e-5, (rd * math.cos(ang) + 1e-5) * depth))
    return lathe(p0, p1, prof, segs=segs, cap0=dome0, cap1=dome1)


def build_top_tshirt():
    y_hem = torso_y(-0.1)
    y_top = torso_y(1.03)
    # body: covers to the hips with a slight bell at the hem
    sv, sf = torso_lathe(y_hem, y_top, grow=SHIRT_GROW, rings=15, segs=26, cap0=False, cap1=False, flare0=0.016)
    objs = [make_obj("tshirt_body", sv, sf, "main", bone="Spine1")]
    # collar band hiding the neck
    cy = y_top - 0.002
    rx, rz = torso_r(cy, SHIRT_GROW)
    cv, cf = ring(V((0, cy + 0.006, 0)), V((0, 1, 0)), max(rx, 0.05) + 0.004, max(rz, 0.045) + 0.004, 0.011, segs=28,
                  tube_segs=8, frame=(V((1, 0, 0)), V((0, 0, 1))), tube_scale=(1.5, 0.9))
    objs.append(make_obj("tshirt_collar", cv, cf, "accent", bone="Spine1"))
    # hem band (thickness)
    hx, hz = torso_r(y_hem, SHIRT_GROW + 0.016 + 0.002)
    hv, hf = ring(V((0, y_hem + 0.004, 0)), V((0, 1, 0)), hx, hz, 0.0065, segs=32, tube_segs=6, n=TORSO_N,
                  frame=(V((1, 0, 0)), V((0, 0, 1))), tube_scale=(1.3, 0.8))
    objs.append(make_obj("tshirt_hem", hv, hf, "main", bone="Spine1"))
    # short tube sleeves: dome centred on the shoulder joint (no hump when the arm swings), cuff at the end
    for side, s in SIDES:
        a, f, _ = arm_axis(side, s)
        x1 = V((a.x + s * D["upperArm"] * 0.62, a.y, a.z))
        r0 = R_UP + SHIRT_GROW + 0.002
        r1 = R_UP * 0.97 + SHIRT_GROW + 0.004
        lv, lf = _open_tube(a, x1, r0, r1, segs=22)
        objs.append(make_obj(f"tshirt_sleeve_{side}", lv, lf, "main", bone=f"{side}Arm"))
        kv, kf = ring(x1, V((s, 0, 0)), r1 + 0.003, r1 + 0.003, 0.0075, segs=22, tube_segs=8, tube_scale=(1.5, 0.9))
        objs.append(make_obj(f"tshirt_cuff_{side}", kv, kf, "accent", bone=f"{side}Arm"))
    return objs


def build_bottom_pants():
    y_waist = torso_y(0.22)  # well under the shirt hem
    pv, pf = torso_lathe(torso_y(-0.185), y_waist, grow=PANTS_GROW, rings=9, segs=24, cap0=True, cap1=False)
    objs = [make_obj("pants_hips", pv, pf, "main", bone="Hips")]
    wx, wz = torso_r(y_waist, PANTS_GROW)
    wv, wf = ring(V((0, y_waist, 0)), V((0, 1, 0)), wx, wz, 0.006, segs=30, tube_segs=6, n=TORSO_N,
                  frame=(V((1, 0, 0)), V((0, 0, 1))), tube_scale=(1.4, 0.7))
    objs.append(make_obj("pants_waistband", wv, wf, "accent", bone="Hips"))
    for side, s in SIDES:
        up = bone_pos(f"{side}UpLeg")
        knee = bone_pos(f"{side}Leg")
        ankle = bone_pos(f"{side}Foot")
        g = PANTS_GROW
        r_top, r_knee, r_bot = R_THIGH + g + 0.004, R_THIGH + g - 0.001, R_THIGH + g - 0.002
        # thigh: dome at the hip joint, CLOSED dome at the knee (same radius as the shin tube's knee
        # dome) -> one continuous straight leg, a clean ball joint when bent
        # thigh tube open at the knee + a separate joint ball: the open rims of the thigh and shin
        # tubes meet at the same radius (one continuous straight leg, no step to smear the normals)
        tv, tf = _open_tube(up, knee, r_top, r_knee, segs=18, rings=4)
        bv, bf = superellipsoid(knee, V((r_knee * 0.96,) * 3), segs=12, rings=6)
        objs.append(make_obj(f"pants_upper_{side}", *merge_geo((tv, tf), (bv, bf)), "main", bone=f"{side}UpLeg"))
        bot = ankle + V((0, 0.027, 0))  # cuff sits just above (overlapping) the shoe collar
        sv, sf = _open_tube(knee, bot, r_knee, r_bot, segs=18, rings=4, dome0=False)
        objs.append(make_obj(f"pants_lower_{side}", sv, sf, "main", bone=f"{side}Leg"))
        cv, cf = ring(bot, V((0, 1, 0)), r_bot + 0.002, r_bot + 0.002, 0.0075, segs=22, tube_segs=6,
                      tube_scale=(1.5, 0.8))
        objs.append(make_obj(f"pants_cuff_{side}", cv, cf, "accent", bone=f"{side}Leg"))
    return objs



def build_shoes_sneakers():
    """Chunky clay sneakers: thick white sole wrapping a little up the sides, a rounded toe box
    standing clearly above the sole, an ankle collar and a soft lace bump on the instep."""
    objs = []
    fl, fw = D["footLength"], D["footWidth"]
    sole_h = 0.026
    for side, s in SIDES:
        a = bone_pos(f"{side}Foot")
        cz = a.z + fl * 0.2
        # sole: flat-bottomed rounded slab; rim lifted slightly at toe and heel (toe spring)
        sr = V((fw / 2 + 0.013, sole_h / 2, fl / 2 + 0.016))

        def sole_warp(v, t, cz=cz, sr=sr):
            k = (v.z - cz) / sr.z
            if t > 0:
                v.y += 0.004 * k * k
            v.y = max(v.y, 0.0)

        sv, sf = superellipsoid(V((a.x, sole_h / 2, cz)), sr, n_h=2.5, n_v=3.6, segs=24, rings=8, warp=sole_warp)
        objs.append(make_obj(f"sneaker_sole_{side}", sv, sf, "detail", bone=f"{side}Foot"))
        # upper: rounded shell sitting in the sole; high at the heel/ankle, rounded toe box in front
        ur = V((fw / 2 + 0.008, 0.032, fl / 2 + 0.011))
        uc = V((a.x, sole_h - 0.004 + ur.y * 0.7, cz + 0.002))

        def upper_warp(v, t, uc=uc, ur=ur, s=s):
            k = (v.z - uc.z) / ur.z  # -1 heel .. +1 toe
            # toe box: lower and rounder towards the front, still well above the sole
            top = 1 - 0.22 * max(0.0, k) ** 1.5
            if v.y > uc.y:
                v.y = uc.y + (v.y - uc.y) * top
            v.y = max(v.y, sole_h - 0.006)
            v.x = uc.x + (v.x - uc.x) * (1 + 0.05 * k)

        uv, uf = superellipsoid(uc, ur, n_h=2.4, n_v=2.3, segs=22, rings=12, warp=upper_warp)
        objs.append(make_obj(f"sneaker_upper_{side}", uv, uf, "main", bone=f"{side}Foot"))
        # ankle collar (padded opening)
        cy = uc.y + ur.y * 0.85
        cv, cf = ring(V((a.x, cy, a.z - 0.006)), V((0, 1, 0)), R_SHIN + 0.009, R_SHIN + 0.011, 0.009,
                      segs=20, tube_segs=6, tube_scale=(1.0, 1.0))
        objs.append(make_obj(f"sneaker_collar_{side}", cv, cf, "accent", bone=f"{side}Foot"))
        # lace bump: soft tongue pad on the instep with two lace bars
        ubvh = BVHTree.FromPolygons([tuple(v) for v in uv], uf)

        def top_y(z, x=a.x):
            hit = ubvh.ray_cast(V((x, 1.0, z)), V((0, -1, 0)))[0]
            return hit.y if hit else uc.y + ur.y

        lz = a.z + 0.05
        ly = top_y(lz)
        tv, tf = superellipsoid(V((a.x, ly + 0.001, lz)), V((0.018, 0.008, 0.026)), segs=12, rings=6)
        bars = []
        for k in range(2):
            bz = lz - 0.011 + k * 0.02
            by = top_y(bz) + 0.007
            bars.append(capsule_geo(V((a.x - 0.015, by, bz)), V((a.x + 0.015, by, bz)), 0.0045, 0.0045, segs=8, rings=2))
        lv, lf = merge_geo((tv, tf), *bars)
        objs.append(make_obj(f"sneaker_laces_{side}", lv, lf, "detail", bone=f"{side}Foot"))
    return objs


PARTS = [
    ("head", "clay-round", "Round", build_head_round, "round"),
    ("head", "clay-square", "Square", lambda: build_head("square"), "square"),
    ("head", "clay-egg", "Egg", lambda: build_head("egg"), "egg"),
    ("head", "clay-bean", "Bean", lambda: build_head("bean"), "bean"),
    ("hair", "clay-short", "Clay short", build_hair_short, "short"),
    ("torso", "clay", "Clay", build_torso, "basic"),
    ("arms", "clay", "Clay", build_arms, "basic"),
    ("hands", "clay-mitten", "Clay mitten", build_hands_mitten, "mitten"),
    ("legs", "clay", "Clay", build_legs, "basic"),
    ("feet", "clay", "Clay", build_feet, "basic"),
    ("top", "clay-tshirt", "Clay T-shirt", build_top_tshirt, "tank"),
    ("bottom", "clay-pants", "Clay pants", build_bottom_pants, "pants"),
    ("shoes", "clay-sneakers", "Clay sneakers", build_shoes_sneakers, "sneakers"),
]
