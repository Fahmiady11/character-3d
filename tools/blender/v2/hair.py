"""v2 hair: a thin scalp cap (derived from the head surface above a hairline) + 10-16 cage-modelled locks.

Each lock is an 8-sided cage tube swept over the head surface (head-centred spherical path), flat-ish
cross-section (thin along the surface normal), widest near the root, tapering to a pointed, slightly lifted
tip; roots sink into the cap so they read fused. Catmull-Clark on top gives the rounded clay locks.

Hair envelope contract: everything that a hat may cover stays within HAT_INNER of the head surface after the
`hat` shape key (morph target) is applied; the shape key compresses lock volume under the hat crown.
"""
import math

import numpy as np

import common as C

from contract import HAT_INNER  # noqa: E402  (hat crown inner surface = head surface + this)
HAT_COMPRESS = 0.0145  # hair packed into the crown to within head surface + this (< HAT_INNER)


def dir_of(az, el):
    return np.array([math.sin(az) * math.cos(el), math.sin(el), math.cos(az) * math.cos(el)])


def hairline_y(P, center, hl=(0.858, 0.775, 0.672)):
    d = P - center
    az = np.abs(np.arctan2(d[:, 0], d[:, 2]))
    front = hl[0] - 0.016 * np.clip(az / 0.5, 0, 1)
    side = hl[1]
    back = hl[2]
    t1 = np.clip((az - 0.42) / 0.50, 0, 1)            # temples covered down to the sideburn
    t2 = np.clip((az - 1.75) / 0.9, 0, 1)
    return front * (1 - t1) + side * t1 * (1 - t2) + back * t2 * t1


def build_cap(body, f_head, center, mat, hl, lift=0.0, scale=1.0):
    from clothes import subset
    P = C.get_verts3(body)
    hl = hairline_y(P, center, hl)
    vm = (P[:, 1] > hl) & (P[:, 1] > 0.64)
    cap = subset(body, vm, "hair_cap", mat)
    from clothes import boundary_mask
    E = C.edges_np(cap)
    ring = boundary_mask(cap).astype(float)
    dist = np.where(ring > 0, 0, 9)
    for k in range(1, 4):   # topological distance from the hairline (0..3)
        nb = np.zeros(len(dist), bool)
        m = dist == k - 1
        np.logical_or.at(nb, E[:, 0], m[E[:, 1]])
        np.logical_or.at(nb, E[:, 1], m[E[:, 0]])
        dist = np.where(nb & (dist > k), k, dist)
    off = np.array([-0.0015, 0.0025, 0.0060, 0.008])[np.minimum(dist, 3)]   # edge sinks just under the skin: clean line
    off = np.where(dist > 0, off * scale, off)   # 1za.29: thinner shell (hair hugs the skull, locks carry relief)
    if lift:            # 1za.29 volume: the shell itself is a rounded dome standing `lift` off the scalp
        off = off + lift * np.array([0.0, 0.45, 0.8, 1.0])[np.minimum(dist, 3)]
    Pc = C.get_verts3(cap)
    # clean hairline: boundary verts slide onto the hairline curve (no stair-stepping from the face grid)
    bnd = dist == 0
    Pc[bnd, 1] = hairline_y(Pc[bnd], center, hl)
    Pc[bnd] = C.project(f_head, Pc[bnd], iters=15)
    for _ in range(3):
        avg, _ = C.neighbors_avg(Pc, E)
        Pc[dist == 1] = C.project(f_head, 0.5 * Pc[dist == 1] + 0.5 * avg[dist == 1], iters=10)
    Pc = Pc + C.normals(f_head, Pc) * off[:, None]
    C.set_verts3(cap, Pc)
    C.fix_normals(cap, outward_from=center)
    return cap


def build_shell(f_head, center, mat, hl_fn, thick=0.006, res=56):
    """1za.29 shell: a fine cube-sphere grid projected onto the scalp and cut by an explicit hairline curve
    y = hl_fn(az) (az: 0 front, +X = character's left). The curve carries the pointed lock ends (fringe points on
    the forehead, ear-top points, tapered nape points), so coverage never depends on thin locks surviving the
    remesh. Thickness ramps from just under the skin at the edge (clean lip) to `thick` three rings in."""
    import bmesh
    U, F = C.cube_sphere(res)
    r = C.surface_along(f_head, center, U)
    S = center + U * r[:, None]
    d = S - center
    az = np.arctan2(d[:, 0], d[:, 2])
    keep_v = S[:, 1] >= hl_fn(az)
    F = [f for f in F if all(keep_v[i] for i in f)]
    used = np.unique(np.concatenate([np.asarray(f) for f in F]))
    remap = -np.ones(len(U), int)
    remap[used] = np.arange(len(used))
    U2 = U[used]
    F2 = [[int(remap[i]) for i in f] for f in F]
    o = C.mesh_obj("hair_cap", S[used], F2, mat)
    from clothes import boundary_mask
    E = C.edges_np(o)
    bnd = boundary_mask(o)
    dist = np.where(bnd, 0, 9)
    for k in range(1, 4):
        nb = np.zeros(len(dist), bool)
        m = dist == k - 1
        np.logical_or.at(nb, E[:, 0], m[E[:, 1]])
        np.logical_or.at(nb, E[:, 1], m[E[:, 0]])
        dist = np.where(nb & (dist > k), k, dist)
    # boundary verts slide onto the curve exactly: bisection on the elevation along their own azimuth
    D = U2[bnd]
    a = np.arctan2(D[:, 0], D[:, 2])
    target = hl_fn(a)
    lo, hi = np.full(len(D), -1.4), np.full(len(D), 1.5)
    for _ in range(14):
        mid = 0.5 * (lo + hi)
        dd = np.column_stack([np.sin(a) * np.cos(mid), np.sin(mid), np.cos(a) * np.cos(mid)])
        y = (center + dd * C.surface_along(f_head, center, dd)[:, None])[:, 1]
        up = y < target
        lo = np.where(up, mid, lo)
        hi = np.where(up, hi, mid)
    dd = np.column_stack([np.sin(a) * np.cos(lo), np.sin(lo), np.cos(a) * np.cos(lo)])
    P = C.get_verts3(o)
    P[bnd] = center + dd * C.surface_along(f_head, center, dd)[:, None]
    for _ in range(4):                    # even out the ring next to the edge
        avg, _ = C.neighbors_avg(P, E)
        m1 = dist == 1
        P[m1] = C.project(f_head, 0.5 * P[m1] + 0.5 * avg[m1], iters=8)
    off = np.array([-0.0015, thick * 0.35, thick * 0.7, thick])[np.minimum(dist, 3)]
    P = P + C.normals(f_head, P) * off[:, None]
    C.set_verts3(o, P)
    C.fix_normals(o, outward_from=center)
    return o


# ---------------------------------------------------------------- styles ----
# A style is data: a list of locks. Each lock = dict(
#   pts  : control points [(az, el, lift)] root -> tip, head-centred spherical (az 0 = front, +az = character's
#          left/+X, el 0 = horizontal through HEAD_C); lift = height above the head surface (m)
#   w    : max half-width (m); th: thickness / width ratio; tip: extra outward flick at the tip (m)
# Paths are Catmull-Rom through the control points, re-snapped to (head surface + lift) per ring.
def L(pts, w=0.046, th=0.46, tip=0.0, round_tip=False, rings=None, min_th=None):
    """round_tip: full width until near the end, closing in a soft rounded cap (under-hat locks).
    min_th: minimum cross-section thickness (m) so later remeshing can't thin the lock into a spike."""
    return dict(pts=pts, w=w, th=th, tip=tip, round_tip=round_tip, rings=rings, min_th=min_th)


STYLES = {
    # classic side part (part on the character's left, +X): lifted front swoop to the right, short sides,
    # ears visible, back locks tapering into the nape
    "cowok02": dict(hairline=(0.915, 0.790, 0.668), locks=[
        # fringe base: runs along the front hairline so the lifted swoop grows out of clean skin (no cap band)
        L([(0.46, 0.72, -0.004), (0.10, 0.76, 0.018), (-0.45, 0.72, 0.020), (-0.95, 0.50, 0.014),
           (-1.25, 0.24, 0.005)], w=0.046, th=0.38),
        # front swoop: broad locks from the side part (+X) lifting over the forehead, sweeping to the -X temple
        L([(0.48, 0.74, -0.006), (0.18, 0.84, 0.040), (-0.35, 0.82, 0.038), (-0.85, 0.58, 0.028),
           (-1.22, 0.28, 0.010)], w=0.080),
        L([(0.52, 1.02, -0.006), (0.05, 1.10, 0.042), (-0.55, 1.00, 0.036), (-1.15, 0.66, 0.026),
           (-1.55, 0.26, 0.009)], w=0.088),
        L([(0.55, 1.30, -0.006), (-0.20, 1.32, 0.042), (-1.00, 1.12, 0.034), (-1.65, 0.70, 0.022),
           (-1.98, 0.24, 0.008)], w=0.088),
        # -X side above the ear: combed back/down from the swoop, covering the temple to the ear top
        L([(-1.05, 1.05, -0.004), (-1.45, 0.75, 0.022), (-1.80, 0.40, 0.014), (-2.05, 0.10, 0.006)], w=0.075),
        # sideburns: in front of the ears, covering the temples (both sides)
        L([(0.70, 0.85, -0.004), (0.95, 0.55, 0.016), (1.12, 0.22, 0.010), (1.20, -0.02, 0.004)], w=0.052, th=0.5),
        L([(-0.70, 0.85, -0.004), (-0.95, 0.55, 0.016), (-1.12, 0.22, 0.010), (-1.20, -0.02, 0.004)], w=0.052,
          th=0.5),
        # behind the ears: close to the head, converging towards the nape
        L([(1.60, 1.05, -0.004), (1.85, 0.60, 0.018), (2.05, 0.10, 0.010), (2.25, -0.25, 0.004)], w=0.070),
        L([(-1.60, 1.05, -0.004), (-1.85, 0.60, 0.018), (-2.05, 0.10, 0.010), (-2.25, -0.25, 0.004)], w=0.070),
        # part side: combed down and back over the ear, flat (no flicks), down to the ear top
        L([(0.62, 0.82, -0.004), (0.95, 0.66, 0.022), (1.30, 0.40, 0.015), (1.60, 0.12, 0.006)], w=0.072),
        L([(0.68, 1.15, -0.004), (1.20, 0.92, 0.026), (1.70, 0.52, 0.016), (2.02, 0.10, 0.006)], w=0.080),
        # crown whorl (az 2.7, el 1.38): broad soft locks following the skull, converging to a tapered nape
        L([(2.45, 1.40, -0.008), (2.35, 1.00, 0.040), (2.52, 0.35, 0.030), (2.80, -0.30, 0.016),
           (2.96, -0.70, 0.006)], w=0.100),
        L([(2.80, 1.34, -0.008), (3.10, 1.00, 0.040), (3.14, 0.35, 0.030), (3.14, -0.35, 0.016),
           (3.14, -0.80, 0.006)], w=0.100),
        L([(3.05, 1.40, -0.008), (-2.60, 1.00, 0.040), (-2.76, 0.35, 0.030), (-2.96, -0.30, 0.016),
           (-3.02, -0.70, 0.006)], w=0.100),
        L([(2.30, 1.30, -0.008), (2.00, 0.95, 0.034), (2.12, 0.35, 0.022), (2.42, -0.25, 0.010),
           (2.62, -0.55, 0.004)], w=0.088),
        L([(-2.95, 1.30, -0.008), (-2.00, 0.95, 0.034), (-2.12, 0.35, 0.022), (-2.42, -0.25, 0.010),
           (-2.62, -0.55, 0.004)], w=0.088),
        # top: from the whorl forward along the part, and over to the -X side (volume above the skull)
        L([(2.55, 1.46, -0.012), (1.60, 1.46, 0.030), (0.95, 1.40, 0.028), (0.60, 1.22, 0.006)], w=0.075),
        L([(-3.00, 1.46, -0.012), (-1.85, 1.32, 0.032), (-2.00, 0.88, 0.026), (-2.10, 0.36, 0.012),
           (-2.20, 0.02, 0.006)], w=0.082),
    ],
        # under-hat variant (worn with any hat: all hats share accessories.band_y). Locks rooted inside the crown,
        # FUSED into one continuous mass by a voxel remesh (no gaps), then smoothed. Lock tuples:
        # (az, d_az at tip, length below the band [m], half-width [m], lift [m], tip flip [m], shape)
        # shape: "base" = broad rounded mass lock, "lock" = lock with a blunt rounded end (gentle flip),
        # "fringe" = soft fringe lock standing off the forehead. All ends are rounded (no spikes).
        under_hat=dict(locks=[
            # continuous base mass all round (broad, overlapping, rounded ends)
            *[(az, 0.0, ln, 0.050, 0.007, 0.0, "base") for az, ln in (
                (0.0, 0.016), (0.42, 0.016), (-0.42, 0.016), (0.84, 0.018), (-0.84, 0.018), (1.25, 0.016),
                (-1.25, 0.016), (1.7, 0.012), (-1.7, 0.012), (2.1, 0.040), (-2.1, 0.040), (2.5, 0.052),
                (-2.5, 0.052), (2.85, 0.058), (-2.85, 0.058))],
            # fringe: 3 broad soft locks (~2 cm+ wide) swept towards -X like the swoop; the centre one drops
            # between the brows, the side ones stop above them
            (0.02, -0.12, 0.054, 0.024, 0.011, 0.002, "fringe"),
            (-0.30, -0.10, 0.038, 0.021, 0.010, 0.002, "fringe"),
            (0.30, -0.09, 0.039, 0.021, 0.010, 0.002, "fringe"),
            # sideburns in front of the ears
            (1.22, 0.03, 0.036, 0.015, 0.008, 0.0, "lock"),
            (-1.22, -0.03, 0.036, 0.015, 0.008, 0.0, "lock"),
            # behind the ears, flipping out a little
            (2.0, 0.08, 0.050, 0.026, 0.010, 0.003, "lock"),
            (-2.0, -0.08, 0.046, 0.024, 0.010, 0.003, "lock"),
            # back: 3 broad locks; the outer two sweep in and meet the centre one -> tapered nape by convergence
            (2.45, 0.30, 0.062, 0.050, 0.010, 0.001, "lock"),
            (-2.45, -0.30, 0.060, 0.050, 0.010, 0.001, "lock"),
            (3.1416, 0.0, 0.070, 0.050, 0.010, 0.001, "lock"),
        ])),
}

RINGS = 9


def _catmull(P, n):
    P = np.asarray(P, float)
    P = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
    segs = len(P) - 3
    out = []
    for k in range(n):
        u = k / (n - 1) * segs
        i = min(int(u), segs - 1)
        t = u - i
        p0, p1, p2, p3 = P[i:i + 4]
        out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                          + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    return np.array(out)


def lock_mesh(name, f_head, center, lock, mat, segs=6):
    RINGS = lock.get("rings") or globals()["RINGS"]
    pts = lock["pts"]
    ctrl = np.array([np.append(dir_of(az, el), lift) for az, el, lift in pts])
    S = _catmull(ctrl, RINGS)
    dirs = S[:, :3] / np.linalg.norm(S[:, :3], axis=1, keepdims=True)
    ts = np.linspace(0, 1, RINGS)
    lifts = S[:, 3] + lock["tip"] * ts ** 3
    r = C.surface_along(f_head, center, dirs)
    surf = center + dirs * r[:, None]
    nrm = C.normals(f_head, surf)
    path = surf + nrm * lifts[:, None]
    w = lock["w"]
    if lock.get("round_tip"):
        widths = w * (0.8 + 0.2 * ts) * np.sqrt(np.clip(1 - ts ** 3, 0, 1))   # blunt, rounded end
    else:
        widths = w * (0.38 + 1.25 * ts) * (1 - ts) ** 0.9     # narrow roots (whorl / part read as convergence)
    thick = np.maximum(widths * lock["th"], lock.get("min_th") or 0.0035)
    V, F = [], []
    for i in range(RINGS):
        p = path[i]
        tg = path[min(i + 1, RINGS - 1)] - path[max(i - 1, 0)]
        tg /= np.linalg.norm(tg)
        n = nrm[i] - tg * (nrm[i] @ tg)
        n /= np.linalg.norm(n)
        b = np.cross(n, tg)
        if i == RINGS - 1:
            V.append(p + tg * (0.002 if lock.get("round_tip") else 0.004))
            continue
        for s in range(segs):
            a = 2 * math.pi * s / segs
            ca, sa = math.cos(a), math.sin(a)
            # top rounded; underside reaches down to the scalp so lifted locks read solid (fused roots)
            hh = thick[i] if (sa > 0 or lock.get("free")) else max(thick[i] * 0.6, lifts[i] - 0.004)
            V.append(p + b * widths[i] * ca + n * hh * sa)
    nr = RINGS - 1
    for i in range(nr - 1):
        for s in range(segs):
            a, b2 = i * segs + s, i * segs + (s + 1) % segs
            F.append([a, b2, b2 + segs, a + segs])
    tip = len(V) - 1
    for s in range(segs):
        F.append([(nr - 1) * segs + s, (nr - 1) * segs + (s + 1) % segs, tip])
    F.append(list(range(segs))[::-1])
    o = C.mesh_obj(name, np.array(V), F, mat)
    C.fix_normals(o)
    return o


def build_hair(body, f_head, center, mat, style="cowok02", broad=False):
    """broad: sculpt mode for fuse_hair - locks 10 % narrower than their spacing (the shell shows as grooves between them), blunt rounded tips."""
    st = STYLES[style]
    cl = st.get("cap_lift", 0.0)
    if st.get("hairline_fn"):                     # 1za.29: fine shell cut by an explicit pointed hairline
        objs = [build_shell(f_head, center, mat, st["hairline_fn"], thick=st.get("shell_thick", 0.006))]
    else:
        objs = [build_cap(body, f_head, center, mat, st["hairline"], lift=cl, scale=st.get("cap_scale", 1.0))]
    for i, lock in enumerate(st["locks"]):
        if cl and not lock.get("free"):           # tufts ride on the volume dome (tips a little lower)
            n = len(lock["pts"])
            lock = dict(lock, pts=[(az, el, lift + cl * (0.45 if k == n - 1 else 0.85))
                                   for k, (az, el, lift) in enumerate(lock["pts"])])
        if broad and st.get("tips") == "pointed":     # 1za.29 textured tufts: soft points, not round ends
            lock = dict(lock, w=lock["w"] * 0.9, min_th=lock.get("min_th") or 0.0045)
        elif broad:
            lock = dict(lock, w=lock["w"] * 0.9, round_tip=True, min_th=0.006)
        objs.append(lock_mesh(f"lock_{i:02d}", f_head, center, lock, mat))
    return objs


HAIR_TRIS = 4800          # export budget of the fused no-hat hair (contract BUDGET hair = 5000)


def _apply(o, mod, **kw):
    import bpy
    m = o.modifiers.new(mod.lower(), mod)
    for k, v in kw.items():
        setattr(m, k, v)
    with bpy.context.temp_override(object=o, active_object=o):
        bpy.ops.object.modifier_apply(modifier=m.name)


FACE_CLEAR_X, FACE_CLEAR_Y = 0.112, 0.848
GROOVE_DEPTH, GROOVE_W = 0.0034, 0.0052   # softer, wider lock grooves (crack lines at the crown, rev10 review)
EAR_CUT_DEPTH = 0.014     # ...only where the hair sheet is thinner than this off the skin
EAR_CUT_FWD = 0.040       # visible ear half-width in the side plane (the 3D envelope's 47.5 mm is conservative)
EAR_CUT = 0.0090          # arched hairline over the ear: hair cut this far outside the ear envelope


def carve_grooves(h, lines, depth=GROOVE_DEPTH, width=GROOVE_W):
    """Sculpted lock separation on the fused mass: push the surface in along the borders between the two
    nearest lock centre lines (Voronoi edges of the locks), so locks read as grooves - never as gaps."""
    import normalmaps as NMP
    P = C.get_verts3(h)
    D = np.stack([NMP.polyline(P, L, closed=False)[0] for L in lines], 1)
    D.sort(1)
    d1, d2 = D[:, 0], D[:, 1]
    g = NMP.band(d2 - d1, width, 0.9) * (d1 < 0.06)
    me = h.data
    N = np.zeros(len(me.vertices) * 3)
    me.vertices.foreach_get("normal", N)
    N = C.np_from_bl(N.reshape(-1, 3))
    C.set_verts3(h, P - N * (depth * g)[:, None])


def hat_variant(h, f_head, center, band_fn, name="hair_hat", shell_style=False):
    """Under-hat hair = the fused main hair with the `hat` morph baked in (strip above the band slides under the
    rim, the rest packed into the crown within HAT_COMPRESS): same sculpted mass + grooves, no separate locks."""
    import bpy
    u = h.copy()
    u.data = h.data.copy()
    u.name = u.data.name = name
    bpy.context.scene.collection.objects.link(u)
    for k in list(u.keys()):
        del u[k]
    add_hat_shape_key([u], f_head, center, band_fn)
    kb = u.data.shape_keys.key_blocks["hat"]
    co = np.zeros(len(u.data.vertices) * 3)
    kb.data.foreach_get("co", co)
    u.shape_key_clear()
    u.data.vertices.foreach_set("co", co)
    u.data.update()
    # just under the rim the hair is pressed in (stays inside the crown silhouette, like hair under a real cap)
    P = C.get_verts3(u)
    off = f_head(P)
    by = band_fn(P)
    w = np.clip((P[:, 1] - (by - 0.040)) / 0.035, 0, 1)
    w = w * w * (3 - 2 * w)
    lim = HAT_COMPRESS * w + 0.25 * (1 - w)     # far below the band: free (pigtails hang out up to 13 cm)
    over = off > lim
    if over.any():
        P[over] -= C.normals(f_head, P[over]) * (off[over] - lim[over])[:, None]
    C.set_verts3(u, P)
    lim_fn = lambda Q: HAT_COMPRESS * _sm(np.clip((Q[:, 1] - (band_fn(Q) - 0.040)) / 0.035, 0, 1)) + \
        0.25 * (1 - _sm(np.clip((Q[:, 1] - (band_fn(Q) - 0.040)) / 0.035, 0, 1)))
    zone = P[:, 1] > band_fn(P) - 0.075              # whole hat-morph zone (slid strip + press-in), not just `over`
    relax_pressed(u, f_head, zone | over, iters=20, lim_fn=lim_fn)  # crumpled press-in -> smooth clay under the brim
    n = sum(len(p.vertices) - 2 for p in u.data.polygons)
    if n > HAT_HAIR_TRIS:                       # Q76: quad flow here too
        if not quad_remesh(u, HAT_HAIR_TRIS):
            _apply(u, "DECIMATE", ratio=HAT_HAIR_TRIS / n)
    if shell_style:     # hairline-curve styles: no flap trim (it cut notches into the nape edge = skin specks)
        tidy_edge(u, f_head, trim=False, smooth_iters=2, rim=1, rim_iters=3, ear_cut=0.0)
    else:
        tidy_edge(u, f_head, trim=True)
    P0 = C.get_verts3(u)
    ear_clearance_obj(u, f_head)                 # the press-in must not push hair back into the ears
    trim_ear_wisps(u, P0)
    reroll_edge(u, f_head)
    return u


def _sm(t):
    return t * t * (3 - 2 * t)


def fuse_hair(objs, f_head, mat, name="hair", budget=HAIR_TRIS, voxel=0.0021, forehead_cut=True,
              grooves=None, mass_iters=4, face_clear_y=None, ear_cut_depth=None, edge_smooth=30,
              shell_style=False):
    """One SOLID sculpted mass (hair-sheet look): scalp shell (cap solidified inward) + locks (smoothed cages)
    joined, voxel-remeshed (~2 mm) so the locks fuse into the shell and read as grooves - never skin between
    them - then smoothed, cleaned of what is buried > 2.5 mm under the skin (clean hairline at the skin) and
    reduced to `budget` triangles."""
    import bmesh
    import bpy
    lines = []
    for o in objs:                      # lock centre lines (ring means) -> grooves between neighbouring locks
        if o.name.startswith("hair_cap"):
            continue
        V = C.get_verts3(o)
        segs = 6
        n = (len(V) - 1) // segs
        lines.append(np.vstack([V[:n * segs].reshape(n, segs, 3).mean(1), V[-1:]]))
    for o in objs:
        if o.name.startswith("hair_cap"):
            _apply(o, "SOLIDIFY", thickness=0.005, offset=-1.0, use_even_offset=False)
        else:
            _apply(o, "SUBSURF", levels=1)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs, object=objs[0]):
        bpy.ops.object.join()
    h = objs[0]
    h.name = h.data.name = name
    _apply(h, "REMESH", mode="VOXEL", voxel_size=voxel, use_smooth_shade=True)
    carve_grooves(h, lines, *(grooves or (GROOVE_DEPTH, GROOVE_W)))
    _apply(h, "SMOOTH", factor=0.5, iterations=2)
    P = C.get_verts3(h)
    buried = f_head(P) < -0.0025
    # face features stay clear (builder test: eyes/brows/mouth zone): nothing hangs below the brow line in front
    if face_clear_y:     # 1za.29: squash (no cut -> no torn edge that the flap trim would eat back)
        zone = (np.abs(P[:, 0]) < FACE_CLEAR_X) & (P[:, 1] < face_clear_y) & (P[:, 2] > 0.04)
        if zone.any():
            P[zone, 1] = face_clear_y
            C.set_verts3(h, P)
    else:
        buried |= (np.abs(P[:, 0]) < FACE_CLEAR_X) & (P[:, 1] < FACE_CLEAR_Y) & (P[:, 2] > 0.04)
    # forehead under the fringe: the scalp shell's thin hairline sheet reads as dark stragglers -> drop it there
    # (the lifted fringe locks stay; the skin shows cleanly between brows and fringe)
    if forehead_cut:
        buried |= (P[:, 2] > 0.05) & (P[:, 1] < 0.905) & (np.abs(P[:, 0]) < 0.14) & (f_head(P) < 0.0045)
    bm = bmesh.new()
    bm.from_mesh(h.data)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if all(buried[v.index] for v in f.verts)], context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    # drop small loose islands left by the cuts (stray flecks)
    bm.faces.ensure_lookup_table()
    seen, small = set(), []
    for f0 in bm.faces:
        if f0.index in seen:
            continue
        stack, comp = [f0], []
        seen.add(f0.index)
        while stack:
            f = stack.pop()
            comp.append(f)
            for e in f.edges:
                for g in e.link_faces:
                    if g.index not in seen:
                        seen.add(g.index)
                        stack.append(g)
        if len(comp) < 60:
            small += comp
    bmesh.ops.delete(bm, geom=small, context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(h.data)
    bm.free()
    h.data.update()
    import export_parts as X
    global LAST_HI                             # 1za.29: keep the union mesh for the high->low normal-map bake
    LAST_HI = h.copy()
    LAST_HI.data = h.data.copy()
    LAST_HI.modifiers.clear()
    n = sum(len(p.vertices) - 2 for p in h.data.polygons)
    if n > budget:                            # Q76: even quad-dominant flow (QuadriFlow); decimate = fallback
        if not quad_remesh(h, budget):
            _apply(h, "DECIMATE", ratio=budget / n)
    smooth_mass(h, f_head, iters=mass_iters)  # decimation facets / groove cracks -> soft clay surface
    if shell_style:      # the hairline curve IS the edge (fringe points): no flap trim / rim pull-back
        tidy_edge(h, f_head, trim=False, smooth_iters=9, rim=2, rim_iters=6, ear_cut=0.0)   # rolled, non-crumbly lock tips
    else:
        tidy_edge(h, f_head, ear_depth=ear_cut_depth, smooth_iters=edge_smooth, ear_cut=EAR_CUT)   # arched ear hairline, rolled clay rim after the buried / face cuts
    # hairline: the cut edge (+2 rings) lies ON the skin (0.6 mm out), not under it -> no hair-in-skin at the edge
    from clothes import boundary_mask
    E = C.edges_np(h)
    ring = boundary_mask(h)
    for _ in range(2):
        nb = ring.copy()
        np.logical_or.at(nb, E[:, 0], ring[E[:, 1]])
        np.logical_or.at(nb, E[:, 1], ring[E[:, 0]])
        ring = nb
    P = C.get_verts3(h)
    d = f_head(P)
    low = ring & (d < 0.0006)
    if low.any():
        P[low] += C.normals(f_head, P[low]) * (0.0006 - d[low])[:, None]
        C.set_verts3(h, P)
    P0 = C.get_verts3(h)
    ear_clearance_obj(h, f_head)
    if not shell_style:                        # shell styles: the hairline curve already clears the ears
        trim_ear_wisps(h, P0)                  # the clearance push must not leave lifted edge strips (wisps)
    if shell_style:      # light re-roll: closes the dark slit at the ear top without pulling the fringe points back
        reroll_edge(h, f_head, rim=3, iters=16, smooth=2)   # edge onto the skin: no dark slit behind the ear
    else:
        reroll_edge(h, f_head, smooth=8)   # edge rolled onto the skin again (no open slit)
    fill_small_holes(h)                        # remesh / decimation pinholes (white specks), never the hairline
    clean_mesh(h, center_hint=None)            # Q76: merge duplicate verts, consistent outward normals
    h.data.polygons.foreach_set("use_smooth", [True] * len(h.data.polygons))
    h.data.materials.clear()
    h.data.materials.append(mat)
    return h


def fill_small_holes(h, max_edges=64):
    """Close every boundary loop except the longest one (= the hairline): remesh / cut / decimation holes, any
    size, so no scalp shows through the hair (1za.29 zero-hole acceptance)."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(h.data)
    adj = {}
    for e in bm.edges:
        if e.is_boundary:
            adj.setdefault(e.verts[0], []).append(e)
            adj.setdefault(e.verts[1], []).append(e)
    seen, loops = set(), []
    for v0 in adj:
        if v0 in seen:
            continue
        st, es = [v0], set()
        while st:
            v = st.pop()
            if v in seen:
                continue
            seen.add(v)
            for e in adj[v]:
                es.add(e)
                st.append(e.other_vert(v))
        loops.append(es)
    loops.sort(key=len, reverse=True)
    for es in loops[1:]:
        try:
            bmesh.ops.holes_fill(bm, edges=list(es), sides=0)
        except Exception:
            pass
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.to_mesh(h.data)
    bm.free()
    h.data.update()


def tidy_edge(h, f_head, trim=True, passes=4, smooth_iters=30, rim=5, rim_iters=30, ear_cut=EAR_CUT, ear_depth=None):
    """Clean clay hair edge (Q60/Q65 review): (0) arched hairline over each ear: hair faces inside the ear
    envelope + `ear_cut` are cut away (smooth ellipse instead of a pushed, torn notch), (1) trim spiky flaps =
    faces with >= 2 boundary edges, (2) drop tiny loose islands, (3) 1D-smooth the boundary loops, (4) rolled
    rim: the edge is pinned onto the skin (0.6 mm out) and the last `rim` rings are Laplacian-relaxed, so the
    surface curls down into a soft continuous lip (no voxel stair-steps, no cut-sheet look)."""
    import bmesh
    import export_parts as X
    bm = bmesh.new()
    bm.from_mesh(h.data)
    if ear_cut:
        P = C.get_verts3(h)
        inner = np.zeros(len(P), bool)
        near = f_head(P) < (ear_depth or EAR_CUT_DEPTH)   # only the thin sheet lying on the skin; thick mass stays
        for ec, R, rad in ear_frames(f_head):
            L = (P - ec) @ R.T
            r = np.array([rad[1], EAR_CUT_FWD]) + ear_cut   # side-plane ellipse (up, fwd): an arch over the ear
            inner |= (np.sqrt(((L[:, 1:] / r) ** 2).sum(1)) < 1.0) & near & (L[:, 0] > -0.020)
        bm.verts.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if any(inner[v.index] for v in f.verts)], context="FACES")
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    on_skin = f_head(C.get_verts3(h)) < 0.0015
    if trim:
        for _ in range(passes):
            bm.faces.ensure_lookup_table()
            flaps = [f for f in bm.faces if sum(1 for e in f.edges if e.is_boundary) >= 2
                     and on_skin[f.verts[0].index]]   # only the sheet edge on the skin: free lock tips stay
            if not flaps:
                break
            bmesh.ops.delete(bm, geom=flaps, context="FACES")
            bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    # loose islands
    bm.faces.ensure_lookup_table()
    seen, small = set(), []
    for f0 in bm.faces:
        if f0.index in seen:
            continue
        stack, comp = [f0], []
        seen.add(f0.index)
        while stack:
            f = stack.pop()
            comp.append(f)
            for e in f.edges:
                for g in e.link_faces:
                    if g.index not in seen:
                        seen.add(g.index)
                        stack.append(g)
        if len(comp) < 12:              # after decimation: only real specks (thin locks are few faces)
            small += comp
    bmesh.ops.delete(bm, geom=small, context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(h.data)
    bm.free()
    h.data.update()
    X.smooth_boundary(h, iters=smooth_iters)
    from clothes import boundary_mask
    E = C.edges_np(h)
    edge = boundary_mask(h)
    ring, band, w = edge.copy(), edge.copy(), np.zeros(len(edge))
    w[edge] = 1.0
    for i in range(1, rim + 1):
        nb = ring.copy()
        np.logical_or.at(nb, E[:, 0], ring[E[:, 1]])
        np.logical_or.at(nb, E[:, 1], ring[E[:, 0]])
        w[nb & ~band] = 1.0 - i / (rim + 1)
        band |= nb
        ring = nb
    P = C.get_verts3(h)
    for _ in range(rim_iters):
        avg, _ = C.neighbors_avg(P, E)
        inn = band & ~edge
        P[inn] += (0.6 * w[inn])[:, None] * (avg[inn] - P[inn])
        d = f_head(P[edge])                       # edge rides on the skin: the rim rolls down onto it
        P[edge] -= C.normals(f_head, P[edge]) * (d - 0.0006)[:, None]
        d = f_head(P)
        low = band & (d < 0.0006)
        if low.any():
            P[low] += C.normals(f_head, P[low]) * (0.0006 - d[low])[:, None]
    C.set_verts3(h, P)
    X.smooth_boundary(h, iters=8)


def relax_pressed(u, f_head, moved, iters=12, lim_fn=None):
    """Under-hat press-in leaves the pushed verts crumpled on the offset surface: Laplacian-relax them (and a
    ring around) while keeping them inside the limit, so the hair under the brim is smooth clay."""
    E = C.edges_np(u)
    m = moved.copy()
    for _ in range(2):
        nb = m.copy()
        np.logical_or.at(nb, E[:, 0], m[E[:, 1]])
        np.logical_or.at(nb, E[:, 1], m[E[:, 0]])
        m = nb
    P = C.get_verts3(u)
    for _ in range(iters):
        avg, _ = C.neighbors_avg(P, E)
        P[m] += 0.5 * (avg[m] - P[m])
        if lim_fn is not None:
            off = f_head(P)
            lim = lim_fn(P)
            over = m & (off > lim)
            if over.any():
                P[over] -= C.normals(f_head, P[over]) * (off[over] - lim[over])[:, None]
        d = f_head(P)
        low = m & (d < 0.0008)
        if low.any():
            P[low] += C.normals(f_head, P[low]) * (0.0008 - d[low])[:, None]
    C.set_verts3(u, P)


EAR_CLEAR = 0.0035      # Q60/Q65: hair keeps >= 3 mm (+0.5 mm margin) off the ears


def ear_frames(f_head):
    """(centre, R rows=[out, up, fwd], radii) of a conservative envelope around each C-ear (same frame as
    body.ears_nose: rim centre-line half-axes 34 x 40 mm, rim tube ~13.5 mm, out-thickness ~18 mm)."""
    import body as B
    out_f = []
    for s in (1, -1):
        ec, out, up, fwd = B.ear_frame(f_head, s)
        g = B.EAR_RIM_ADD
        out_f.append((ec, np.stack([out, up, fwd]), np.array([0.020 + 1.35 * g, 0.0535 + g, 0.0475 + g])))
    return out_f


def smooth_mass(h, f_head, iters=4, lam=0.35, clear=0.0008):
    """Light Laplacian smoothing of the whole fused mass after decimation (jagged silhouette, sharp crack lines
    where the lock grooves meet), boundary rings untouched, nothing pushed under the scalp."""
    from clothes import boundary_mask
    E = C.edges_np(h)
    edge = boundary_mask(h)
    P = C.get_verts3(h)
    for _ in range(iters):
        avg, _ = C.neighbors_avg(P, E)
        P[~edge] += lam * (avg[~edge] - P[~edge])
    d = f_head(P)
    low = d < clear
    if low.any():
        P[low] += C.normals(f_head, P[low]) * (clear - d[low])[:, None]
    C.set_verts3(h, P)


def reroll_edge(h, f_head, rim=4, iters=20, smooth=8):
    """Pin the (re-trimmed) edge onto the skin and relax the last rings into a rolled lip, then keep the ears clear
    (plain push, no band relax) and smooth the edge line."""
    import export_parts as X
    from clothes import boundary_mask
    E = C.edges_np(h)
    edge = boundary_mask(h)
    ring, band, w = edge.copy(), edge.copy(), np.zeros(len(edge))
    w[edge] = 1.0
    for i in range(1, rim + 1):
        nb = ring.copy()
        np.logical_or.at(nb, E[:, 0], ring[E[:, 1]])
        np.logical_or.at(nb, E[:, 1], ring[E[:, 0]])
        w[nb & ~band] = 1.0 - i / (rim + 1)
        band |= nb
        ring = nb
    P = C.get_verts3(h)
    for _ in range(iters):
        avg, _ = C.neighbors_avg(P, E)
        inn = band & ~edge
        P[inn] += (0.6 * w[inn])[:, None] * (avg[inn] - P[inn])
        d = f_head(P[edge])
        P[edge] -= C.normals(f_head, P[edge]) * (d - 0.0006)[:, None]
        d = f_head(P)
        low = band & (d < 0.0006)
        if low.any():
            P[low] += C.normals(f_head, P[low]) * (0.0006 - d[low])[:, None]
        P = ear_clearance(P, f_head)
    C.set_verts3(h, P)
    X.smooth_boundary(h, iters=smooth)


def trim_ear_wisps(o, P0, moved=0.002, rings=3):
    """Rev10 (flared ears): edge strips that the ear clearance pushed > `moved` off their place stand out as wisps
    over the ear top -> delete those faces near the edge, drop tiny islands, re-smooth the edge."""
    import bmesh
    import export_parts as X
    from clothes import boundary_mask
    P = C.get_verts3(o)
    mv = np.linalg.norm(P - P0, axis=1) > moved
    E = C.edges_np(o)
    ring = boundary_mask(o)
    for _ in range(rings):
        nb = ring.copy()
        np.logical_or.at(nb, E[:, 0], ring[E[:, 1]])
        np.logical_or.at(nb, E[:, 1], ring[E[:, 0]])
        ring = nb
    kill = mv & ring
    if kill.any():
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bm.verts.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if any(kill[v.index] for v in f.verts)], context="FACES")
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
        for _ in range(3):
            bm.faces.ensure_lookup_table()
            flaps = [f for f in bm.faces if sum(1 for e in f.edges if e.is_boundary) >= 2]
            if not flaps:
                break
            bmesh.ops.delete(bm, geom=flaps, context="FACES")
            bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
        bm.to_mesh(o.data)
        bm.free()
        o.data.update()
    X.smooth_boundary(o, iters=12)


def ear_clearance_obj(o, f_head, iters=6):
    """ear_clearance on a mesh object without crumpling: push, relax the band around the ears, push again."""
    P = ear_clearance(C.get_verts3(o), f_head)
    E = C.edges_np(o)
    band = np.zeros(len(P), bool)
    for ec, R, rad in ear_frames(f_head):
        L = (P - ec) @ R.T
        band |= np.sqrt(((L / (rad + 0.012)) ** 2).sum(1)) < 1.0
    for _ in range(iters):
        avg, _ = C.neighbors_avg(P, E)
        P[band] += 0.5 * (avg[band] - P[band])
        P = ear_clearance(P, f_head)
    C.set_verts3(o, P)


def ear_clearance(P, f_head, clear=EAR_CLEAR):
    """Push hair vertices out of each ear envelope (+clear) along the envelope normal (hair slides over the ear
    instead of cutting into it)."""
    P = P.copy()
    for ec, R, rad in ear_frames(f_head):
        L = (P - ec) @ R.T
        r = rad + clear
        k = np.sqrt(((L / r) ** 2).sum(1))
        m = (k < 1.0) & (L[:, 0] > -0.012)      # only the part standing off the head (not deep inside the skull)
        if m.any():
            L[m] = L[m] / np.maximum(k[m], 1e-6)[:, None]
            P[m] = ec + L[m] @ R
    return P


# hat morph: the strip of hair just above the cap band SLIDES down below the rim (unsquashed, so it keeps its
# lock shading): a fringe under the brim in front, a tuck at the sides/back. Hair higher up is packed into the
# crown (hidden), shifted down by the same amount so the surface stays continuous.
SLIDE_FRONT, SLIDE_BACK = 0.032, 0.022   # strip height moved below the rim
SLIDE_OUT = 0.003                        # slid strip sits this much further out (over the hair below the rim)


def add_hat_shape_key(objs, f_head, center, band_fn):
    """Morph target 'hat' (see SLIDE_*). Below band - slide: unchanged; ramp zone compresses smoothly."""
    for o in objs:
        if not o.data.shape_keys:
            o.shape_key_add(name="Basis")
        sk = o.shape_key_add(name="hat", from_mix=False)
        sk.value = 0.0
        P = C.get_verts3(o)
        d = P - center
        rr = np.linalg.norm(d, axis=1)
        dn = d / rr[:, None]
        rh = C.surface_along(f_head, center, dn)
        band = band_fn(P)
        h = P[:, 1] - band
        az = np.arctan2(d[:, 0], d[:, 2])
        front = np.clip((np.cos(az) - 0.2) / 0.6, 0, 1)
        front = front * front * (3 - 2 * front)
        sl = SLIDE_BACK + (SLIDE_FRONT - SLIDE_BACK) * front
        u = np.clip((h + sl) / sl, 0, 1)                       # 0 at band - slide, 1 at the band and above
        shift = sl * u * u * (3 - 2 * u)
        y_new = P[:, 1] - shift
        horiz = np.stack([d[:, 0], np.zeros(len(P)), d[:, 2]], 1)
        horiz /= np.maximum(np.linalg.norm(horiz, axis=1, keepdims=True), 1e-9)
        sy = np.clip((y_new - center[1]) / rr, -0.999, 0.999)
        dn2 = horiz * np.sqrt(1 - sy * sy)[:, None] + np.array([0, 1.0, 0]) * sy[:, None]
        rh2 = C.surface_along(f_head, center, dn2)
        off = np.maximum(rr - rh, 0.0)
        r_new = rh2 + off + SLIDE_OUT * u
        # above the slid strip: pack into the crown (inside the cap, hidden), soft-clamped to HAT_COMPRESS
        crown = np.clip((h - sl) / 0.006, 0, 1)
        lo, hi = 0.005, HAT_COMPRESS
        packed = np.where(off > lo, lo + (hi - lo) * np.tanh((off - lo) / (hi - lo)), off)
        r_new = r_new + (rh2 + packed - r_new) * crown
        Q = center + dn2 * r_new[:, None]
        sk.data.foreach_set("co", C.np_to_bl(Q).ravel())


# ---------------------------------------------------------- under-hat variant ----
def band_el(f_head, center, band_fn, az):
    """Elevation (rad) where the head surface at azimuth `az` crosses the hat band height."""
    els = np.linspace(-0.6, 1.3, 96)
    dirs = np.array([dir_of(az, e) for e in els])
    P = center + dirs * C.surface_along(f_head, center, dirs)[:, None]
    diff = P[:, 1] - band_fn(P)
    i = int(np.argmax(diff > 0))
    if i == 0:
        return float(els[0])
    t = -diff[i - 1] / (diff[i] - diff[i - 1])
    return float(els[i - 1] + t * (els[i] - els[i - 1]))


def _wrap(a):
    return (a + np.pi) % (2 * np.pi) - np.pi


def _smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


REMESH_VOXEL = 0.0022     # fuse resolution (m)
MIN_TIP_TH = 0.007        # lock cross-section never thinner than this before the remesh (no icicle tips)
HAT_HAIR_TRIS = 4000      # export budget of the under-hat variant (<= the plain hair)


def build_hat_hair(body, f_head, center, mat, band_fn, style="cowok02"):
    """Hair worn under a hat: lock cages (broad base locks all round + fringe/sideburn/nape locks) rooted inside
    the crown (lift < HAT_INNER), FUSED into one continuous mass by a voxel remesh, smoothed, cleaned of the
    parts buried in the head and reduced to HAT_HAIR_TRIS. Replaces the full hair while a hat is worn (glTF mesh
    variant 'hat')."""
    import bmesh
    import bpy
    uh = STYLES[style]["under_hat"]
    objs = []
    for i, (az, daz, ln, hw, lift, flip, kind) in enumerate(uh["locks"]):
        be = band_el(f_head, center, band_fn, az)
        r = float(np.linalg.norm(center + dir_of(az, be) * C.surface_along(f_head, center, dir_of(az, be)[None])[0]
                                 - center))
        dl = ln / r                                     # length below the band as an elevation step
        if kind == "base":
            lk = L([(az, be + 0.07, lift * 0.6), (az, be + 0.02, lift), (az, be - dl * 0.6, lift),
                    (az, be - dl, lift * 0.8)], w=hw, th=0.26, round_tip=True, rings=7, min_th=MIN_TIP_TH)
        elif kind == "fringe":    # soft lock standing off the forehead
            lk = L([(az, be + 0.05, lift * 0.6), (az + daz * 0.3, be - dl * 0.3, lift),
                    (az + daz * 0.7, be - dl * 0.7, lift), (az + daz, be - dl, lift * 0.85)],
                   w=hw, th=0.55, tip=flip, round_tip=True, rings=8, min_th=0.008)
        else:
            lk = L([(az, be + 0.05, lift * 0.7), (az + daz * 0.25, be - dl * 0.25, lift),
                    (az + daz * 0.65, be - dl * 0.65, lift * 0.95), (az + daz, be - dl, lift * 0.85)],
                   w=hw, th=0.45, tip=flip, round_tip=True, rings=9, min_th=MIN_TIP_TH)
        objs.append(lock_mesh(f"_hh_{i:02d}", f_head, center, lk, mat))
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs, object=objs[0]):
        bpy.ops.object.join()
    hh = objs[0]
    hh.name = hh.data.name = "hathair"
    for mod, kw in (("REMESH", dict(mode="VOXEL", voxel_size=REMESH_VOXEL, use_smooth_shade=True)),
                    ("SMOOTH", dict(factor=0.6, iterations=6))):
        m = hh.modifiers.new(mod.lower(), mod)
        for k, v in kw.items():
            setattr(m, k, v)
        with bpy.context.temp_override(object=hh, active_object=hh):
            bpy.ops.object.modifier_apply(modifier=m.name)
    # drop what is buried in the head (> 2.5 mm under the skin), then reduce to the budget
    P = C.get_verts3(hh)
    buried = f_head(P) < -0.0025
    bm = bmesh.new()
    bm.from_mesh(hh.data)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if all(buried[v.index] for v in f.verts)], context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(hh.data)
    bm.free()
    hh.data.update()
    n = sum(len(p.vertices) - 2 for p in hh.data.polygons)
    if n > HAT_HAIR_TRIS:
        m = hh.modifiers.new("dec", "DECIMATE")
        m.ratio = HAT_HAIR_TRIS / n
        with bpy.context.temp_override(object=hh, active_object=hh):
            bpy.ops.object.modifier_apply(modifier=m.name)
    hh.data.polygons.foreach_set("use_smooth", [True] * len(hh.data.polygons))
    if not hh.data.materials:
        hh.data.materials.append(mat)
    return [hh]


from hair_styles2 import STYLES2  # noqa: E402  (1za.29: short_textured, short_pigtails)

STYLES.update(STYLES2)


NAPE_EXTRA = 0.0045


def push_out_of_body(h, body, clear=0.0008, iters=3):
    """1za.29: the real body skin (neck / nape blends) bulges past the scalp SDF the hair is built on -> skin showed
    through the hair at the nape. Push every hair vertex to >= `clear` outside the exported body mesh (BVH)."""
    import bpy
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    dg = bpy.context.evaluated_depsgraph_get()
    bvh = BVHTree.FromObject(body, dg)
    P = C.get_verts3(h)
    # nape: the neck skin bends with the Neck bone in poses while the hair rides the Head bone -> extra clearance
    nape = np.clip((0.715 - P[:, 1]) / 0.05, 0, 1) * (P[:, 2] < -0.02)
    cl = clear + NAPE_EXTRA * nape
    for _ in range(iters):
        moved = 0
        for i, p in enumerate(P):
            q = Vector((p[0], -p[2], p[1]))
            loc, nrm, _, dist = bvh.find_nearest(q, 0.05)
            if loc is None:
                continue
            d = (q - loc).dot(nrm)
            if d < cl[i]:
                q = q + nrm * (cl[i] - d)
                P[i] = (q.x, q.z, -q.y)
                moved += 1
        if not moved:
            break
    C.set_verts3(h, P)


LAST_HI = None


class HighHeight:
    """Height field for normalmaps.NM: signed offset from a low-poly surface point to the kept high-res union mesh
    along the low normal (ray both ways, +-max_d). Bakes the sculpted grooves onto the decimated hair."""

    def __init__(self, hi, max_d=0.006):
        from mathutils.bvhtree import BVHTree
        V = C.get_verts3(hi)
        Vb = [(p[0], -p[2], p[1]) for p in V]
        F = [list(p.vertices) for p in hi.data.polygons]
        self.bvh = BVHTree.FromPolygons(Vb, F)
        self.max_d = max_d

    def __call__(self, P, N):
        from mathutils import Vector
        out = np.zeros(len(P))
        md = self.max_d
        for i, (p, n) in enumerate(zip(P, N)):
            o = Vector((p[0] + n[0] * md, -(p[2] + n[2] * md), p[1] + n[1] * md))
            d = Vector((-n[0], n[2], -n[1]))
            hit = self.bvh.ray_cast(o, d, 2 * md)
            if hit[0] is not None:
                off = md - hit[3]
                out[i] = off if abs(off) < 0.0045 else 0.0   # far hits = a different surface (under-cap variant)
        return out


def quad_remesh(o, tri_budget, seed=7):
    """Q76: QuadriFlow to ~tri_budget/2 quads (even quad-dominant flow instead of collapse triangle soup).
    Returns False if QuadriFlow is unavailable / fails (caller falls back to decimation)."""
    import bpy
    n0 = len(o.data.polygons)
    try:
        with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o]):
            r = bpy.ops.object.quadriflow_remesh(target_faces=max(int(tri_budget * 0.48), 200), use_preserve_sharp=False,
                                                 use_preserve_boundary=True, use_mesh_symmetry=False,
                                                 preserve_attributes=False, smooth_normals=True, seed=seed)
    except Exception as e:                      # noqa: BLE001
        print("[hair] quadriflow failed:", e)
        return False
    ok = "FINISHED" in r and len(o.data.polygons) != n0 and len(o.data.polygons) > 50
    if not ok:
        print("[hair] quadriflow did not run:", r)
    return ok


def clean_mesh(o, center_hint=None, dist=0.0001):
    """Merge duplicate verts and make the winding consistent / outward (away from the head centre)."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=dist)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()
    o.data.update()
    C.fix_normals(o, outward_from=center_hint if center_hint is not None else np.array([0.0, 0.785, -0.005]))


TUCK_GAP = 0.0025      # tucked hair surface this far under the temple tube surface
TUCK_W = (0.016, 0.028)   # full tuck within 16 mm of the temple axis, fading out by 28 mm


def glasses_tuck_delta(P, f_head, temple_pts, r):
    """Q76b: delta for the 'glasses_tuck' shape key: hair verts in the temple corridor are pressed down towards
    the scalp so their surface stays TUCK_GAP under the temple tube (smooth lateral falloff, 0 elsewhere)."""
    import normalmaps as NMP
    D = np.zeros_like(P)
    T = np.array(temple_pts)
    for s in (1, -1):
        Ts = T * np.array([s, 1, 1])
        d, t = NMP.polyline(P, Ts, closed=False)             # distance to the temple centre line
        w = 1 - np.clip((d - TUCK_W[0]) / (TUCK_W[1] - TUCK_W[0]), 0, 1)
        w = w * w * (3 - 2 * w)
        side = (P[:, 0] * s) > 0.06
        m = (w > 0) & side
        if not m.any():
            continue
        h = f_head(P[m])                                     # current height over the scalp
        ht = f_head(_nearest_on(Ts, P[m])) - r - TUCK_GAP    # allowed height under the temple
        ht = np.maximum(ht, 0.0008)
        press = np.maximum(h - ht, 0) * w[m]
        D[m] -= C.normals(f_head, P[m]) * press[:, None]
    return D


def _nearest_on(T, P):
    """Nearest point on the polyline T for each point of P."""
    best = np.full(len(P), 9.0)
    out = np.zeros_like(P)
    for a, b in zip(T[:-1], T[1:]):
        ab = b - a
        t = np.clip(((P - a) @ ab) / max(ab @ ab, 1e-12), 0, 1)
        Q = a + t[:, None] * ab
        d = np.linalg.norm(P - Q, axis=1)
        m = d < best
        best[m] = d[m]
        out[m] = Q[m]
    return out
