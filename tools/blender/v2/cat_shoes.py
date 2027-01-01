"""Catalog category SHOES (slot `shoes`). Owns public/parts/v2/shoes/.

  blender -b --factory-startup -P tools/blender/v2/cat_shoes.py -- [--out public/parts/v2] [--only v2-sneakers]

Sneakers (clothing-sheet 'Sneakers', canvas low-top): geometry for the big details (Q53) - canvas upper, white
rubber toe cap, chunky white sole with a dark foxing stripe, padded collar, tongue, 4 eyelet pairs + criss-cross
laces; baked normal maps for the fine ones (Q53b) - canvas weave, stitching around the toe cap / along the sole /
beside the eyelet rows, sole tread line + vulcanised ribbing, toe-cap grain.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

import clothes as CL  # noqa: E402
import common as C  # noqa: E402
import normalmaps as NMP  # noqa: E402
import pipeline as PL  # noqa: E402
import rig as RG  # noqa: E402

FX = 0.068                 # foot axis x (per side)
TOECAP_Z = 0.082           # toe cap starts here (Q62 ref: big rounded white rubber cap over the front third)
EYE_Z = (0.056, 0.0445, 0.033, 0.0215, 0.010, -0.0015)   # 6 eyelet rows, toe -> ankle
EYE_DX = 0.0175
TEAL, YELLOW, LACE, WHITE = "#5cc3b6", "#f1dc78", "#f2dcb0", "#f3f0e8"     # Q62 turnaround colourway (authored defaults)
LACE_Z = (0.072, 0.058, 0.044)                             # 3 chunky lace bars on the instep, toe -> ankle
LACE_HALF, LACE_R = 0.026, 0.0054
BOOT_ENV_R = 0.0545        # boot shafts: the rev-5 calf + padding; long trousers' leg inner side is >= 0.0595
SOLE_H = 0.019             # sneaker sole half-thickness (Q62: chunky white sole)
SNEAKER_CAP = 0.009       # low top: heel counter ends this far above the trouser hem ring (Q61)
_n = np.array([0.0, -0.60, 1.0])
TEAL_BAND_N = _n / np.linalg.norm(_n)                      # diagonal teal band: |P.n - C| < W (planes -> clean edges)
TEAL_BAND_C = (0.035 - 0.60 * 0.060) / np.linalg.norm(_n)  # rises FORWARD from the sole to under the laces (Q62 ref)
TEAL_BAND_W = 0.030 / np.linalg.norm(_n)
YELLOW_Z, YELLOW_Y = 0.004, 0.058                          # yellow collar band: behind z and above y
HEEL_Z, HEEL_Y0 = -0.060, 0.036                           # teal heel patch: behind z, above y (clean lower edge)


def top_point(f, x, z, y0=0.03):
    r = C.surface_along(f, np.array([x, y0, z]), np.array([[0, 1.0, 0]]))[0]
    p = np.array([x, y0 + r, z])
    return p, C.normals(f, p[None])[0]


def enclose_foot(upper0, base, s, pad=0.0035, ytop=0.078):
    """Every shoe upper ENCLOSES the foot: smooth union with the body's foot inflated by `pad` (below the ankle,
    this side only) - a lowered toe box or heel cap never lets the instep poke through."""
    cx = s * FX

    def foot(P):
        d = base.f(P) - pad
        d = C.smax_v(d, P[:, 1] - ytop, 0.006)
        return C.smax_v(d, np.hypot(P[:, 0] - cx, P[:, 2] - 0.03) - 0.11, 0.004)
    return lambda P: C.smin_v(upper0(P), foot(P), 0.010)


def shoe_sdf(s, base=None):
    """clothes.shoe_sdf with a taller heel counter and sides and a fuller toe box (less slipper-flat)."""
    heel = C.sd_ellipsoid((s * 0.068, 0.056, -0.024), (0.048, 0.054, 0.054))
    toe = C.sd_ellipsoid((s * 0.069, 0.039, 0.058), (0.055, 0.033, 0.082))      # chunky, longer + lower toe box (Q62)

    def upper0(P):
        d = C.smin_v(heel(P), toe(P), 0.04)
        return C.smax_v(d, 0.028 - P[:, 1], 0.006)
    upper = CL.shoe_env_sdf(enclose_foot(upper0, base, s) if base is not None else upper0, cap=SNEAKER_CAP)       # Q61: tapers in to the ankle above the trouser hem ring

    def sole(P):
        Q = P.copy()
        Q[:, 1] = 0.036
        foot = C.smin_v(heel(Q), toe(Q), 0.035) - 0.004
        return C.smax_v(foot, np.abs(P[:, 1] - SOLE_H) - SOLE_H, 0.007)      # thick chunky sole

    def toecap(P):
        return C.smax_v(upper(P) - 0.0025, TOECAP_Z - P[:, 2], 0.010)
    return upper, sole, toecap


def sneaker_parts(s, mats, base=None):
    up, so, tc = shoe_sdf(s, base)
    tag = "L" if s > 0 else "R"
    cx = s * FX
    teal = C.material("main.012", TEAL, 0.6, sheen=0.3)          # new names: C.material reuses existing ones
    yellow = C.material("accent.012", YELLOW, 0.6, sheen=0.3)
    parts = []
    white = C.material("detail.013", WHITE, 0.6, sheen=0.2)
    # rubber toe cap = the front of the upper itself, raised 1.8 mm with a soft step (a separate cap shell left flat
    # shards / z-fighting at its back edge); its colour edge is a bisect loop like the panels
    def up_cap(P):
        return up(P) - 0.0026 * CL.smoothstep(TOECAP_Z - 0.002, TOECAP_Z + 0.003, P[:, 2])
    upper = C.blob(f"shoe_{tag}", up_cap, (cx, 0.056, 0.015), (0.057, 0.052, 0.112), white, res=5, relax=4)
    # Q62 colourway: white quarters, ONE diagonal teal band over the lacing + a teal heel patch (main region), yellow
    # collar band (accent). The upper is first BISECTED along the panel planes so every colour edge is a straight
    # clean loop (face-centre assignment on the blob cage gave stair-stepped edges)
    split_panels(upper, [(TEAL_BAND_N, TEAL_BAND_C - TEAL_BAND_W), (TEAL_BAND_N, TEAL_BAND_C + TEAL_BAND_W),
                         ((0, 0, 1.0), YELLOW_Z), ((0, 1.0, 0), YELLOW_Y), ((0, 0, 1.0), HEEL_Z),
                         ((0, 0, 1.0), TOECAP_Z), ((0, 1.0, 0), HEEL_Y0)])
    assign_faces(upper, teal, lambda Q: (np.abs(Q @ TEAL_BAND_N - TEAL_BAND_C) < TEAL_BAND_W) & (Q[:, 2] < TOECAP_Z) |
                 ((Q[:, 2] < HEEL_Z) & (Q[:, 1] < YELLOW_Y) & (Q[:, 1] > HEEL_Y0)))
    assign_faces(upper, yellow, lambda Q: (Q[:, 2] < YELLOW_Z) & (Q[:, 1] > YELLOW_Y))
    assign_faces(upper, mats["sole"], lambda Q: Q[:, 2] > TOECAP_Z)
    parts.append(upper)
    parts.append(C.blob(f"sole_{tag}", so, (cx, SOLE_H, 0.014), (0.060, SOLE_H + 0.007, 0.108), mats["sole"], res=4,
                        relax=4))
    # padded collar: a rolled rim lying ON the upper round the back 3/4 of the ankle opening (low top)
    pts, rr = [], []
    for th in np.radians(np.linspace(78, 282, 13)):
        yc = min(0.090 - 0.010 * max(0.0, math.cos(th)), CL.HEM_Y_BACK + SNEAKER_CAP - 0.004)
        o3 = np.array([cx, yc, -0.012])
        d = np.array([math.sin(th) * s, 0, math.cos(th)])
        rad = C.surface_along(up, o3, d[None])[0]
        q = o3 + d * (rad + 0.0004)
        if base is not None:            # the tube's inner side never sinks into the Achilles / ankle skin (rest check)
            for _ in range(8):
                gap = float(base.f(q[None])[0]) - (0.0042 + 0.0008)
                if gap >= 0:
                    break
                q = q + d * (-gap + 0.0002)
        pts.append(q)
        rr.append(0.0042)
    parts.append(C.tube(f"shoe_collar_{tag}", pts, rr, yellow, segs=5))
    # tongue: a pad lying on the instep under the laces + its padded tab standing up in front of the ankle
    pt, nt = top_point(up, cx, 0.052)
    fwd = np.array([0, 0, 1.0]) - nt * nt[2]
    fwd /= np.linalg.norm(fwd)
    side_ax = np.cross(nt, fwd)
    tcen = pt + nt * 0.0016
    tr = (0.0185, 0.0030, 0.026)
    tf = C.local(C.sd_ellipsoid((0, 0, 0), tr), tcen, side_ax, nt, fwd)
    parts.append(C.blob(f"shoe_tongue_{tag}", tf, tcen, tr, white, res=2, relax=4,
                        R=np.stack([side_ax, nt, fwd])))
    tab_c = np.array([cx, 0.084, CL.LEG_Z + 0.0435 + 0.0045])       # in FRONT of the ankle (shin skin r ~0.043)
    ax_t = np.array([0, math.cos(0.25), math.sin(0.25)])           # leaning slightly forward
    fw_t = np.array([0, -math.sin(0.25), math.cos(0.25)])
    trb = (0.0160, 0.0095, 0.0038)
    tfb = C.local(C.sd_ellipsoid((0, 0, 0), trb), tab_c, np.array([1.0, 0, 0]), ax_t, fw_t)
    parts.append(C.blob(f"shoe_tongue_tab_{tag}", tfb, tab_c, trb, white, res=2, relax=4,
                        R=np.stack([np.array([1.0, 0, 0]), ax_t, fw_t])))
    # Q62 chunky laces: 3 fat cream bars straight across the instep over the tongue (no visible eyelets)
    for k, z in enumerate(LACE_Z):
        pts = []
        for x in np.linspace(-1, 1, 5):
            p, n = top_point(up, cx + x * LACE_HALF, z)
            pts.append(p + n * (0.0048 + 0.0010 * (1 - x * x)))
        parts.append(C.tube(f"lace_{tag}{k}", pts, [LACE_R] * len(pts), yellow, segs=6))
    for o in parts:
        o["layer"] = 1
    return parts


def split_panels(o, planes, f=None):
    """Bisect mesh o along planes [(normal, c)] given in three space (n . P = c), keeping both sides: colour panel
    edges then follow straight clean edge loops. With the SDF f the mesh is first subdivided once (smooth, projected
    back onto f) so NO subdivision runs after the cut - a subsurf over the cut n-gons wiggled the colour edges into
    a zig-zag (Q65 review)."""
    import bmesh
    if f is not None:
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=1, use_grid_fill=True, smooth=1.0)
        bm.to_mesh(o.data)
        bm.free()
        C.set_verts3(o, C.project(f, C.get_verts3(o)))
    bm = bmesh.new()
    bm.from_mesh(o.data)
    for n, c in planes:
        n = np.asarray(n, float)
        n = n / np.linalg.norm(n)
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=C.to_bl(n * c), plane_no=C.to_bl(n))
    bm.to_mesh(o.data)
    bm.free()
    o.data.update()


def assign_faces(o, mat, pred):
    """Give faces whose centre (three space) satisfies pred a second material slot."""
    o.data.materials.append(mat)
    k = len(o.data.materials) - 1
    cen = C.np_from_bl(np.array([p.center[:] for p in o.data.polygons]))
    m = pred(cen)
    for p, hit in zip(o.data.polygons, m):
        if hit:
            p.material_index = k


def clear_skin(P, base, gap=0.0006):
    """Shoe verts the envelope clamp pressed into the leg (Achilles / ankle back is wider than the envelope there)
    go back out along the body normal: foot never shows through the shoe at rest."""
    if base is None:
        return P
    d = base.f(P)
    bad = d < gap
    if bad.any():
        P = P.copy()
        P[bad] += C.normals(base.f, P[bad]) * (gap - d[bad])[:, None]
    return P


def sneaker_planes():
    return [(TEAL_BAND_N, TEAL_BAND_C - TEAL_BAND_W), (TEAL_BAND_N, TEAL_BAND_C + TEAL_BAND_W),
            ((0, 0, 1.0), YELLOW_Z), ((0, 1.0, 0), YELLOW_Y), ((0, 0, 1.0), HEEL_Z), ((0, 0, 1.0), TOECAP_Z),
            ((0, 1.0, 0), HEEL_Y0)]


def snap_seams(o, planes, tol=0.004):
    """Colour-panel seam verts back ONTO their cut plane after subdivision / decimation (subsurf smoothing pulled
    the cut loop into a zig-zag): straight clean panel edges in the shipped mesh."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(o.data)
    seam = sorted({v.index for e in bm.edges if len({f.material_index for f in e.link_faces}) > 1 for v in e.verts})
    bm.free()
    if not seam:
        return
    P = C.get_verts3(o)
    N = np.array([np.asarray(n, float) / np.linalg.norm(n) for n, _ in planes])
    cc = np.array([c for _, c in planes])
    Q = P[seam]
    d = Q @ N.T - cc[None]                      # signed distance to every plane
    k = np.argmin(np.abs(d), 1)
    dk = d[np.arange(len(seam)), k]
    ok = np.abs(dk) < tol
    Q[ok] -= N[k[ok]] * dk[ok, None]
    P[seam] = Q
    C.set_verts3(o, P)


def envelope_post(baked, base, r_env=CL.SHOE_ENV_R):
    """Q61: every shoe vertex above the trouser hem ring lies inside the shared shoe envelope (clothes.shoe_envelope),
    so any long trouser's flared hem covers the collar / heel counter (applied at export LOD, after decimation)."""
    for b in baked:
        C.set_verts3(b, clear_skin(CL.shoe_envelope(C.get_verts3(b), r_env=r_env), base))
    return baked


def sneaker_hi_post(his, base):
    """HI upper = the cage subdivided (L1): its colour edges came out ragged (the bisect loops got smoothed). Re-cut
    the panel planes ON the smooth mesh and re-assign the panel materials by face centre -> crisp straight edges."""
    for b in his:
        if b.name.split(".")[0].removesuffix("_hi_x") not in ("shoe_L", "shoe_R"):
            continue
        split_panels(b, sneaker_planes())
        full = [m.name if m else "" for m in b.data.materials]

        def find(exact, prefix):           # exact build material name first (white + cap are both 'detail' regions)
            for i, n in enumerate(full):
                if n == exact:
                    return i
            return next((i for i, n in enumerate(full) if n.startswith(prefix)), 0)
        mi = {"detail": find("detail.013", "detail"), "main": find("main.012", "main"),
              "accent": find("accent.012", "accent"), "sole": find("detail.002", "detail")}
        cen = C.np_from_bl(np.array([p.center[:] for p in b.data.polygons]))
        teal = (np.abs(cen @ TEAL_BAND_N - TEAL_BAND_C) < TEAL_BAND_W) & (cen[:, 2] < TOECAP_Z) | \
            ((cen[:, 2] < HEEL_Z) & (cen[:, 1] < YELLOW_Y) & (cen[:, 1] > HEEL_Y0))
        yellow = (cen[:, 2] < YELLOW_Z) & (cen[:, 1] > YELLOW_Y)
        cap = cen[:, 2] > TOECAP_Z
        idx = np.full(len(cen), mi.get("detail", 0))
        idx[teal] = mi.get("main", idx[0])
        idx[yellow] = mi.get("accent", idx[0])
        idx[cap] = mi.get("sole", idx[0])
        b.data.polygons.foreach_set("material_index", idx.astype(np.int32))
        b.data.update()
    return his


def sneaker_post(baked, base):
    for b in baked:
        if b.name.split(".")[0].removesuffix("_x").removesuffix("_lod1").removesuffix("_hi") in ("shoe_L", "shoe_R"):
            snap_seams(b, sneaker_planes())
    return envelope_post(baked, base)


def sneaker_relief():
    def upper(P, N):
        x = P[:, 0] - np.where(P[:, 0] >= 0, FX, -FX)
        z, y = P[:, 2], P[:, 1]
        h = 0.00004 * (np.sin(2 * np.pi * x / 0.0011) * np.sin(2 * np.pi * (y + z) / 0.0011))   # canvas
        h += NMP.stitch_line(z - (TOECAP_Z - 0.004), x, depth=0.0003) * (y > 0.03)              # round the toe cap
        h += NMP.stitch_line(y - 0.042, z, depth=0.0003)                                         # along the sole
        h += NMP.stitch_line(y - 0.047, z, depth=0.00025)
        for sx in (1, -1):                                                                       # vamp / eyelet rows
            h += NMP.stitch_line(sx * x - (EYE_DX + 0.0075), z, depth=0.0003) * (z < 0.06) * (z > -0.01) * (y > 0.06)
        h += NMP.seam(z + 0.060, depth=0.0004) * (y > 0.03)                                     # heel seam
        return h

    def sole(P, N):
        y = P[:, 1]
        th = np.arctan2(P[:, 0] - np.where(P[:, 0] >= 0, FX, -FX), P[:, 2] - 0.019)
        h = -0.0006 * NMP.band(y - 0.010, 0.0011, 0.8)                                           # tread line
        h += 0.00012 * np.abs(np.sin(th * 120)) * (y > 0.004) * (y < 0.008)                     # vulcanised ribs
        h += 0.00004 * NMP.value_noise(P, 500.0)
        return h

    def toecap(P, N):
        return 0.00005 * NMP.value_noise(P, 700.0) + NMP.stitch_line(P[:, 2] - (TOECAP_Z + 0.002), P[:, 0],
                                                                       depth=0.0002) * (P[:, 1] > 0.03)
    return {"shoe_toecap": NMP.NM(toecap, 256), "shoe_L": NMP.NM(upper, 512), "shoe_R": NMP.NM(upper, 512),
            "sole_L": NMP.NM(sole, 512), "sole_R": NMP.NM(sole, 512)}


def sneakers(base):
    objs = sneaker_parts(1, base.mats, base) + sneaker_parts(-1, base.mats, base)
    for o in objs:              # Q61 envelope on the source too (checks run on source objects at export LOD)
        C.set_verts3(o, clear_skin(CL.shoe_envelope(C.get_verts3(o)), base))
    for o in objs:
        PL.weight_like_body(o, base)
        small = o.name.startswith(("lace", "shoe_L", "shoe_R"))      # upper: dense bisect loops already
        C.add_subsurf(o, 0, 1 if small else 2)
        RG.order_modifiers(o)
    return PL.Part("shoes", "v2-sneakers", "Sneakers", objs,
                   decimate={"sole_L": 0.44, "sole_R": 0.44, "shoe_tongue_tab": 0.6, "shoe_tongue": 0.6,
                             "shoe_collar": 0.5, "shoe_L": 0.80, "shoe_R": 0.80},
                   normal_maps=NMP.with_clay(sneaker_relief()), post_bake=sneaker_post, lod=0.75,
                   hi_post=sneaker_hi_post)   # LITE sole rim went 12-gon at 0.6


# ----------------------------------------------------------------------------- generic shoe builder ----
def foot_sdfs(s, toe_h=1.0, toe_len=1.0, heel_h=1.0, width=1.0, sole_t=0.015, bottom=0.022, sole_k=0.007,
              sole_grow=-0.004):
    """(upper0, sole) SDFs of a shoe round foot side s (three space). Shapes scale the sneaker last."""
    cx = s * FX
    heel = C.sd_ellipsoid((cx, 0.056 * heel_h, -0.024), (0.048 * width, 0.054 * heel_h, 0.054))
    toe = C.sd_ellipsoid((cx, 0.036 * toe_h, 0.050 * toe_len), (0.051 * width, 0.030 * toe_h, 0.074 * toe_len))

    def upper0(P):
        d = C.smin_v(heel(P), toe(P), 0.04)
        return C.smax_v(d, bottom - P[:, 1], 0.006)

    def sole(P):
        Q = P.copy()
        Q[:, 1] = 0.036
        foot = C.smin_v(heel(Q), toe(Q), 0.035) + sole_grow
        return C.smax_v(foot, np.abs(P[:, 1] - sole_t) - sole_t, sole_k)
    return upper0, sole


def boot_upper(s, base, upper0, shaft_top, pad=0.0045, r_env=BOOT_ENV_R):
    """Boot = shoe + a shaft hugging the lower leg (the body inflated by `pad`) up to shaft_top, all inside the
    Q61 envelope (r <= SHOE_ENV_R: any long trouser leg still covers it)."""
    cx = s * FX

    def shaft(P):
        d = base.f(P) - pad
        d = C.smax_v(d, np.hypot(P[:, 0] - cx, P[:, 2] - CL.LEG_Z) - 0.075, 0.004)
        d = C.smax_v(d, P[:, 1] - shaft_top, 0.004)
        return C.smax_v(d, 0.030 - P[:, 1], 0.004)

    enc = enclose_foot(upper0, base, s)

    def g(P):
        return C.smin_v(enc(P), shaft(P), 0.018)
    return CL.shoe_env_sdf(g, r_env=r_env, drop=0.0, k=0.006)


def front_bar(up, cx, y, half, lift=0.004, n=5):
    """Lace bar across the front of a boot shaft at height y (points on the surface + lift)."""
    pts = []
    for x in np.linspace(-1, 1, n):
        o = np.array([cx + x * half, y, CL.LEG_Z])
        r = C.surface_along(up, o, np.array([[0, 0, 1.0]]))[0]
        q = o + np.array([0, 0, r])
        pts.append(q + C.normals(up, q[None])[0] * (lift + 0.001 * (1 - x * x)))
    return pts


def leg_ring(up, cx, y, out, n=16, a0=0.0, a1=2 * np.pi):
    pts = []
    for a in np.linspace(a0, a1, n):
        d = np.array([math.sin(a) * np.sign(cx), 0, math.cos(a)])
        o = np.array([cx, y, CL.LEG_Z])
        r = C.surface_along(up, o, d[None], rmax=0.07)[0]
        pts.append(o + d * (r + out))
    return pts


def leather_relief(seams=(), tread=True, grain=0.00005, gloss=False):
    def upper(P, N):
        x = P[:, 0] - np.where(P[:, 0] >= 0, FX, -FX)
        h = grain * NMP.value_noise(P, 900.0 if not gloss else 300.0)
        h += NMP.stitch_line(P[:, 1] - 0.037, P[:, 2], depth=0.0003)                         # welt stitch
        for fn in seams:
            h += fn(P, x)
        return h

    def sole(P, N):
        y = P[:, 1]
        th = np.arctan2(P[:, 0] - np.where(P[:, 0] >= 0, FX, -FX), P[:, 2] - 0.019)
        h = 0.00004 * NMP.value_noise(P, 500.0)
        if tread:
            h += 0.00045 * np.sign(np.sin(th * 40)) * (y < 0.012)                           # lugs
        return h
    return {"shoe_L": NMP.NM(upper, 512), "shoe_R": NMP.NM(upper, 512), "sole_L": NMP.NM(sole, 512),
            "sole_R": NMP.NM(sole, 512)}


def toe_seam(P, x):
    """Moc / cap-toe seam: a U round the toe box top."""
    d = np.hypot(x / 0.032, (P[:, 2] - 0.060) / 0.040) - 1
    return NMP.seam(d * 0.03, depth=0.0005) * (P[:, 1] > 0.045)


def finish_shoes(objs, base, pid, label, relief, decimate, r_env=CL.SHOE_ENV_R):
    for o in objs:
        o["layer"] = 1
        C.set_verts3(o, CL.shoe_envelope(C.get_verts3(o), r_env=r_env))
    for o in objs:
        PL.weight_like_body(o, base)
        small = o.name.startswith(("lace", "hook", "buckle", "strap"))
        C.add_subsurf(o, 0, 1 if small else 2)
        RG.order_modifiers(o)
    return PL.Part("shoes", pid, label, objs, decimate=decimate, normal_maps=NMP.with_clay(relief),
                   post_bake=lambda baked, b: envelope_post(baked, b, r_env))


DEC = {"shoe_L": 0.42, "shoe_R": 0.42, "sole_L": 0.42, "sole_R": 0.42}
DEC_PANEL = {"sole_L": 0.42, "sole_R": 0.42}      # colour panels are face-assigned: keep the upper fine (clean borders)


def work_boots(base):
    """Boots / work boots (clothing-sheet): tan-brown leather lace-up ankle boots, padded dark collar, 5 lace bars
    with hooks, chunky dark lug sole, toe + heel seams."""
    leather = C.material("main.030", "#9a6136", 0.5, sheen=0.2)
    dark = C.material("accent.030", "#5a3a24", 0.55, sheen=0.2)
    solem = C.material("detail.030", "#3b2a1f", 0.7)
    lace = C.material("detail.031", "#d9b98a", 0.7)
    objs = []
    for s in (1, -1):
        tag, cx = ("L" if s > 0 else "R"), s * FX
        u0, so = foot_sdfs(s, toe_h=1.12, toe_len=1.02, width=1.03, sole_t=0.012)
        up = boot_upper(s, base, u0, 0.118)
        objs.append(C.blob(f"shoe_{tag}", up, (cx, 0.068, 0.010), (0.060, 0.070, 0.105), leather, res=5, relax=4))
        objs.append(C.blob(f"sole_{tag}", so, (cx, 0.012, 0.012), (0.060, 0.016, 0.108), solem, res=4, relax=3))
        objs.append(C.tube(f"collar_{tag}", leg_ring(up, cx, 0.114, 0.001, n=26), [0.0052] * 26, dark, segs=7))
        for k, y in enumerate(np.linspace(0.060, 0.106, 5)):
            objs.append(C.tube(f"lace_{tag}{k}", front_bar(up, cx, y, 0.016, lift=0.0022), [0.0024] * 5, lace,
                               segs=4))
    rel = leather_relief(seams=(toe_seam, lambda P, x: NMP.seam(np.abs(x) * 0 + P[:, 2] + 0.055, depth=0.0004)
                                * (P[:, 1] > 0.04)))
    return finish_shoes(objs, base, "v2-work-boots", "Work boots", rel, DEC, r_env=BOOT_ENV_R)


def winter_boots(base):
    """Heavy winter boots (clothing-sheet): brown suede lace-up boots with a thick cream fur cuff, dark lug sole."""
    suede = C.material("main.031", "#7b5537", 0.8, sheen=0.4)
    fur = C.material("accent.031", "#efe2c8", 0.9, sheen=0.6)
    solem = C.material("detail.032", "#33261d", 0.7)
    lace = C.material("detail.033", "#c9a77a", 0.7)
    objs = []
    for s in (1, -1):
        tag, cx = ("L" if s > 0 else "R"), s * FX
        u0, so = foot_sdfs(s, toe_h=1.15, toe_len=1.03, width=1.06, sole_t=0.013)
        up = boot_upper(s, base, u0, 0.108)
        objs.append(C.blob(f"shoe_{tag}", up, (cx, 0.064, 0.010), (0.062, 0.066, 0.106), suede, res=5, relax=4))
        objs.append(C.blob(f"sole_{tag}", so, (cx, 0.013, 0.012), (0.062, 0.017, 0.110), solem, res=4, relax=3))
        ring = leg_ring(up, cx, 0.104, 0.0030, n=18)          # sits ON the shaft top (outer <= 0.057 < trouser leg)
        objs.append(C.tube(f"fur_{tag}", ring, [(0.0100, 0.0042)] * 18, fur, segs=6,
                           ups=[np.array([0, 1.0, 0])] * 18))
        for k, y in enumerate(np.linspace(0.058, 0.090, 4)):
            objs.append(C.tube(f"lace_{tag}{k}", front_bar(up, cx, y, 0.017, lift=0.0024), [0.0026] * 5, lace,
                               segs=4))
    rel = leather_relief(grain=0.00012)
    rel.update({"fur_": NMP.NM(lambda P, N: 0.0006 * NMP.value_noise(P, 400.0) + 0.0003 * NMP.value_noise(P, 900.0),
                               256, max_tilt=0.6)})
    return finish_shoes(objs, base, "v2-winter-boots", "Winter boots", rel, DEC, r_env=BOOT_ENV_R)


RAIN_ENV_R = 0.0480      # rain-boot shaft: inside the slimmest long-trouser leg (jeans / trousers 4.9-5.2 cm at 0.10-0.12)


def rain_boots(base):
    """Rain boots (clothing-sheet): yellow rubber pull-on boots, matte clay finish, smooth mid shaft with a thin
    rolled lip, rounded toe, ONE clean flat sole (the upper's lower edge is buried in it: no stacked double sole)."""
    rub = C.material("main.032", "#f2c82c", 0.75, sheen=0.15)
    solem = C.material("accent.032", "#d9ab1c", 0.8)
    objs = []
    for s in (1, -1):
        tag, cx = ("L" if s > 0 else "R"), s * FX
        u0, so = foot_sdfs(s, toe_h=1.15, toe_len=1.0, width=1.05, sole_t=0.0068, bottom=0.010, sole_k=0.0025,
                           sole_grow=0.0020)
        up = boot_upper(s, base, u0, 0.104, pad=0.0040, r_env=RAIN_ENV_R)
        objs.append(C.blob(f"shoe_{tag}", up, (cx, 0.062, 0.010), (0.062, 0.066, 0.104), rub, res=5, relax=4))
        objs.append(C.blob(f"sole_{tag}", so, (cx, 0.0068, 0.012), (0.064, 0.010, 0.110), solem, res=4, relax=2))
        objs.append(C.tube(f"collar_{tag}", leg_ring(up, cx, 0.1005, -0.0012, n=26), [0.0024] * 26, rub, segs=6))
    rel = leather_relief(tread=True, grain=0.00006, gloss=False,
                         seams=(lambda P, x: NMP.seam(P[:, 1] - 0.020, depth=0.0005),))
    return finish_shoes(objs, base, "v2-rain-boots", "Rain boots", rel, DEC, r_env=RAIN_ENV_R + 0.0008)


def low_shoe(base, s, toe_h=0.95, toe_len=1.0, width=1.0, sole_t=0.010, cap=SNEAKER_CAP):
    u0, so = foot_sdfs(s, toe_h=toe_h, toe_len=toe_len, width=width, sole_t=sole_t)
    return CL.shoe_env_sdf(enclose_foot(u0, base, s), cap=cap), so


def loafers(base):
    """Casual loafers (clothing-sheet): tan leather slip-on with a raised moc-toe seam and a penny strap across
    the vamp, thin dark sole + heel."""
    leather = C.material("main.033", "#b8824e", 0.5, sheen=0.2)
    dark = C.material("accent.033", "#8a5a33", 0.55)
    solem = C.material("detail.034", "#5a3b25", 0.6)
    objs = []
    for s in (1, -1):
        tag, cx = ("L" if s > 0 else "R"), s * FX
        up, so = low_shoe(base, s, toe_h=0.92, toe_len=1.04, sole_t=0.008)
        objs.append(C.blob(f"shoe_{tag}", up, (cx, 0.050, 0.014), (0.057, 0.045, 0.108), leather, res=4, relax=4))
        objs.append(C.blob(f"sole_{tag}", so, (cx, 0.008, 0.014), (0.058, 0.012, 0.110), solem, res=4, relax=3))
        u = []
        for a in np.linspace(-1.2, 1.2, 11):                       # moc-toe U seam (raised welt)
            p, n = top_point(up, cx + 0.026 * math.sin(a), 0.052 + 0.034 * math.cos(a))
            u.append(p + n * 0.0012)
        objs.append(C.tube(f"lace_{tag}moc", u, [0.0020] * len(u), leather, segs=4))
        sp, sups = [], []
        for x in np.linspace(-1, 1, 7):
            p, n = top_point(up, cx + x * 0.027, 0.040)
            sp.append(p + n * 0.0018)
            sups.append(n)
        objs.append(C.tube(f"strap_{tag}", sp, [(0.0065, 0.0016)] * 7, dark, segs=4, ups=sups))
        objs.append(C.tube(f"collar_{tag}", leg_ring(up, cx, CL.HEM_Y_BACK + SNEAKER_CAP - 0.004, -0.0010, n=12,
                                                     a0=1.0, a1=2 * math.pi - 1.0), [0.0040] * 12, leather, segs=5))
    rel = leather_relief(tread=False, grain=0.00004)
    return finish_shoes(objs, base, "v2-loafers", "Loafers", rel, DEC)


def slip_ons(base):
    """Slip-ons / canvas shoes (clothing-sheet): red canvas, white rubber sole + toe bumper with a thin stripe,
    elastic side gores, no laces."""
    canvas = C.material("main.034", "#d6433a", 0.7, sheen=0.3)
    gore = C.material("accent.034", "#b23a33", 0.8)
    white = C.material("detail.035", "#f4f1ea", 0.55)
    objs = []
    for s in (1, -1):
        tag, cx = ("L" if s > 0 else "R"), s * FX
        up, so = low_shoe(base, s, toe_h=0.9, toe_len=1.02, sole_t=0.012)
        sh = C.blob(f"shoe_{tag}", up, (cx, 0.050, 0.014), (0.057, 0.046, 0.106), canvas, res=6, relax=4)
        assign_faces(sh, gore, lambda Q, cx=cx: (np.abs(np.abs(Q[:, 0] - cx) - 0.040) < 0.012)
                     & (Q[:, 1] > 0.052) & (np.abs(Q[:, 2] - 0.022) < 0.012))
        objs.append(sh)
        objs.append(C.blob(f"sole_{tag}", so, (cx, 0.012, 0.014), (0.058, 0.016, 0.108), white, res=4, relax=3))
        tc = lambda P, up=up: C.smax_v(up(P) - 0.0025, (TOECAP_Z + 0.004) - P[:, 2], 0.010)   # noqa: E731
        objs.append(C.blob(f"shoe_toecap_{tag}", tc, (cx, 0.036, 0.100), (0.045, 0.03, 0.03), white, res=3, relax=3))
        objs.append(C.tube(f"collar_{tag}", leg_ring(up, cx, CL.HEM_Y_BACK + SNEAKER_CAP - 0.004, -0.0010, n=14,
                                                     a0=0.7, a1=2 * math.pi - 0.7), [0.0036] * 14, canvas, segs=5))
    rel = sneaker_relief()
    rel.update({k: NMP.NM(lambda P, N, h=rel[k].height: h(P, N) + NMP.knit_rib(P[:, 2], amp=0.0003, pitch=0.0025)
                          * (P[:, 1] > 0.05) * (np.abs(P[:, 2] - 0.022) < 0.013), 512) for k in ("shoe_L", "shoe_R")})
    return finish_shoes(objs, base, "v2-slip-ons", "Slip-ons", rel, {**DEC_PANEL, "shoe_toecap": 0.8})


def running_shoes(base):
    """Running shoes (clothing-sheet): light-grey mesh upper with blue and orange overlay panels, chunky white
    midsole over a grey outsole, white criss-cross laces."""
    mesh = C.material("main.035", "#c9ccd2", 0.7, sheen=0.3)
    blue = C.material("accent.035", "#4b6fa6", 0.55, sheen=0.2)
    orange = C.material("accent.036", "#ef8a4c", 0.55)
    white = C.material("detail.036", "#f5f3ee", 0.55)
    objs = []
    for s in (1, -1):
        tag, cx = ("L" if s > 0 else "R"), s * FX
        up, so = low_shoe(base, s, toe_h=0.98, toe_len=1.02, sole_t=0.016)
        sh = C.blob(f"shoe_{tag}", up, (cx, 0.056, 0.014), (0.057, 0.050, 0.106), mesh, res=6, relax=4)
        assign_faces(sh, blue, lambda Q: (Q[:, 2] < -0.010) | ((Q[:, 2] > 0.080) & (Q[:, 1] < 0.055)))
        assign_faces(sh, orange, lambda Q: np.abs(Q[:, 2] - (0.020 + 0.55 * (Q[:, 1] - 0.045))) < 0.009)
        objs.append(sh)
        objs.append(C.blob(f"sole_{tag}", so, (cx, 0.016, 0.014), (0.059, 0.020, 0.108), white, res=4, relax=3))
        for k, z in enumerate((0.062, 0.048, 0.034, 0.020)):
            pts = []
            for x in np.linspace(-1, 1, 5):
                p, n = top_point(up, cx + x * 0.018, z)
                pts.append(p + n * (0.0030 + 0.0008 * (1 - x * x)))
            objs.append(C.tube(f"lace_{tag}{k}", pts, [0.0024] * 5, white, segs=4))
        objs.append(C.tube(f"collar_{tag}", leg_ring(up, cx, CL.HEM_Y_BACK + SNEAKER_CAP - 0.004, -0.0010, n=14,
                                                     a0=1.2, a1=2 * math.pi - 1.2), [0.0050] * 14, blue, segs=5))
    rel = sneaker_relief()
    rel.update({"shoe_L": NMP.NM(lambda P, N: 0.00010 * np.sin(P[:, 0] * 2400) * np.sin((P[:, 1] + P[:, 2]) * 2400),
                                 512),
                "shoe_R": NMP.NM(lambda P, N: 0.00010 * np.sin(P[:, 0] * 2400) * np.sin((P[:, 1] + P[:, 2]) * 2400),
                                 512)})
    return finish_shoes(objs, base, "v2-running-shoes", "Running shoes", rel, DEC_PANEL)


def foot_strap(f, c, e1, e2, th, lift, ends_down=0.0):
    """Strap centre line ON the foot: rays from c (inside the foot) along cos(t) e1 + sin(t) e2 for t in th, each
    stopped at the foot surface (rmax 7 cm: never reaches the other leg) and lifted `lift` off it. Returns points +
    surface normals (the flat strap's thickness axis) -> the strap hugs the foot, no floating."""
    th = np.asarray(th, float)
    d = np.cos(th)[:, None] * np.asarray(e1, float)[None] + np.sin(th)[:, None] * np.asarray(e2, float)[None]
    r = C.surface_along(f, c, d, rmax=0.07)
    S = np.asarray(c, float)[None] + d * r[:, None]
    N = C.normals(f, S)
    P = S + N * lift
    pts, ups = list(P), list(N)
    if ends_down:                                   # strap ends dive into the footbed
        pts = [pts[0] + np.array([0, -ends_down, 0])] + pts + [pts[-1] + np.array([0, -ends_down, 0])]
        ups = [ups[0]] + ups + [ups[-1]]
    return pts, ups


def strap_ribbon(name, f, pts, ups, W, T, gap, mat, closed=False, nu=4, proj=None):
    """Flat strap that follows the surface across its WIDTH too (a flat tube's edges dip into the skin on a
    concave crease, e.g. where the chibi foot meets the shin): every cross-section sample is projected onto f,
    bottom = surface + gap, top = bottom + 2T tapering to rounded edges. proj[i]=False: keep point i as given
    (strap ends that dive into the footbed)."""
    pts = [np.asarray(p, float) for p in pts]
    n = len(pts)
    proj = [True] * n if proj is None else proj
    us = np.linspace(-1.0, 1.0, nu)
    e = 0.35 + 0.65 * np.sqrt(np.clip(1 - us ** 4, 0, 1))
    V, F = [], []
    for i in range(n):
        t = pts[(i + 1) % n if closed else min(i + 1, n - 1)] - pts[(i - 1) % n if closed else max(i - 1, 0)]
        t /= np.linalg.norm(t)
        N = np.asarray(ups[i], float)
        b = np.cross(t, N)
        b /= np.linalg.norm(b)
        Q = pts[i][None] + b[None] * (us[:, None] * W)
        if proj[i]:
            Q = C.project(f, Q - N[None] * (gap + T))
            Nq = C.normals(f, Q)
            Q = Q + Nq * gap
        else:
            Nq = np.repeat(N[None], nu, 0)
        top = Q + Nq * (2 * T * e)[:, None]
        V += list(Q) + list(top[::-1])
    m = 2 * nu
    for i in range(n if closed else n - 1):
        i2 = (i + 1) % n
        for j in range(m):
            a0, a1 = i * m + j, i * m + (j + 1) % m
            F.append([a0, a1, i2 * m + (j + 1) % m, i2 * m + j])
    if not closed:
        F.append(list(range(m))[::-1])
        F.append([(n - 1) * m + j for j in range(m)])
    obj = C.mesh_obj(name, np.array(V), F, mat)
    C.fix_normals(obj)
    return obj


def sandal_bed(s, t=0.0065, grow=0.004, k=0.0035):
    """Sandal footbed: a thin slab (0..2t) a little wider / longer than the foot outline (the toe never sits on
    the rim), small edge round (thin clay edge, not a pillow)."""
    cx = s * FX
    heel = C.sd_ellipsoid((cx, 0.056, -0.026), (0.050, 0.054, 0.056))
    toe = C.sd_ellipsoid((cx, 0.036, 0.054), (0.053, 0.030, 0.078))

    def bed(P):
        Q = P.copy()
        Q[:, 1] = 0.036
        foot = C.smin_v(heel(Q), toe(Q), 0.035) - grow
        return C.smax_v(foot, np.abs(P[:, 1] - t) - t, k)
    return bed


def sandals(base):
    """Sandals (clothing-sheet): beige footbed sole, two wide tan straps over the foot + an ankle strap with a
    buckle and a heel strap (the foot shows). Every strap is projected onto the foot surface (foot_strap)."""
    bed = C.material("main.036", "#d9c09b", 0.7)
    strap_m = C.material("accent.037", "#b28a5f", 0.6, sheen=0.2)
    buckle = C.material("detail.037", "#c9b07a", 0.35)
    objs = []
    f = base.f
    GAP, T, W, WA = 0.0007, 0.0018, 0.0075, 0.0060      # skin gap, half thickness, half widths (foot / ankle)
    for s in (1, -1):
        tag, cx = ("L" if s > 0 else "R"), s * FX
        so = sandal_bed(s)
        objs.append(C.blob(f"sole_{tag}", so, (cx, 0.0065, 0.016), (0.064, 0.010, 0.116), bed, res=4, relax=3))
        # v6 layout (strict 0 / pairs 0). t1p asked for ONE straight forefoot band + instep band/X instead; tried
        # (0.056, 0.0, 1.55), (0.030, 0.30, 0.85) -> shredded in the foot/shin crease (shin front at z~0.055, toe dome
        # z 0.055..0.093). See docs/handoff/cb-s2.md.
        for k, (z0, tilt, wk) in enumerate(((0.080, 0.10, 1.25), (0.054, 0.0, 0.8))):
            e2 = np.array([0.0, math.cos(tilt), -math.sin(tilt)])              # "up" inside the strap plane
            c = np.array([cx, 0.016, z0])
            pts, ups = foot_strap(f, c, (s, 0, 0), e2, np.linspace(0.0, math.pi, 15), GAP + T, ends_down=0.006)
            pr = [False] + [True] * (len(pts) - 2) + [False]
            objs.append(strap_ribbon(f"strap_{tag}{k}", f, pts, ups, W * wk, T, GAP, strap_m, proj=pr))
        ca = np.array([cx, 0.050, 0.0])      # ankle strap low on the ankle: clear of the flex crease (idle/walk pokes)
        th = np.linspace(0.0, 2 * math.pi, 17)
        pts, ups = foot_strap(f, ca, (s, 0, 0), (0, 0, 1.0), th, GAP + 0.0015 + T)
        objs.append(strap_ribbon(f"strap_{tag}a", f, pts[:-1], ups[:-1], WA, T, GAP + 0.0015, strap_m, closed=True))
        hp, hu = [], []                                                        # heel strap: sole -> ankle ring
        for y in np.linspace(0.013, 0.046, 6):
            q, n = foot_strap(f, np.array([cx, y, 0.0]), (0, 0, -1.0), (s, 0, 0), [0.0], GAP + T)
            hp.append(q[0])
            hu.append(n[0])
        hp = [hp[0] + np.array([0, -0.006, 0])] + hp
        hu = [hu[0]] + hu
        objs.append(strap_ribbon(f"strap_{tag}h", f, hp, hu, WA, T, GAP, strap_m, proj=[False] + [True] * (len(hp) - 1)))
        q, n = foot_strap(f, ca, (s, 0, 0), (0, 0, 1.0), [0.35], GAP + 2 * T + 0.0027)
        bc, bn = q[0], n[0]
        objs.append(C.blob(f"buckle_{tag}", C.sd_box(bc, (0.0030, 0.0080, 0.0070), 0.0018), bc,
                           (0.0030, 0.0080, 0.0070), buckle, res=1, relax=0))
    rel = {"sole_L": NMP.NM(lambda P, N: 0.0001 * NMP.value_noise(P, 400.0), 256),
           "sole_R": NMP.NM(lambda P, N: 0.0001 * NMP.value_noise(P, 400.0), 256)}
    return finish_shoes(objs, base, "v2-sandals", "Sandals", rel, {"sole_L": 0.5, "sole_R": 0.5})


PRESETS = [sneakers, work_boots, loafers, sandals, rain_boots, running_shoes, slip_ons, winter_boots]


def build(base):
    """--only id1,id2 builds just those presets (pipeline keeps the others' manifest entries)."""
    only = PL.arg("--only")
    ids = only.split(",") if only else None
    return [f(base) for f in PRESETS if ids is None or f"v2-{f.__name__.replace('_', '-')}" in ids]


if __name__ == "__main__":
    PL.main("shoes", build)
