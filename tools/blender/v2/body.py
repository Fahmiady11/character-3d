"""v2 body: one continuous subdivision-cage body.

Cage = Skin-modifier quad cage over a stick skeleton (head+neck+torso+arms+5-finger hands+legs+feet)
-> Catmull-Clark x2 -> every vertex shrink-projected onto a designed implicit body (smooth union of
ellipsoids / round cones) + tangential relax. The result (~2.3k quads) is the export LOD; renders add a
further Catmull-Clark level on top.
"""
import math
import os

import bmesh
import bpy
import numpy as np

import common as C
import hands as HN

# ------------------------------------------------------------ shape spec ----
HEAD_C = np.array([0.0, 0.785, -0.005])   # head centre used for hair / face placement


HEAD_SPHERE = ((0, 0.790, -0.008), (0.166, 0.160, 0.162))   # the round chibi head (centre, radii)


def head_parts(p):
    """Round chibi head (body-sheet 'Round/Chibi', hair-sheet side/back): an almost spherical skull whose face
    curves with the sphere (no flat front), a small soft chin tucked inside the lower front and very soft cheeks
    that only round the lower face. `p` = tweak dict."""
    c, r = HEAD_SPHERE
    return [
        (C.sd_ellipsoid(c, (r[0] * p["hw"], r[1], r[2])), 0),
        # small soft chin: fills the lower front a little (stays within the sphere silhouette from the side)
        (C.sd_ellipsoid((0, 0.688, 0.040), (0.085 * p["hw"], 0.058, 0.090)), 0.045),
        # soft cheeks: a few mm of fullness under the eyes
        (C.sd_ellipsoid((0.068, 0.712, 0.072), (0.056, 0.048, 0.058)), 0.035),
        (C.sd_ellipsoid((-0.068, 0.712, 0.072), (0.056, 0.048, 0.058)), 0.035),
    ]


def side_parts(s, p):
    """Arm + leg primitives for side s (+1 left / -1 right)."""
    A = lambda x, y, z: (s * x, y, z)  # noqa: E731
    ay = 0.5575
    return {
        "shoulder": [(C.sd_cone(A(0.045, 0.553, 0), A(0.103, ay, 0), 0.050, 0.047), 0.035),
                     # square male shoulder cap (Q58 basis): a round deltoid that lifts the shoulder corner
                     (C.sd_ellipsoid(A(0.094, 0.564, -0.003), (0.044, 0.042, 0.048)), 0.02)],
        "uparm": [(C.sd_cone(A(0.103, ay, 0), A(0.203, ay, 0), 0.047, 0.039), 0.012)],
        # Q59: smooth forearm tapering to a clear wrist under a much bigger chunky hand (hands.HAND_SCALE)
        "forearm": [(C.sd_cone(A(0.203, ay, 0), A(0.282, ay, 0), 0.0375, 0.0265), 0.010)],
        # chubby legs (body-sheet proportions): full thighs, soft knee, round calf
        "thigh": [(C.sd_cone(A(0.070, 0.300, 0), A(0.068, 0.175, 0), 0.068, 0.053), 0.03)],
        "shin": [(C.sd_cone(A(0.068, 0.175, 0), A(0.068, 0.060, 0), 0.051, 0.040), 0.012),
                 (C.sd_ellipsoid(A(0.068, 0.140, -0.006), (0.050, 0.045, 0.052)), 0.02)],
        "foot": [(C.sd_ellipsoid(A(0.068, 0.036, 0.028), (0.041, 0.035, 0.064)), 0.022)],   # chubby
    }


TWEAK = {"hw": 1.0}


def build_parts(p=TWEAK):
    parts = {
        "head": head_parts(p),
        "neck": [(C.sd_cone((0, 0.590, 0), (0, 0.690, 0.005), 0.050, 0.050), 0.03)],   # short thick neck
        # soft barrel torso (male basis, Q58): broad square shoulder line, full chest, small round tummy
        "torso": [
            (C.sd_ellipsoid((0, 0.505, 0.000), (0.109, 0.100, 0.088)), 0),
            (C.sd_cone((-0.074, 0.566, -0.004), (0.074, 0.566, -0.004), 0.040, 0.040), 0.04),   # shoulder line
            (C.sd_ellipsoid((0, 0.400, 0.012), (0.121, 0.108, 0.104)), 0.06),   # tummy
            (C.sd_ellipsoid((0, 0.310, -0.004), (0.117, 0.078, 0.094)), 0.05),
        ],
    }
    for s, tag in ((1, "L"), (-1, "R")):
        for k, v in side_parts(s, p).items():
            parts[f"{k}_{tag}"] = v
        for k, v in HN.sdf_groups(s).items():
            parts[f"{k}_{tag}"] = v
    return parts


def group_sdf(prims):
    return C.union(*prims)


# blend radius between groups (group -> k)
JOIN_K = {"head": 0.035, "neck": 0.02, "shoulder": 0.03, "uparm": 0.012, "forearm": 0.010,
          "thigh": 0.035, "shin": 0.012, "foot": 0.016, **HN.JOIN}


def body_sdf(parts):
    order = ["torso", "neck", "head"] + [f"{k}_{t}" for t in "LR" for k in
                                         ("shoulder", "uparm", "forearm", "hand", "thumb", "index", "middle", "ring",
                                          "pinky", "thigh", "shin", "foot")]
    gs = [(group_sdf(parts[n]), JOIN_K.get(n.split("_")[0], 0)) for n in order]

    def f(P):
        d = gs[0][0](P)
        for g, k in gs[1:]:
            d = C.smin_v(d, g(P), k)
        return d
    return f, order


def labels_for(parts, order, P):
    D = np.stack([group_sdf(parts[n])(P) for n in order], axis=1)
    return [order[i] for i in D.argmin(axis=1)]


# ------------------------------------------------------------ skin cage ----

def skeleton():
    """Stick skeleton for the Skin modifier: (points, edges, radii)."""
    pts, rad, edges = [], [], []

    def add(p, r, parent=None):
        pts.append(p)
        rad.append(r)
        i = len(pts) - 1
        if parent is not None:
            edges.append((parent, i))
        return i

    pelvis = add((0, 0.29, 0), 0.10)
    belly = add((0, 0.38, 0), 0.11, pelvis)
    chest = add((0, 0.47, 0), 0.10, belly)
    sh = add((0, 0.555, 0), 0.087, chest)
    neck = add((0, 0.615, 0), 0.05, sh)
    h0 = add((0, 0.665, 0.0), 0.12, neck)
    h1 = add((0, 0.715, 0.0), 0.155, h0)
    h2 = add((0, 0.775, 0.0), 0.16, h1)
    h3 = add((0, 0.835, 0.0), 0.15, h2)
    add((0, 0.895, 0.0), 0.11, h3)
    for s in (1, -1):
        a = add((s * 0.07, 0.555, 0), 0.044, sh)
        a = add((s * 0.15, 0.5575, 0), 0.038, a)
        a = add((s * 0.203, 0.5575, 0), 0.033, a)
        a = add((s * 0.245, 0.5575, 0), 0.029, a)
        a = add((s * 0.283, 0.5575, 0), 0.024, a)
        HN.skin_nodes(add, s, a)
        hip = add((s * 0.068, 0.255, 0), 0.060, pelvis)
        k = add((s * 0.068, 0.175, 0), 0.050, hip)
        k = add((s * 0.068, 0.115, 0), 0.046, k)
        an = add((s * 0.068, 0.06, 0), 0.038, k)
        add((s * 0.068, 0.03, 0.085), 0.03, an)
    return pts, edges, rad


def skin_cage(levels=2):
    pts, edges, rad = skeleton()
    me = bpy.data.meshes.new("skeleton")
    me.from_pydata([tuple(C.to_bl(p)) for p in pts], edges, [])
    obj = C.link(bpy.data.objects.new("skeleton", me))
    sk = obj.modifiers.new("skin", "SKIN")
    sk.use_smooth_shade = True
    sk.branch_smoothing = 0.0
    for i, sv in enumerate(me.skin_vertices[0].data):
        sv.radius = (rad[i], rad[i])
        sv.use_root = i == 0
    C.add_subsurf(obj, levels, levels)
    cage = C.evaluated_copy(obj, "body")
    bpy.data.objects.remove(obj)
    return cage


REV10 = True   # body rev10 (Q65 domed tips / thumb seam, Q62 ear flare); the `else` values = rev9, kept for reference
TIP_KEEP = 0.7           # fingertip fine-level radius (x tip radius)
THUMB_FINE = () if REV10 else (2,)     # thumb segments kept at the finer level
TIP_SPLIT = 5e-5        # split tip faces larger than this (m2)


def tangential_relax(f, P, E, mask, iters=30, lam=0.5):
    """Laplacian smoothing with the normal component removed (+ re-projection): evens out the vertex spacing on
    the domed tips without contracting them (plain relaxation shrinks protrusions)."""
    for _ in range(iters):
        avg, _ = C.neighbors_avg(P, E)
        d = avg - P
        n = C.normals(f, P[mask])
        dm = d[mask]
        dm -= n * (dm * n).sum(1)[:, None]
        P[mask] += lam * dm
        P[mask] = C.project(f, P[mask], iters=6)
    return P


DOME_G = 1.6
THUMB_DOME_G = 1.25


def dome_remap(f, P, gamma=None):
    """Rev10 domed tips at zero triangle cost: slide the tip vertices along the finger's surface profile (dome
    arc + shaft) towards the apex, s' = s_max (s / s_max)^gamma, so the few cap vertices spread over the round
    tip instead of one apex vertex on a cone (pointy) or a flat cut (square)."""
    g = DOME_G if gamma is None else gamma
    for side in ("Left", "Right"):
        for fn in HN.FINGERS:
            Q, r0, r1 = HN.chain(side, fn)
            ax = Q[3] - Q[2]
            L = np.linalg.norm(ax)
            ax = ax / L
            d = P - Q[3]
            a = d @ ax
            rv = d - np.outer(a, ax)
            rho = np.linalg.norm(rv, axis=1)
            q = np.pi / 2 * r1
            sv = np.where(a > 0, r1 * np.arctan2(rho, np.maximum(a, 1e-9)), q - a)
            smax = q + 0.8 * L
            m = (sv < smax) & (rho < r0 * 1.15) & (a > -L)
            if not m.any():
                continue
            u = rv[m] / np.maximum(rho[m], 1e-9)[:, None]
            s2 = smax * (sv[m] / smax) ** (THUMB_DOME_G if fn == "Thumb" else g)
            phi = np.minimum(s2 / r1, np.pi / 2)
            back = np.maximum(s2 - q, 0)
            Pn = Q[3] + np.outer(np.cos(phi) * r1 - back, ax) + u * (np.sin(phi) * r1)[:, None]
            P[m] = C.project(f, Pn, iters=12)
    return P


APEX_R = 1.0
THUMB_APEX_R = 0.6


def split_apex(body, f):
    """Rev10: one extra ring on each finger cap (faces within APEX_R x tip radius of the dome apex)."""
    bm = bmesh.new()
    bm.from_mesh(body.data)
    apex = []
    for side in ("Left", "Right"):
        for fn in HN.FINGERS:              # + thumbs (review: polygon dome on the thumb tip)
            Q, r0, r1 = HN.chain(side, fn)
            ax = (Q[3] - Q[2]) / np.linalg.norm(Q[3] - Q[2])
            apex.append((Q[3] + ax * r1, r1 * (THUMB_APEX_R if fn == "Thumb" else APEX_R)))
    sel = []
    for fc in bm.faces:
        c = fc.calc_center_median()
        p = np.array([c.x, c.z, -c.y])
        if any(np.linalg.norm(p - a) < r for a, r in apex):
            sel.append(fc)
    if sel:
        edges = list({e for fc in sel for e in fc.edges})
        bmesh.ops.subdivide_edges(bm, edges=edges, cuts=1, use_grid_fill=True)
        bmesh.ops.triangulate(bm, faces=[fc for fc in bm.faces if len(fc.verts) > 4])
        bm.verts.ensure_lookup_table()
        P = np.array([[v.co.x, v.co.z, -v.co.y] for v in bm.verts])
        P = C.project(f, P, iters=12)
        for v, p in zip(bm.verts, P):
            v.co = (p[0], -p[2], p[1])
    bm.to_mesh(body.data)
    bm.free()


def finger_tip_mask(P, grow=1.0):
    """Rev10 (Q65 domed tips): vertices of the distal finger caps. Laplacian relaxation contracts these
    protrusions (tips shrank ~18 mm onto the finger walls = square-cut stumps), so they stay pinned to their
    projected positions on the round SDF tip."""
    m = np.zeros(len(P), bool)
    for side in ("Left", "Right"):
        for fn in HN.FINGERS[1:]:
            Q, r0, r1 = HN.chain(side, fn)
            ax = Q[3] - Q[2]
            L = np.linalg.norm(ax)
            ax = ax / L
            d = P - Q[2]
            a = d @ ax
            rho = np.linalg.norm(d - np.outer(a, ax), axis=1)
            m |= (a > (0.25 - 0.6 * (grow - 1)) * L) & (rho < r0 * 1.4)
    return m


def reduce_hands(body):
    """Hands get one Catmull-Clark level less than the rest (budget ~1.5k tris/hand): un-subdivide the finger
    and palm region of the skin cage once (|x| beyond the wrist); fingertips keep the finer level (domed tips)."""
    bm = bmesh.new()
    bm.from_mesh(body.data)
    tips = HN.tip_points()

    thumbs = [HN.chain(sd, "Thumb") for sd in ("Left", "Right")]

    def near_thumb(p):
        for P, r0, _ in thumbs:      # whole thumb keeps the finer level: round sausage + domed tip (no box stump)
            for i in THUMB_FINE:         # distal (+ middle in rev10) segment + tip
                a, b = P[i], P[i + 1]
                t = np.clip((p - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
                if np.linalg.norm(p - (a + t * (b - a))) < r0 * 1.5:
                    return True
        return False

    def near_tip(co):
        p = np.array([co.x, co.z, -co.y])
        return any(np.linalg.norm(p - t) < r * TIP_KEEP for t, r in tips) or near_thumb(p)
    sel = [v for v in bm.verts if abs(v.co.x) > 0.292 and not near_tip(v.co)]
    bmesh.ops.unsubdivide(bm, verts=sel, iterations=2)
    bm.to_mesh(body.data)
    bm.free()


def build_body(p=TWEAK):
    parts = build_parts(p)
    f, order = body_sdf(parts)
    body = skin_cage(2)
    reduce_hands(body)
    P = C.get_verts3(body)
    P = C.project(f, P)
    E = C.edges_np(body)
    tipfix = finger_tip_mask(P) if REV10 else np.zeros(len(P), bool)
    P = C.relax_project(f, P, E, iters=8, lam=0.5, fixed=tipfix if tipfix.any() else None)
    # hands: the skin-cage branches (palm / thenar / fingers off the wrist) and the resolution seam leave folded
    # faces after projection = a cut line across the back of the hand. Extra relaxation on the hands + untangling
    # the remaining folds makes the surface seamless (hand review, Q59).
    P = C.relax_project(f, P, E, iters=24, lam=0.4, fixed=(np.abs(P[:, 0]) < 0.262) | tipfix)
    if REV10:
        P = dome_remap(f, P)
    C.set_verts3(body, P)
    split_tip_faces(body, f, TIP_SPLIT)
    if REV10:
        split_apex(body, f)
        C.set_verts3(body, dome_remap(f, C.get_verts3(body)))
    E = C.edges_np(body)
    C.fix_normals(body)
    untangle(body, f, E)
    body.data.polygons.foreach_set("use_smooth", [True] * len(body.data.polygons))
    return body, f, parts, order


def split_tip_faces(body, f, max_area=5e-5, passes=None):
    """After projection, finger/thumb end caps can be a few stretched faces (flat box stump): split faces near the
    tips larger than max_area (m2) and re-project the new vertices onto the surface."""
    bm = bmesh.new()
    bm.from_mesh(body.data)
    ends = [t for t, r in HN.tip_points()]
    rad = [0.022 for t, r in HN.tip_points()]
    for _ in range(passes or 1):
        big = []
        for fc in bm.faces:
            c = fc.calc_center_median()
            p = np.array([c.x, c.z, -c.y])
            if fc.calc_area() > max_area and any(np.linalg.norm(p - t) < rr for t, rr in zip(ends, rad)):
                big.append(fc)
        if not big:
            break
        edges = list({e for fc in big for e in fc.edges})
        bmesh.ops.subdivide_edges(bm, edges=edges, cuts=1, use_grid_fill=True)
        bmesh.ops.triangulate(bm, faces=[fc for fc in bm.faces if len(fc.verts) > 4])
        bm.verts.ensure_lookup_table()
        P = np.array([[v.co.x, v.co.z, -v.co.y] for v in bm.verts])
        P = C.project(f, P, iters=12)
        for v, p in zip(bm.verts, P):
            v.co = (p[0], -p[2], p[1])
    bm.to_mesh(body.data)
    bm.free()


def folded_faces(body, f=None):
    """Faces whose normal opposes their vertices' (area-weighted) normals: folds left by the skin-cage resolution
    seam at the wrist (reduce_hands boundary)."""
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.normal_update()
    bad = []
    for fc in bm.faces:
        vn = fc.normal * 0
        for v in fc.verts:
            vn += v.normal
        if vn.length > 0 and fc.normal.dot(vn.normalized()) < 0.2:
            bad.append(fc.index)
    bm.free()
    return np.array(bad, int)


def untangle(body, f, E, rounds=40):
    """Smooth + re-project the vertices of folded faces (and their 1-ring) until no face is folded: removes the
    crease/cut line at the wrist / thumb base (hand review, Q59)."""
    me = body.data
    nbr = [[] for _ in range(len(me.vertices))]
    for a, b in E:
        nbr[a].append(b)
        nbr[b].append(a)
    for r in range(rounds):
        bad = folded_faces(body, f)
        if len(bad) == 0:
            break
        vs = set()
        for i in bad:
            for v in me.polygons[i].vertices:
                vs.add(v)
                vs.update(nbr[v])
        idx = np.array(sorted(vs))
        P = C.get_verts3(body)
        avg, _ = C.neighbors_avg(P, E)
        P[idx] += 0.5 * (avg[idx] - P[idx])
        if r % 2 == 1:
            P[idx] = C.project(f, P[idx], iters=12)
        C.set_verts3(body, P)
        me.update()
    print("[body] untangle rounds", r, "folded left", len(folded_faces(body, f)))


def refine_head(body, f, y_min=0.655):
    """One extra grid cut on the head faces only (export resolution where it matters), re-projected."""
    bm = bmesh.new()
    bm.from_mesh(body.data)
    # three y == blender z
    sel = [e for e in bm.edges if min(e.verts[0].co.z, e.verts[1].co.z) > y_min]
    bmesh.ops.subdivide_edges(bm, edges=sel, cuts=1, use_grid_fill=True, quad_corner_type="INNER_VERT")
    bm.to_mesh(body.data)
    bm.free()
    P = C.get_verts3(body)
    P = C.project(f, P)
    head = P[:, 1] > y_min - 0.01
    E = C.edges_np(body)
    for _ in range(4):
        avg, _ = C.neighbors_avg(P, E)
        newP = P.copy()
        newP[head] += 0.5 * (avg[head] - P[head])
        P = C.project(f, newP, iters=12)
    C.set_verts3(body, P)
    C.fix_normals(body)        # grid-fill subdivision leaves mixed winding
    body.data.polygons.foreach_set("use_smooth", [True] * len(body.data.polygons))


def paint_blush(body, parts):
    f_head = group_sdf(parts["head"])
    P = C.get_verts3(body)
    me = body.data
    attr = me.attributes.new("blush", "FLOAT", "POINT")
    w = np.zeros(len(P))
    for s in (1, -1):
        c, _ = head_surface(f_head, (s * 0.088, 0.722 - HEAD_C[1], 0.14))
        d = np.linalg.norm(P - c, axis=1) / 0.034
        w = np.maximum(w, np.clip(1 - d, 0, 1) ** 1.3 * 0.75)
    attr.data.foreach_set("value", w)


def head_surface(f_head, d):
    """Point + normal on the head surface along direction d from HEAD_C."""
    d = np.asarray(d, float)
    d = d / np.linalg.norm(d)
    r = C.surface_along(f_head, HEAD_C, d[None])[0]
    p = HEAD_C + d * r
    n = C.normals(f_head, p[None])[0]
    return p, n


EAR_A, EAR_B = 0.034, 0.040
EAR_FLARE = 17.5 if REV10 else 0.0      # rev10 (Q62 ears read small): back rim swings out about the front root
EAR_RIM_ADD = 0.0025 if REV10 else 0.0  # rev10: thicker rolled rim


def ear_frame(f_head, s):
    """(centre, out, up, fwd) of the C-ear (shared with hair.ear_frames). With EAR_FLARE the ear is rotated about a
    vertical axis through its front root so the back rim stands off the head."""
    p, n = head_surface(f_head, (s * 1.0, 0.752 - HEAD_C[1] - 0.0, -0.07))
    out = np.array([s * 1.0, 0.0, 0.30])      # faces a little forward: the back rim flares off the head
    out /= np.linalg.norm(out)
    up = np.array([0, 1.0, 0])
    fwd = np.cross(out, up) * s
    fwd /= np.linalg.norm(fwd)
    if fwd[2] < 0:
        fwd = -fwd
    ec = p + np.array([s * 1.0, 0, 0]) * 0.011      # attached flush to the skull
    if EAR_FLARE:
        a = math.radians(-s * EAR_FLARE)
        Ry = np.array([[math.cos(a), 0, math.sin(a)], [0, 1, 0], [-math.sin(a), 0, math.cos(a)]])
        piv = ec + fwd * EAR_A * 0.8
        ec = piv + Ry @ (ec - piv)
        out, fwd = Ry @ out, Ry @ fwd
    return ec, out, up, fwd


EAR_V3 = True          # Q72 anatomical chibi clay ear (helix / antihelix / concha / tragus / lobe)
EAR_TRIS = 1040         # per-ear triangle target after the union remesh


EAR_V4 = True          # Q72 review: parametric ring-grid ear (clean analytic forms, concentric quads)


def _ss(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def ear_v4(f_head, s, mat, NS=32, NR=10, NB=6):
    """Q72: ear front = height field over the ear outline on a polar ring grid (concentric quad loops), relief =
    helix roll + scapha groove + antihelix ridge (with upper crus) + concha bowl + tragus tab + plump lobe; the
    rim folds over into a thick rounded back shell that sinks into the skull (no plate, no gaps)."""
    ec, out, up, fwd = ear_frame(f_head, s)
    A, B = EAR_A * 1.05, EAR_B * 1.05
    phi = np.linspace(0, 2 * np.pi, NS, endpoint=False)       # 0 = towards the face (+fwd), 90 = up

    def g(x, c, w):
        return np.exp(-((x - c) / w) ** 2)

    def height(t, ph):
        deg = np.degrees(ph) % 360
        # helix present over the top, back and down to the lobe; fades out at the front (the C opens to the face),
        # except an upper-front root that runs into the head
        hel = _ss(25, 70, deg) * (1 - _ss(300, 335, deg))
        u, v = np.cos(ph) * t, np.sin(ph) * t                  # normalised ear-plane coords
        h = 0.0065 * (1 - t ** 3)                               # soft dome base
        h += hel * (0.0110 * g(t, 0.90, 0.085))                 # helix roll (thick C-rim)
        h -= hel * (0.0040 * g(t, 0.745, 0.05))                 # scapha groove inside the helix
        ah = _ss(95, 125, deg) * (1 - _ss(235, 265, deg))
        h += ah * 0.0062 * g(t, 0.60, 0.07)                     # antihelix ridge
        h += 0.0045 * np.exp(-(((u - 0.12) / 0.20) ** 2 + ((v - 0.58) / 0.09) ** 2))   # upper crus (Y)
        bowl = np.exp(-(((u - 0.18) / 0.30) ** 2 + ((v + 0.12) / 0.32) ** 2))
        h -= 0.0125 * bowl                                      # concha bowl (deep, smooth)
        h += 0.0090 * np.exp(-(((u - 0.74) / 0.12) ** 2 + ((v + 0.14) / 0.15) ** 2))    # tragus tab
        h += 0.0030 * np.exp(-(((u + 0.02) / 0.35) ** 2 + ((v + 0.90) / 0.16) ** 2))    # plump lobe
        return h

    def outline(ph):
        """Ear silhouette: fuller top/back, narrower lobe, indented at the front (C opens towards the face)."""
        d = (math.degrees(ph) + 180) % 360 - 180
        r = 1.0 - 0.20 * math.exp(-(d / 38.0) ** 2)            # front indent
        r -= 0.10 * math.exp(-((d + 95) / 40.0) ** 2)          # lobe narrower
        return r

    V, ring_idx = [], []
    # front rings (t from a small inner ring to the rim)
    ts = np.linspace(0.08, 1.0, NR)
    for t in ts:
        idx = []
        for ph in phi:
            dp = np.pi / NS
            h = 0.5 * height(t, ph) + 0.25 * (height(t, ph - dp) + height(t, ph + dp))   # smooth along the rim
            rr = outline(ph)
            q = ec + out * h + fwd * (math.cos(ph) * A * t * rr) + up * (math.sin(ph) * B * t * rr)
            idx.append(len(V))
            V.append(q)
        ring_idx.append(idx)
    # rim fold + back shell: rounded lip, then back towards the skull, shrinking and sinking (thick back)
    h_rim = np.array([height(1.0, ph) for ph in phi])
    for j in range(1, NB + 1):
        a = j / NB
        w = a * math.pi / 2                           # quarter-circle profile: convex rounded back, no flat plane
        tt = 1.0 + 0.045 * math.sin(2 * w) - 0.30 * (1 - math.cos(w))
        depth = h_rim * math.cos(w) - 0.020 * math.sin(w) ** 1.3
        idx = []
        for k, ph in enumerate(phi):
            rr = outline(ph)
            q = ec + out * depth[k] + fwd * (math.cos(ph) * A * tt * rr) + up * (math.sin(ph) * B * tt * rr)
            idx.append(len(V))
            V.append(q)
        ring_idx.append(idx)
    F = []
    for r0, r1 in zip(ring_idx[:-1], ring_idx[1:]):
        for k in range(NS):
            F.append([r0[k], r0[(k + 1) % NS], r1[(k + 1) % NS], r1[k]])
    c = len(V)
    V.append(ec + out * (height(0.0, 0.0) - 0.0005))           # centre of the concha
    for k in range(NS):
        F.append([c, ring_idx[0][(k + 1) % NS], ring_idx[0][k]])
    cb = len(V)
    V.append(ec - out * 0.016)                                  # back cap (buried in the skull)
    last = ring_idx[-1]
    for k in range(NS):
        F.append([cb, last[k], last[(k + 1) % NS]])
    ear = C.mesh_obj(f"ear_{'L' if s > 0 else 'R'}", np.array(V), F, mat)
    ear.data.polygons.foreach_set("use_smooth", [True] * len(ear.data.polygons))
    C.fix_normals(ear, outward_from=ec - out * 0.006)
    ear["no_subsurf"] = True
    return ear


def ear_v3(f_head, s, mat):
    """Q72 (ref-ear.jpg): stylised anatomical clay ear in the ear_frame (same size / position / 17.5 deg flare).
    Primitives (shell, helix C-rim tube, antihelix ridge, tragus tab, plump lobe, root blend into the skull) are
    unioned by a voxel remesh; the concha bowl is carved with a boolean; then smoothed and decimated."""
    ec, out, up, fwd = ear_frame(f_head, s)
    A, B = EAR_A, EAR_B
    parts_ = []

    def P(o=0.0, u=0.0, f=0.0):
        return ec + out * o + up * u + fwd * f
    R = np.stack([out, up, fwd], axis=0)

    def ell(name, c, r, res=2):
        return C.blob(name, C.local(C.sd_ellipsoid((0, 0, 0), r), c, out, up, fwd), c, r, mat, res=res, relax=1, R=R)
    # shell (flattened disc) + root that sinks into the head (soft transition to the jaw behind the ear)
    parts_.append(ell("e_shell", P(0.003, -0.002, -0.002), (0.0085, B * 1.02, A * 0.95)))
    parts_.append(ell("e_root", P(-0.008, -0.006, 0.004), (0.015, B * 0.90, A * 0.78)))
    parts_.append(ell("e_mound", P(0.000, -0.002, -A * 0.55), (0.016, B * 0.80, A * 0.45)))   # thick rounded back
    # helix: continuous C-rim from the upper front root, over the top and back, down into the lobe
    th = np.radians(np.linspace(40, 285, 20))
    # upper front root: the rim sinks into the head (crus of the helix) instead of ending in a stub
    root = lambda t: float(np.clip((math.degrees(t) - 40) / 30, 0, 1))
    pts = [P((0.0125 + 0.0020 * math.sin(t)) * root(t) - 0.006 * (1 - root(t)), math.sin(t) * B * 1.02 - 0.004 * (1 - root(t)),
             math.cos(t) * A * 0.98) for t in th]
    hr = [(0.0095 + 0.0020 * max(0.0, -math.cos(t)), 0.0115 + 0.0025 * max(0.0, -math.cos(t))) for t in th]
    parts_.append(C.tube("e_helix", pts, hr, mat, segs=12, ups=[out] * len(pts)))
    # antihelix: soft ridge inside the helix (Y fork reduced to one smooth arc for chibi)
    th2 = np.radians(np.linspace(110, 250, 12))
    pts2 = [P(0.0135, 0.006 + math.sin(t) * B * 0.60, -0.005 + math.cos(t) * A * 0.54) for t in th2]
    parts_.append(C.tube("e_antihelix", pts2, [0.0070] * len(pts2), mat, segs=10))
    crus = [P(0.0135, 0.006 + math.sin(t) * B * 0.60, -0.005 + math.cos(t) * A * 0.54) for t in np.radians([118])][0]
    parts_.append(C.tube("e_crus", [crus, P(0.0125, B * 0.70, A * 0.30)], [0.0060, 0.0045], mat, segs=10))
    # tragus tab in front of the concha, plump lobe at the bottom
    parts_.append(ell("e_tragus", P(0.0085, -0.008, A * 0.80), (0.0070, 0.0095, 0.0068)))
    parts_.append(ell("e_lobe", P(0.0070, -B * 0.88, 0.003), (0.0110, 0.0135, 0.0150)))
    import bpy
    bpy.ops.object.select_all(action="DESELECT")
    for o in parts_:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts_[0]
    with bpy.context.temp_override(active_object=parts_[0], selected_editable_objects=parts_, object=parts_[0]):
        bpy.ops.object.join()
    ear = parts_[0]
    ear.name = ear.data.name = f"ear_{'L' if s > 0 else 'R'}"
    m = ear.modifiers.new("vx", "REMESH")
    m.mode, m.voxel_size = "VOXEL", 0.0011
    with bpy.context.temp_override(object=ear, active_object=ear):
        bpy.ops.object.modifier_apply(modifier=m.name)
    # concha bowl: carve an ellipsoid between antihelix and tragus (shallow, open towards the tragus)
    cc = ell("e_concha", P(0.0165, -0.008, 0.010), (0.0135, 0.0170, 0.0145), res=3)
    b = ear.modifiers.new("bool", "BOOLEAN")
    b.operation, b.object, b.solver = "DIFFERENCE", cc, "EXACT"
    with bpy.context.temp_override(object=ear, active_object=ear):
        bpy.ops.object.modifier_apply(modifier=b.name)
    bpy.data.objects.remove(cc)
    m = ear.modifiers.new("vx2", "REMESH")
    m.mode, m.voxel_size = "VOXEL", 0.0012
    with bpy.context.temp_override(object=ear, active_object=ear):
        bpy.ops.object.modifier_apply(modifier=m.name)
    sm = ear.modifiers.new("sm", "SMOOTH")
    sm.factor, sm.iterations = 0.6, 5
    with bpy.context.temp_override(object=ear, active_object=ear):
        bpy.ops.object.modifier_apply(modifier=sm.name)
    # drop what is buried in the skull (> 3 mm under the head surface): the back merges cleanly
    import bmesh
    Pv = C.get_verts3(ear)
    bur = f_head(Pv) < -0.003
    bm = bmesh.new()
    bm.from_mesh(ear.data)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if bur[v.index]], context="VERTS")
    bm.to_mesh(ear.data)
    bm.free()
    n = sum(len(p.vertices) - 2 for p in ear.data.polygons)
    if n > EAR_TRIS:
        d = ear.modifiers.new("dec", "DECIMATE")
        d.ratio = EAR_TRIS / n
        with bpy.context.temp_override(object=ear, active_object=ear):
            bpy.ops.object.modifier_apply(modifier=d.name)
    sm = ear.modifiers.new("sm2", "LAPLACIANSMOOTH")      # even out decimation lumps, keep the volume
    sm.lambda_factor, sm.iterations, sm.use_volume_preserve = 0.8, 8, True
    with bpy.context.temp_override(object=ear, active_object=ear):
        bpy.ops.object.modifier_apply(modifier=sm.name)
    ear.data.polygons.foreach_set("use_smooth", [True] * len(ear.data.polygons))
    C.fix_normals(ear, outward_from=ec - out * 0.02)
    ear["no_subsurf"] = True
    return ear


def ears_nose(parts, mats):
    f_head = group_sdf(parts["head"])
    objs = []
    # nose: small round 3D nose
    p, n = head_surface(f_head, (0, 0.722 - HEAD_C[1], 0.16))
    nc = p + n * 0.010     # Q62: bigger round ball nose
    nf = C.sd_ellipsoid(nc, (0.026, 0.023, 0.021))
    objs.append(C.blob("nose", nf, nc, (0.026, 0.023, 0.021), mats["skin"], res=3, relax=2))
    # C ears (body-sheet): a thick rim tube running round the back/top/bottom, open towards the face, around a
    # sunken concha -> the hollow reads from the side; the root sinks into the head.
    if EAR_V4:
        for s in (1, -1):
            objs.append(ear_v4(f_head, s, mats["skin"]))
        return objs
    if EAR_V3:
        for s in (1, -1):
            objs.append(ear_v3(f_head, s, mats["skin"]))
        return objs
    for s in (1, -1):
        # Q62: larger rounded C-ears centred at eye height (eyes at y .762), clearly visible below the hair
        ec, out, up, fwd = ear_frame(f_head, s)
        A, Bv = EAR_A, EAR_B                         # rim centre-line half-axes (fwd, up): rounder, bigger
        th = np.radians(np.linspace(70, 360 - 58, 12))   # 0 deg = towards the face: the C opens there
        pts = [ec + out * (0.003 + 0.002 * math.sin(t)) + fwd * (math.cos(t) * A) + up * (math.sin(t) * Bv
               + 0.002 * math.cos(t)) for t in th]
        k = np.linspace(0, 1, len(pts))
        radii = [(0.0125 + EAR_RIM_ADD + 0.0025 * math.sin(math.pi * t),
                  (0.0125 + EAR_RIM_ADD + 0.0025 * math.sin(math.pi * t)) * 1.35)
                 for t in k]                          # (in-plane, along `out`): a fat rolled rim
        rim = C.tube(f"ear_rim_{'L' if s > 0 else 'R'}", pts, radii, mats["skin"], segs=6,
                     ups=[out] * len(pts))
        cc = ec - out * 0.006 + fwd * 0.003
        cr = (0.0150, 0.036, 0.032)
        concha = C.local(C.sd_ellipsoid((0, 0, 0), cr), cc, out, up, fwd)
        R = np.stack([out, up, fwd], axis=0)
        cup = C.blob(f"ear_{'L' if s > 0 else 'R'}", concha, cc, cr, mats["skin"], res=2, relax=1, R=R)
        objs.append(rim)
        o = cup
        objs.append(o)
    return objs


def face_features(parts, mats):
    """Render-only face stand-ins (the app paints the face from its atlas): eyes, highlights, lids, brows, mouth."""
    f_head = group_sdf(parts["head"])
    objs = []
    for s in (1, -1):
        p, n = head_surface(f_head, (s * 0.074, 0.754 - HEAD_C[1], 0.155))
        up = np.array([0, 1.0, 0])
        side = np.cross(up, n)
        side /= np.linalg.norm(side)
        up2 = np.cross(n, side)
        R = np.stack([side, up2, n], axis=0)
        # same footprint as the app's face atlas (features.ts: iris rx .046, ry .062 x EYE_SCALE 1.26 of the
        # 0.33 m plate -> 19 x 26 mm half-axes, ~1/6 of the head height)
        c = p - n * 0.002
        er = (0.0220, 0.0295, 0.0070)     # Q62: larger bead eyes (= atlas EYE_SCALE 1.42)
        ef = C.local(C.sd_ellipsoid((0, 0, 0), er), c, side, up2, n)
        objs.append(C.blob("eye", ef, c, er, mats["eye"], res=3, relax=2, R=R))
        hc = p + n * 0.0035 + up2 * 0.011 + side * 0.007 * s
        hf = C.sd_ellipsoid(hc, (0.0055, 0.0065, 0.003))
        objs.append(C.blob("eye_hl", hf, hc, (0.0055, 0.0065, 0.003), mats["white"], res=2, relax=0))
        # brow arc
        pts = []
        for t in np.linspace(-1, 1, 5):     # Q62: short thick brows
            q, qn = head_surface(f_head, (s * 0.074 + t * 0.025, 0.818 - HEAD_C[1] + 0.005 * (1 - t * t), 0.15))
            pts.append(q + qn * 0.003)
        objs.append(C.tube("brow", pts, [0.0075, 0.0098, 0.0104, 0.0098, 0.0075], mats["brow"], segs=6))
    # mouth: small smile
    pts = []
    for t in np.linspace(-1, 1, 5):
        q, qn = head_surface(f_head, (t * 0.031, 0.688 - HEAD_C[1] - 0.007 * (1 - t * t), 0.16))
        pts.append(q + qn * 0.0005)
    objs.append(C.tube("mouth", pts, [0.0022, 0.003, 0.0033, 0.003, 0.0022], mats["mouth"], segs=6))
    # soft rosy blush (atlas 'blush' cheeks): thin pink discs just above the skin under the outer eyes
    blush = C.material("blush", "#ee9a8e", 0.8)
    for s in (1, -1):
        p, n = head_surface(f_head, (s * 0.098, 0.712 - HEAD_C[1], 0.13))
        up = np.array([0, 1.0, 0])
        side = np.cross(up, n)
        side /= np.linalg.norm(side)
        up2 = np.cross(n, side)
        R = np.stack([side, up2, n], axis=0)
        c = p - n * 0.0008
        br = (0.020, 0.013, 0.0018)
        bf = C.local(C.sd_ellipsoid((0, 0, 0), br), c, side, up2, n)
        objs.append(C.blob("blush", bf, c, br, blush, res=2, relax=1, R=R))
    for o in objs:
        o["render_only"] = True
    return objs
