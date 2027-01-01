"""v2 clothing derived from the body surface (layer contract: body < pants < shirt).

Every garment shell = a face subset of the body mesh pushed out along the body SDF normal by a per-layer
offset, relaxed, with a hard minimum offset re-enforced (so layers never touch at rest), boundary loops snapped
to clean planes, then solidified. Rolled cuffs / collar / placket / buttons are separate small cages.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

import common as C

SHIRT_HEM = 0.295
SLEEVE_X = 0.19
PANTS_TOP = 0.37
PANTS_HEM = 0.060    # full-length jeans: the rolled cuff rests on the shoe
# minimum offsets from the body surface (metres) — layer contract
OFF_PANTS = 0.006
OFF_SHIRT = 0.009
OFF_SHIRT_OVER_PANTS = OFF_PANTS + 0.0035 + 0.006   # pants thickness + 6 mm gap


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def subset(body, vmask, name, mat):
    """New object from body faces whose verts are all in vmask (keeps body vertex order map)."""
    V = C.get_verts3(body)
    F = [f for f in C.faces_of(body) if all(vmask[i] for i in f)]
    used = sorted({i for f in F for i in f})
    remap = {o: n for n, o in enumerate(used)}
    obj = C.mesh_obj(name, V[used], [[remap[i] for i in f] for f in F], mat)
    C.fix_normals(obj, outward_from=(0, float(V[used][:, 1].mean()), 0))
    # remember the source body vertex of every shell vertex -> exact weight transfer (shell follows the skin)
    a = obj.data.attributes.new("src_index", "INT", "POINT")
    a.data.foreach_set("value", np.array(used, dtype=np.int32))
    return obj


def boundary_mask(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    m = np.zeros(len(bm.verts), bool)
    for e in bm.edges:
        if e.is_boundary:
            m[e.verts[0].index] = m[e.verts[1].index] = True
    bm.free()
    return m


def inflate(obj, f, off_fn, iters=6, lam=0.45, extra=None, snap=None):
    P = C.get_verts3(obj)
    n = C.normals(f, P)
    P = P + n * off_fn(P)[:, None]
    if extra:
        P = extra(P)
    E = C.edges_np(obj)
    bnd = boundary_mask(obj)
    for _ in range(iters):
        avg, _ = C.neighbors_avg(P, E)
        step = lam * (avg - P)
        step[bnd] *= 0.0          # boundary loops keep their place (no curling / shrinking openings)
        P = P + step
        if extra:
            P = extra(P)
        # hard minimum offset
        d = f(P)
        need = off_fn(P)
        bad = d < need
        if bad.any():
            nn = C.normals(f, P[bad])
            P[bad] += nn * (need[bad] - d[bad])[:, None]
        if snap:
            P = snap(P, bnd)
    C.set_verts3(obj, P)
    return obj


def solidify(obj, t, offset=-1.0):
    m = obj.modifiers.new("solidify", "SOLIDIFY")
    m.thickness = t
    m.offset = offset
    m.use_even_offset = True
    m.use_quality_normals = True
    return m


# ----------------------------------------------------------------- shirt ----

def shirt_off(P):
    y = P[:, 1]
    return OFF_SHIRT + (OFF_SHIRT_OVER_PANTS - OFF_SHIRT) * smoothstep(0.43, 0.37, y)


NECK_Y = 0.606   # crew neckline (t-shirt)


def build_shirt(body, f, labels, mats, style="tshirt"):
    P = C.get_verts3(body)
    bad = np.array([lb.split("_")[0] in ("head", "ear", "hand", "thumb", "index", "middle", "ring", "pinky", "forearm",
                                              "thigh", "shin", "foot")
                    for lb in labels])
    top = NECK_Y if style == "tshirt" else 0.614
    rn = np.hypot(P[:, 0], P[:, 2] - 0.004)
    neck_hole = (P[:, 1] > top) & (rn < 0.072)
    vm = ~bad & ~neck_hole & (P[:, 1] >= SHIRT_HEM - 0.012) & (P[:, 1] <= 0.64) & \
        (np.abs(P[:, 0]) <= SLEEVE_X + 0.012)
    sh = subset(body, vm, "shirt", mats["main"])

    def sleeves(P):
        """T-shirt sleeves stand off the arm a little (min radius around the arm axis)."""
        P = P.copy()
        ax_x = np.abs(P[:, 0])
        # wide ramp: a 3 cm ramp lifted a shelf over the shoulder top (step from the collar to the sleeve, Q65)
        w = smoothstep(0.115, 0.19, ax_x) * smoothstep(0.085, 0.055, np.abs(P[:, 1] - 0.5575))
        c = np.stack([P[:, 0], np.full(len(P), 0.5575), np.zeros(len(P))], 1)
        r = P - c
        r[:, 0] = 0
        rl = np.linalg.norm(r, axis=1)
        R = 0.050
        newr = rl + (np.maximum(rl, R) - rl) * w
        return c + r * (newr / np.maximum(rl, 1e-9))[:, None] + np.stack([0 * rl, 0 * rl, 0 * rl], 1)

    def snap(P, bnd):
        P = P.copy()
        sl = bnd & (np.abs(P[:, 0]) > 0.14) & (P[:, 1] > 0.45)   # sleeve openings only (hip hem verts reach |x|>0.14)
        P[sl, 0] = np.sign(P[sl, 0]) * SLEEVE_X
        hem = bnd & (P[:, 1] < 0.4) & ~sl
        P[hem, 1] = SHIRT_HEM
        return P

    inflate(sh, f, shirt_off, iters=8, snap=snap, extra=sleeves)
    solidify(sh, 0.0035)
    sh["layer"] = 2
    return sh


def boundary_loops(obj):
    """Ordered boundary loops (lists of vertex indices)."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    nxt = {}
    for e in bm.edges:
        if e.is_boundary:
            a, b = e.verts[0].index, e.verts[1].index
            nxt.setdefault(a, []).append(b)
            nxt.setdefault(b, []).append(a)
    bm.free()
    loops, seen = [], set()
    for start in nxt:
        if start in seen:
            continue
        loop, prev, cur = [start], None, start
        seen.add(start)
        while True:
            cand = [v for v in nxt[cur] if v != prev and v not in seen]
            if not cand:
                break
            prev, cur = cur, cand[0]
            seen.add(cur)
            loop.append(cur)
        loops.append(loop)
    return loops


def loop_band(name, obj, select, rw, rh, mat, out_push=0.0, smooth=3, keep_radius=False):
    """Rolled band / rib swept along an opening of `obj` (the loop picked by select(centroid)).
    Cross-section: rw radial (outward from the loop axis), rh along the opening axis.
    keep_radius: smoothing only removes wiggles - every point keeps its distance from the loop centre (plain
    Laplacian smoothing shrinks a loop: 60 passes pull a hem ~15 % inside the garment)."""
    P = C.get_verts3(obj)
    loop = [l for l in boundary_loops(obj) if len(l) > 6 and select(P[l].mean(0))][0]
    L = P[loop]
    L0, c0 = L.copy(), L.mean(0)
    for _ in range(smooth):
        L = 0.5 * L + 0.25 * (np.roll(L, 1, 0) + np.roll(L, -1, 0))
    if keep_radius:
        c = L.mean(0)
        r0 = np.linalg.norm(L0 - c0, axis=1)
        for _ in range(min(smooth, 4)):
            r0 = 0.5 * r0 + 0.25 * (np.roll(r0, 1) + np.roll(r0, -1))
        d = L - c
        L = c + d * (r0 / np.maximum(np.linalg.norm(d, axis=1), 1e-9))[:, None]
    c = L.mean(0)
    V, F = [], []
    segs = 6
    n = len(L)
    for i in range(n):
        t = L[(i + 1) % n] - L[i - 1]
        t /= np.linalg.norm(t)
        r = L[i] - c
        r -= t * (r @ t)
        r /= np.linalg.norm(r)
        u = np.cross(t, r)
        base = L[i] + r * out_push
        for k in range(segs):
            a = 2 * math.pi * k / segs
            V.append(base + r * rw * math.cos(a) + u * rh * math.sin(a))
    for i in range(n):
        for k in range(segs):
            a = i * segs + k
            b = i * segs + (k + 1) % segs
            F.append([a, b, ((i + 1) % n) * segs + (k + 1) % segs, ((i + 1) % n) * segs + k])
    o = C.mesh_obj(name, np.array(V), F, mat)
    C.fix_normals(o)
    return o


def opening_loop(obj, select):
    """Vertex indices of the boundary loop of `obj` picked by select(centroid) (longest match)."""
    P = C.get_verts3(obj)
    cand = [l for l in boundary_loops(obj) if len(l) > 6 and select(P[l].mean(0))]
    return max(cand, key=len)


def clean_ring(Pl, axis, n=96, smooth=4, y=None):
    """A clean closed ring from an opening's (possibly zig-zag / stair-stepped) boundary points Pl: radius and
    height resampled by ANGLE round `axis` (x, z of a vertical axis), circularly smoothed. y=fixed height."""
    a = np.arctan2(Pl[:, 0] - axis[0], Pl[:, 2] - axis[1])
    r = np.hypot(Pl[:, 0] - axis[0], Pl[:, 2] - axis[1])
    o = np.argsort(a)
    a, r, yy = a[o], r[o], Pl[o, 1]
    A = np.linspace(-np.pi, np.pi, n, endpoint=False)
    ap = np.concatenate([a - 2 * np.pi, a, a + 2 * np.pi])
    R = np.interp(A, ap, np.tile(r, 3))
    Y = np.interp(A, ap, np.tile(yy, 3)) if y is None else np.full(n, float(y))
    for _ in range(smooth):
        R = 0.5 * R + 0.25 * (np.roll(R, 1) + np.roll(R, -1))
        Y = 0.5 * Y + 0.25 * (np.roll(Y, 1) + np.roll(Y, -1))
    return np.stack([axis[0] + np.sin(A) * R, Y, axis[1] + np.cos(A) * R], 1)


def sweep_ring(name, L, rw, rh, mat, out_push=0.0, segs=6):
    """Band of elliptical cross-section (rw radial out from the ring centre, rh along the tangent x radial)
    swept round the closed ring L."""
    c = L.mean(0)
    V, F = [], []
    n = len(L)
    for i in range(n):
        t = L[(i + 1) % n] - L[i - 1]
        t /= np.linalg.norm(t)
        r = L[i] - c
        r -= t * (r @ t)
        r /= np.linalg.norm(r)
        u = np.cross(t, r)
        base = L[i] + r * out_push
        for k in range(segs):
            a = 2 * math.pi * k / segs
            V.append(base + r * rw * math.cos(a) + u * rh * math.sin(a))
    for i in range(n):
        for k in range(segs):
            a = i * segs + k
            b = i * segs + (k + 1) % segs
            F.append([a, b, ((i + 1) % n) * segs + (k + 1) % segs, ((i + 1) % n) * segs + k])
    o = C.mesh_obj(name, np.array(V), F, mat)
    C.fix_normals(o)
    return o


def snap_opening(obj, idx, ring):
    """Move an opening's boundary verts onto the clean ring (radius + height interpolated at each vert's angle)."""
    P = C.get_verts3(obj)
    c = ring.mean(0)
    A = np.arctan2(ring[:, 0] - c[0], ring[:, 2] - c[2])
    R = np.hypot(ring[:, 0] - c[0], ring[:, 2] - c[2])
    o = np.argsort(A)
    A, R, Y = A[o], R[o], ring[o, 1]
    Ap = np.concatenate([A - 2 * np.pi, A, A + 2 * np.pi])
    a = np.arctan2(P[idx, 0] - c[0], P[idx, 2] - c[2])
    r = np.interp(a, Ap, np.tile(R, 3))
    P[idx, 0] = c[0] + np.sin(a) * r
    P[idx, 2] = c[2] + np.cos(a) * r
    P[idx, 1] = np.interp(a, Ap, np.tile(Y, 3))
    C.set_verts3(obj, P)


def neck_rib(sh, mats):
    """Crew-neck rib swept along the shirt's actual neckline loop (no gap to the neck)."""
    o = loop_band("neck_rib", sh, lambda c: c[1] > 0.55, 0.0098, 0.0068, mats["main"], out_push=-0.0045)
    o["layer"] = 3
    return [o]


def shirt_surface(f):
    return lambda P: f(P) - shirt_off(P)


def sleeve_cuffs(sh, mats):
    out = []
    for s in (1, -1):
        o = loop_band(f"cuff_{'L' if s > 0 else 'R'}", sh, lambda c, s=s: c[0] * s > SLEEVE_X - 0.02,
                      0.0048, 0.0085, mats["main"], out_push=0.0012)
        P = C.get_verts3(o)
        P[:, 0] -= s * 0.0065          # band sits on the sleeve end
        C.set_verts3(o, P)
        o["layer"] = 2
        out.append(o)
    return out


def collar(f, mats, reach=0.030, drop=0.050, reach_front=0.012, nu=9, rows=4, thick=0.0045, back_fall=0.0,
           rounded=False):
    """White turned-down collar: two flaps from the neckline folding down onto the shoulders, pointed in front.
    reach / drop: how far the flaps spread over the shoulders / how low the front points fall. nu/rows/thick/
    rounded: a finer grid with a smooth (Bezier) roll instead of two flat planes; back_fall: the back of the collar
    falls down over the yoke instead of standing out as a flat shelf (Q65 button-up review)."""
    g = shirt_surface(f)
    flaps = []
    for s in (1, -1):
        V = []
        for i in range(nu):
            u = i / (nu - 1)                       # 0 front .. 1 back centre
            th_in = 0.04 + u * (math.pi - 0.04)
            th_out = 0.30 + u * (math.pi - 0.30)
            # inner edge hugs the neck just above the neckline
            d_in = np.array([s * math.sin(th_in), 0, math.cos(th_in)])
            y_in = 0.626 - 0.004 * u
            r_in = C.surface_along(f, np.array([0, y_in, 0.003]), d_in[None])[0] + 0.007
            p_in = np.array([0, y_in, 0.003]) + d_in * r_in
            # outer edge lies on the shirt; front points drop low
            y_out = 0.588 - drop * (1 - u) ** 2.2 + 0.004 * u - back_fall * u ** 1.5
            d_out = np.array([s * math.sin(th_out), 0, math.cos(th_out)])
            r_out = C.surface_along(g, np.array([0, y_out, 0.0]), d_out[None])[0] + 0.004
            back = 1 - 0.5 * u if back_fall else 1.0       # a falling back collar spreads less over the yoke
            r_out = min(r_out, r_in + reach * back + reach_front * (1 - u))
            p_out = np.array([0, y_out, 0.0]) + d_out * r_out
            p_out = C.project(lambda Q: g(Q) - 0.004, p_out[None], iters=10)[0]
            # fold ridge: above/outside the straight line
            p_mid = 0.55 * p_in + 0.45 * p_out
            radial = np.array([p_mid[0], 0, p_mid[2]])
            radial /= np.linalg.norm(radial)
            p_fold = p_in + np.array([0, 0.008, 0]) + radial * 0.006
            for v in range(rows):
                t = v / (rows - 1)
                if rounded:                          # quadratic Bezier in -> fold -> out: one smooth rolled curve
                    q = (1 - t) ** 2 * p_in + 2 * (1 - t) * t * (p_fold + radial * 0.004) + t * t * p_out
                elif t < 0.34:
                    q = p_in + (p_fold - p_in) * (t / 0.34)
                else:
                    tt = (t - 0.34) / 0.66
                    q = p_fold + (p_out - p_fold) * tt + radial * 0.006 * math.sin(math.pi * tt)
                V.append(q)
        F = []
        for i in range(nu - 1):
            for v in range(rows - 1):
                a = i * rows + v
                F.append([a, a + 1, a + rows + 1, a + rows] if s > 0 else [a, a + rows, a + rows + 1, a + 1])
        o = C.mesh_obj(f"collar_{'L' if s > 0 else 'R'}", np.array(V), F, mats["detail"])
        solidify(o, thick, 0)
        o["layer"] = 3
        flaps.append(o)
    return flaps


def placket(f, mats):
    g = shirt_surface(f)
    ys = np.linspace(SHIRT_HEM + 0.004, 0.592, 9)
    V = []
    for y in ys:
        for x in (-0.012, 0.0, 0.012):
            r = C.surface_along(g, np.array([x, y, 0.0]), np.array([[0, 0, 1.0]]))[0]
            V.append(np.array([x, y, r + 0.0012]))
    F = []
    for i in range(len(ys) - 1):
        for j in range(2):
            a = i * 3 + j
            F.append([a, a + 1, a + 4, a + 3])
    o = C.mesh_obj("placket", np.array(V), F, mats["main"])
    solidify(o, 0.0028, 1.0)
    o["layer"] = 3
    btn = []
    for y in (0.355, 0.43, 0.505):
        r = C.surface_along(g, np.array([0, y, 0.0]), np.array([[0, 0, 1.0]]))[0]
        c = np.array([0, y, r + 0.0045])
        bf = C.sd_ellipsoid(c, (0.0068, 0.0068, 0.0028))
        b = C.blob("button", bf, c, (0.0068, 0.0068, 0.0028), mats["detail"], res=2, relax=1)
        b["layer"] = 3
        btn.append(b)
    return [o] + btn


# ----------------------------------------------------------------- pants ----

def pants_off(P):
    return np.full(len(P), OFF_PANTS)


def build_pants(body, f, labels, mats):
    P = C.get_verts3(body)
    ok = np.array([lb.split("_")[0] in ("torso", "thigh", "shin", "foot") for lb in labels])
    vm = ok & (P[:, 1] <= PANTS_TOP) & (P[:, 1] >= PANTS_HEM - 0.012)
    pa = subset(body, vm, "pants", mats["pants"])

    def widen(P):
        P = P.copy()
        legs = P[:, 1] < 0.29
        s = np.where(P[:, 0] >= 0, 1.0, -1.0)
        ax = np.stack([s * 0.068, P[:, 1], np.full(len(P), 0.004)], axis=1)
        r = P - ax
        r[:, 1] = 0
        rl = np.linalg.norm(r, axis=1)
        y = P[:, 1]
        R = 0.0555 + 0.006 * np.clip((y - PANTS_HEM) / 0.18, 0, 1)
        w = smoothstep(0.29, 0.22, y) * legs
        tgt = np.maximum(rl, R)
        newr = rl + (tgt - rl) * w
        P = ax + r * (newr / np.maximum(rl, 1e-9))[:, None] + np.stack([0 * y, 0 * y, 0 * y], 1)
        P[:, 1] = y
        return P

    def snap(P, bnd):
        P = P.copy()
        hem = bnd & (P[:, 1] < 0.2)
        P[hem, 1] = PANTS_HEM
        return P

    inflate(pa, f, pants_off, iters=8, extra=widen, snap=snap)
    solidify(pa, 0.0035)
    pa["layer"] = 1
    return pa


def leg_cuffs(pa, mat, rw=0.0060, rh=0.014, out_push=0.003, lift=0.0075, n=40, segs=6, name="pcuff", y_max=0.15,
              box=1.0, gap_at=None):
    """Rolled trouser cuffs for the tilted Q61 hem: the hem loop is resampled by angle round the LEG AXIS, and the
    band cross-section is horizontal-radial x vertical (a tilted loop's centroid frame would lean the band into the
    leg at the back)."""
    P = C.get_verts3(pa)
    out = []
    for s in (1, -1):
        idx = opening_loop(pa, lambda c, s=s: c[1] < y_max and c[0] * s > 0)
        ring = clean_ring(P[idx], (s * LEG_X, LEG_Z), n=n, smooth=2)
        V, F = [], []
        for p in ring:
            d = np.array([p[0] - s * LEG_X, 0, p[2] - LEG_Z])
            d /= np.linalg.norm(d)
            base = p + d * out_push + np.array([0, lift, 0])
            for k in range(segs):
                a = 2 * math.pi * k / segs
                ca, sa = math.cos(a), math.sin(a)
                # box < 1: superellipse section = a FLAT cylinder band (rib), 1 = round roll
                ca, sa = math.copysign(abs(ca) ** box, ca), math.copysign(abs(sa) ** box, sa)
                V.append(base + d * rw * ca + np.array([0, rh * sa, 0]))
        skip = set()
        if gap_at is not None:          # open the band round one angle (side vent): drop the faces there
            th = np.arctan2((ring[:, 0] - s * LEG_X) * s, ring[:, 2] - LEG_Z)
            skip = {i for i in range(n) if abs(th[i] - gap_at[0]) < gap_at[1]}
        for i in range(n):
            if i in skip:
                continue
            for k in range(segs):
                a, b = i * segs + k, i * segs + (k + 1) % segs
                F.append([a, b, ((i + 1) % n) * segs + (k + 1) % segs, ((i + 1) % n) * segs + k])
        for i in skip:                  # cap the band ends at the vent (open tube ends read as dark squares)
            if (i - 1) % n not in skip:
                F.append([i * segs + k for k in range(segs)][::-1])
            if (i + 1) % n not in skip:
                F.append([((i + 1) % n) * segs + k for k in range(segs)])
        o = C.mesh_obj(f"{name}_{'L' if s > 0 else 'R'}", np.array(V), F, mat)
        C.fix_normals(o)
        o["layer"] = 1
        o["segs"] = segs
        out.append(o)
    return out


def pant_cuffs(pa, mats, out_push=0.002, rw=0.0075, lift=0.011):
    out = []
    for s in (1, -1):
        o = loop_band(f"pcuff_{'L' if s > 0 else 'R'}", pa, lambda c, s=s: c[1] < 0.15 and c[0] * s > 0,
                      rw, 0.014, mats["pants_cuff"], out_push=out_push)
        P = C.get_verts3(o)
        P[:, 1] += lift
        C.set_verts3(o, P)
        o["layer"] = 1
        out.append(o)
    return out


# ------------------------------------------------- trousers x shoes (Q61) ----
# Layer contract between EVERY long bottom and EVERY shoe (so any pair can be worn):
#   * the trouser hem is a tilted ring round the leg axis: HEM_Y_BACK at the back/sides, rising to HEM_Y_FRONT
#     over the instep (the trouser "breaks" on the shoe); it stops well above the sole;
#   * at and above that ring (minus SHOE_ENV_DROP) every shoe / boot vertex lies within SHOE_ENV_R of the leg axis
#     (heel counters / collars / boot shafts taper in to the ankle) -> shoe_envelope();
#   * the trouser leg flares to HEM_R (outer) at the hem: inner surface HEM_R - thickness >= SHOE_ENV_R + 4 mm,
#     so the shoe collar is always tucked INSIDE the hem -> trouser_hem().
LEG_X, LEG_Z = 0.068, 0.004
HEM_Y_BACK, HEM_Y_FRONT = 0.072, 0.100
SHOE_ENV_R = 0.052
SHOE_ENV_DROP = 0.012
HEM_R = 0.063
HEM_IN = 0.006       # less flare on the inner side of each leg (the two cuffs never touch between the legs)


def drop_faces(o, pred, any_vert=False):
    """Delete faces whose verts all (any_vert: any) satisfy pred(P three-space) (+ loose verts); keeps src_index."""
    P = C.get_verts3(o)
    m = pred(P)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.verts.ensure_lookup_table()
    test = any if any_vert else all
    dead = [f for f in bm.faces if test(m[v.index] for v in f.verts)]
    bmesh.ops.delete(bm, geom=dead, context="FACES_ONLY")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(o.data)
    bm.free()
    o.data.update()


def leg_polar(P):
    s = np.where(P[:, 0] >= 0, 1.0, -1.0)
    dx, dz = P[:, 0] - s * LEG_X, P[:, 2] - LEG_Z
    return s, np.arctan2(dx * s, dz), np.hypot(dx, dz)      # side, angle (0 = front, + = outer side), radius


def hem_y(theta):
    """Trouser hem height at angle theta round the leg axis (0 = toe direction)."""
    return HEM_Y_BACK + (HEM_Y_FRONT - HEM_Y_BACK) * smoothstep(0.2, 0.95, np.cos(theta))


def shoe_env_sdf(f, r_env=SHOE_ENV_R - 0.0015, drop=SHOE_ENV_DROP, k=0.012, cap=None):
    """Shoe SDF intersected (smooth max) with the Q61 envelope solid {r <= r_env} u {y <= hem_y - drop}: heel
    counters / collars / shafts taper smoothly in to the ankle above the trouser hem ring (no folds).
    cap (low shoes): the shoe ends `cap` above the hem ring, so its heel never levers out of the trouser leg
    when the foot flexes (run / sit)."""
    def g(P):
        _, th, r = leg_polar(P)
        env = np.minimum(r - r_env, P[:, 1] - (hem_y(th) - drop))
        d = C.smax_v(f(P), env, k)
        if cap is not None:
            d = C.smax_v(d, P[:, 1] - (hem_y(th) + cap), 0.006)
        return d
    return g


def shoe_envelope(P, r_env=SHOE_ENV_R, drop=SHOE_ENV_DROP, blend=0.032):
    """Clamp shoe points (three space) radially into the Q61 envelope above the hem ring (smooth blend below)."""
    P = np.array(P, float)
    s, th, r = leg_polar(P)
    ycut = hem_y(th) - drop
    w = smoothstep(ycut - blend, ycut, P[:, 1])
    rn = np.where(r > r_env, r_env + (r - r_env) * (1 - w), r)
    k = rn / np.maximum(r, 1e-9)
    P[:, 0] = s * LEG_X + (P[:, 0] - s * LEG_X) * k
    P[:, 2] = LEG_Z + (P[:, 2] - LEG_Z) * k
    return P


def trouser_hem(pa, y_knee=0.20, hem_r=HEM_R, flare_from=0.125):
    """Long trousers (Q61): squeeze the lower leg so its hem loop lands on the tilted hem ring hem_y(theta)
    (heights scale linearly between the knee and the hem), then flare the leg out to hem_r at the hem
    (outwards only). Call after any leg slimming, before cuffs/bands are swept along the hem loop."""
    P = C.get_verts3(pa)
    legs = P[:, 1] < y_knee
    s, th, r = leg_polar(P)
    y0 = PANTS_HEM
    yh = hem_y(th)
    t = np.clip((y_knee - P[:, 1]) / (y_knee - y0), 0, 1)        # 0 at knee .. 1 at the original hem
    P[:, 1] = np.where(legs, y_knee - t * (y_knee - yh), P[:, 1])
    s, th, r = leg_polar(P)
    u = np.clip((flare_from - P[:, 1]) / (flare_from - hem_y(th)), 0, 1)
    f = u * u * (3 - 2 * u) * legs
    hr = hem_r - HEM_IN * smoothstep(0.3, 0.9, -np.sin(th))
    tgt = np.maximum(r, r + (hr - r) * f)
    k = tgt / np.maximum(r, 1e-9)
    P[:, 0] = s * LEG_X + (P[:, 0] - s * LEG_X) * k
    P[:, 2] = LEG_Z + (P[:, 2] - LEG_Z) * k
    C.set_verts3(pa, P)


# ----------------------------------------------------------------- shoes ----

def shoe_sdf(s):
    heel = C.sd_ellipsoid((s * 0.068, 0.050, -0.024), (0.047, 0.046, 0.052))
    toe = C.sd_ellipsoid((s * 0.069, 0.040, 0.046), (0.050, 0.036, 0.068))

    def upper(P):
        d = C.smin_v(heel(P), toe(P), 0.035)
        return C.smax_v(d, 0.022 - P[:, 1], 0.006)

    def sole(P):
        Q = P.copy()
        Q[:, 1] = 0.036
        foot = C.smin_v(heel(Q), toe(Q), 0.035) - 0.004
        return C.smax_v(foot, np.abs(P[:, 1] - 0.015) - 0.015, 0.007)

    def toecap(P):
        return C.smax_v(upper(P) - 0.0025, 0.078 - P[:, 2], 0.010)
    return upper, sole, toecap


def build_shoes(mats):
    """Canvas sneakers: coloured upper, white rubber toe cap, chunky white sole, laces."""
    out = []
    for s in (1, -1):
        up, so, tc = shoe_sdf(s)
        tag = "L" if s > 0 else "R"
        u = C.blob(f"shoe_{tag}", up, (s * 0.068, 0.052, 0.012), (0.056, 0.047, 0.1), mats["shoe"], res=5, relax=4)
        b = C.blob(f"sole_{tag}", so, (s * 0.068, 0.015, 0.012), (0.058, 0.022, 0.105), mats["sole"], res=5, relax=4)
        t = C.blob(f"shoe_toecap_{tag}", tc, (s * 0.069, 0.036, 0.096), (0.045, 0.03, 0.03), mats["sole"], res=4,
                   relax=3)
        parts = [u, b, t]
        # laces: three short bars across the instep, on the upper surface
        for k, z in enumerate((0.012, 0.030, 0.048)):
            pts = []
            for x in (-0.016, 0.0, 0.016):
                r = C.surface_along(up, np.array([s * 0.068 + x, 0.03, z]), np.array([[0, 1.0, 0]]))[0]
                pts.append(np.array([s * 0.068 + x, 0.03 + r + 0.001, z]))
            parts.append(C.tube(f"lace_{tag}{k}", pts, [0.0032] * 3, mats["sole"], segs=6))
        for o in parts:
            o["layer"] = 1
        out += parts
    return out


# --------------------------------------------------------- hidden faces ----

def rest_bvh(objs, solid=False):
    """BVH over objects' rest meshes (modifiers except armature/solidify unless solid)."""
    verts, polys = [], []
    dg = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        saved = []
        for m in o.modifiers:
            if m.type == "ARMATURE" or (m.type == "SOLIDIFY" and not solid):
                saved.append((m, m.show_viewport))
                m.show_viewport = False
        dg.update()
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        base = len(verts)
        verts += [o.matrix_world @ v.co for v in me.vertices]
        polys += [[base + i for i in p.vertices] for p in me.polygons]
        ev.to_mesh_clear()
        for m, sv in saved:
            m.show_viewport = sv
        dg.update()
    return BVHTree.FromPolygons(verts, polys)


def delete_covered(inner, outers, max_dist=0.045, erode=3, keep=None):
    """Delete inner-layer faces that are fully covered by the outer layers (ray along the vertex normal hits an
    outer layer within max_dist), eroded `erode` edge rings so a margin stays under every opening."""
    bvh = rest_bvh(outers, solid=True)
    me = inner.data
    n = len(me.vertices)
    cov = np.zeros(n, bool)
    for v in me.vertices:
        hit = bvh.ray_cast(v.co + v.normal * 0.0005, v.normal, max_dist)
        cov[v.index] = hit[0] is not None
    if keep is not None:
        cov &= ~keep
    E = C.edges_np(inner)
    for _ in range(erode):
        bad = np.zeros(n, bool)
        np.logical_or.at(bad, E[:, 0], ~cov[E[:, 1]])
        np.logical_or.at(bad, E[:, 1], ~cov[E[:, 0]])
        cov &= ~bad
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    dead = [f for f in bm.faces if all(cov[v.index] for v in f.verts)]
    before = len(bm.faces)
    bmesh.ops.delete(bm, geom=dead, context="FACES_ONLY")
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context="VERTS")
    bm.to_mesh(me)
    bm.free()
    me.update()
    return before, len(me.polygons)
