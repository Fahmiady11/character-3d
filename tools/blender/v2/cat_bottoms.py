"""Catalog category BOTTOMS (slot `bottom`): pants/skirts derived from the body. Owns public/parts/v2/bottom/.

  blender -b --factory-startup -P tools/blender/v2/cat_bottoms.py -- [--out public/parts/v2] [--only v2-jeans]

Jeans (clothing-sheet 'Jeans / Denim Pants'): geometry for the big details (Q53) - clean waistband, waistband
button, 5 belt loops, 4 copper rivets, rolled cuffs - and a baked normal map for the fine ones (Q53b) - denim
twill, front J-pockets (opening groove + stitch), fly J-stitch, coin pocket, back patch pockets, yoke, side seams
and inseams, double stitch on band/cuffs.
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
import export_parts as X  # noqa: E402
import rig as RG  # noqa: E402

LEG_X, LEG_Z = 0.068, 0.004          # leg axis (body.side_parts)
BAND_H = 0.0105
CUFF_LIFT = 0.0075
HEEL_FOLLOW, HEEL_FOLLOW_H = 0.45, 0.035   # back of the hem: foot weight share, strip height above the hem                   # rolled cuff centre above the hem loop (its lower lip hides the hem edge)                      # waistband half-height (below PANTS_TOP)


def clean_waistband(pa, mat, rw, rh=BAND_H, out_push=0.0010, name="waistband"):
    """Waistband swept along the waist opening resampled by angle (the body-face boundary leaves a jagged loop)."""
    idx = CL.opening_loop(pa, lambda c: c[1] > 0.3)
    P = C.get_verts3(pa)
    ax = P[idx].mean(0)
    ring = CL.clean_ring(P[idx], (ax[0], ax[2]), n=36, smooth=4, y=CL.PANTS_TOP)
    CL.snap_opening(pa, idx, ring)
    o = CL.sweep_ring(name, ring - np.array([0, rh * 0.80, 0]), rw, rh, mat, out_push=out_push)
    # the shell ends inside the band (its top half is the clean top edge; no ragged shell rim above it)
    CL.drop_faces(pa, lambda P: P[:, 1] > CL.PANTS_TOP - rh * 0.6)
    o["layer"] = 1
    return o


def snap_top(pa, y=CL.PANTS_TOP):
    """Waist opening: the stair-stepped body-face boundary becomes one clean level loop."""
    P = C.get_verts3(pa)
    bnd = CL.boundary_mask(pa) & (P[:, 1] > 0.3)
    P[bnd, 1] = y
    C.set_verts3(pa, P)


def ray_on(bvh, p, d, out=0.0):
    """Point on the mesh in `bvh` seen from p + d * 0.3 looking back along -d (three space) + out * normal."""
    d = np.asarray(d, float) / np.linalg.norm(d)
    hit = bvh.ray_cast(C.to_bl(np.asarray(p) + d * 0.3), -C.to_bl(d), 0.6)
    if hit[0] is None:
        return np.asarray(p, float), d
    q = C.np_from_bl(np.array([hit[0][:]]))[0]
    n = C.np_from_bl(np.array([hit[1][:]]))[0]
    return q + n * out, n


def front_pt(bvh, x, y, out=0.0):
    return ray_on(bvh, (x, y, 0.0), (0, 0, 1), out)


def back_pt(bvh, x, y, out=0.0):
    return ray_on(bvh, (x, y, 0.0), (0, 0, -1), out)


def curve(bvh, xy, side=front_pt, n=24):
    xy = np.asarray(xy, float)
    t = np.linspace(0, 1, len(xy))
    tt = np.linspace(0, 1, n)
    xs, ys = np.interp(tt, t, xy[:, 0]), np.interp(tt, t, xy[:, 1])
    return np.array([side(bvh, x, y)[0] for x, y in zip(xs, ys)])


def jeans_lines(bvh):
    """Stitch / seam polylines on the pants surface (three space)."""
    top = CL.PANTS_TOP - 2 * BAND_H
    L = {}
    for s, tag in ((1, "L"), (-1, "R")):
        # front J-pocket opening: from the band down and out to the side seam
        L[f"pocket_{tag}"] = curve(bvh, [(s * 0.050, top), (s * 0.060, top - 0.018), (s * 0.080, top - 0.034),
                                         (s * 0.103, top - 0.040), (s * 0.125, top - 0.040)])
        L[f"coin_{tag}"] = curve(bvh, [(s * 0.082, top - 0.004), (s * 0.084, top - 0.020), (s * 0.104, top - 0.022),
                                       (s * 0.106, top - 0.006)], n=12)
        # back patch pocket (pentagon outline) + yoke
        cx = s * 0.060
        L[f"bpocket_{tag}"] = curve(bvh, [(cx - 0.026, top - 0.016), (cx + 0.026, top - 0.016),
                                          (cx + 0.023, top - 0.052), (cx, top - 0.060), (cx - 0.023, top - 0.052),
                                          (cx - 0.026, top - 0.016)], side=back_pt, n=30)
        L[f"yoke_{tag}"] = curve(bvh, [(s * 0.002, top - 0.020), (s * 0.06, top - 0.008), (s * 0.125, top - 0.004)],
                                 side=back_pt, n=16)
    # fly J-stitch (on the wearer's left of centre)
    L["fly"] = curve(bvh, [(0.016, top), (0.016, 0.300), (0.010, 0.290), (0.000, 0.285)], n=20)
    return L


def jeans_relief(bvh, style="jeans"):
    lines = jeans_lines(bvh)
    if style != "jeans":        # chino: slant pockets + fly only (back pockets are geometry plates with their own map)
        lines = {k: v for k, v in lines.items() if k.startswith(("pocket", "fly"))}
    tw_amp = 0.00016 if style == "jeans" else 0.00006

    def twill(P):
        y = P[:, 1]
        leg = y < 0.285
        s = np.where(P[:, 0] >= 0, 1.0, -1.0)
        u_leg = np.arctan2(P[:, 2] - LEG_Z, np.abs(P[:, 0]) - LEG_X) * 0.06 * s
        u_hip = np.arctan2(P[:, 0], P[:, 2]) * 0.12
        u = np.where(leg, u_leg, u_hip)
        return NMP.weave_twill(u, y, amp=tw_amp, pitch=0.0019 if style == "jeans" else 0.0012) + \
            0.00004 * NMP.value_noise(P, 300.0)

    def pants(P, N):
        h = twill(P)
        for k, Lk in lines.items():
            d, s = NMP.polyline(P, Lk, closed=False)
            if k.startswith("pocket"):
                h += -0.0007 * NMP.band(d, 0.0016, 0.8)                       # opening edge groove
                h += NMP.stitch_line(d - 0.0045, s, depth=0.0003)
            elif k == "fly":
                h += NMP.seam(d, depth=0.0004) + NMP.stitch_line(d - 0.0035, s, depth=0.0003)
            elif k.startswith("bpocket"):
                h += NMP.stitch_line(d - 0.0012, s, depth=0.0003) + NMP.stitch_line(d - 0.0040, s, depth=0.0003)
            elif k.startswith("yoke"):
                h += NMP.seam(d, depth=0.0004) + NMP.stitch_line(d - 0.0035, s, depth=0.00025)
            else:
                h += NMP.stitch_line(d, s, depth=0.00025)
        ax = np.abs(P[:, 0])
        leg = P[:, 1] < 0.29
        # outseam (side of the leg, z ~ axis) and inseam
        h += NMP.seam(P[:, 2] - LEG_Z, depth=0.0004) * leg * (ax > LEG_X + 0.03)
        h += NMP.seam(P[:, 2] - LEG_Z, depth=0.0003) * leg * (ax < LEG_X - 0.03) * (P[:, 1] < 0.25)
        h += NMP.seam(P[:, 2] - LEG_Z, depth=0.0004) * (~leg) * (ax > 0.11)   # hip side seam
        return h

    def band(P, N):
        y = P[:, 1]
        u = np.arctan2(P[:, 0], P[:, 2]) * 0.12
        s = u
        h = NMP.weave_twill(u, y, amp=0.00014, pitch=0.0019)
        yc = CL.PANTS_TOP - BAND_H
        h += NMP.stitch_line(y - (yc + BAND_H * 0.62), s, depth=0.0003)
        h += NMP.stitch_line(y - (yc - BAND_H * 0.62), s, depth=0.0003)
        return h

    def cuff(P, N):
        y = P[:, 1]
        s = np.arctan2(P[:, 2] - LEG_Z, np.abs(P[:, 0]) - LEG_X) * 0.06
        _, th, _ = CL.leg_polar(P)
        yc = CL.hem_y(th) + CUFF_LIFT             # tilted Q61 hem
        return (NMP.weave_twill(s, y, amp=0.00014, pitch=0.0019) + NMP.stitch_line(y - (yc + 0.0085), s, depth=0.0003)
                + NMP.stitch_line(y - (yc - 0.0085), s, depth=0.0003))
    return {"pants": NMP.NM(pants, 1024), "waistband": NMP.NM(band, 512), "pcuff": NMP.NM(cuff, 512)}


def jeans_hardware(pa, bvh, mats):
    """Waistband, button, belt loops, rivets (geometry, Q53)."""
    out = []
    band = clean_waistband(pa, mats["pants"], 0.0030)
    out.append(band)
    yc = CL.PANTS_TOP - BAND_H
    copper = C.material("detail.005", "#b9824a", 0.45, sheen=0.1)
    # button on the band front
    p, n = front_pt(bvh, 0.0, yc, out=0.0058)
    R = np.stack([np.cross([0, 1.0, 0], n) / np.linalg.norm(np.cross([0, 1.0, 0], n)), [0, 1.0, 0], n])
    bf = C.local(C.sd_ellipsoid((0, 0, 0), (0.0062, 0.0062, 0.0020)), p, R[0], R[1], R[2])
    out.append(C.blob("jbutton", bf, p, (0.0062, 0.0062, 0.0020), copper, res=2, relax=1, R=R))
    # rivets: pocket top corners
    for s in (1, -1):
        for x, y in ((s * 0.122, yc - 2 * BAND_H + 0.002), (s * 0.052, yc - BAND_H - 0.004)):
            q, nq = front_pt(bvh, x, y, out=0.0006)
            rf = C.sd_ellipsoid(q, (0.0026, 0.0026, 0.0022))
            out.append(C.blob(f"rivet_{len(out)}", rf, q, (0.0026, 0.0026, 0.0022), copper, res=1, relax=0))
    # belt loops: flat straps over the band
    for az in (0.55, -0.55, 1.45, -1.45, math.pi):
        d = np.array([math.sin(az), 0, math.cos(az)])
        pts = []
        for y in (yc + BAND_H * 0.85, yc + BAND_H * 0.2, yc - BAND_H * 0.6, yc - BAND_H - 0.004):
            q, nq = ray_on(bvh, (0, y, 0), d, out=0.0)
            pts.append(q + d * 0.0050)
        o = C.tube(f"beltloop_{len(out)}", pts, [(0.0046, 0.0015)] * len(pts), mats["pants"], segs=6,
                   ups=[d] * len(pts))
        out.append(o)
    for o in out:
        o["layer"] = 1
    return out


STITCH_COL = "#d08a3a"     # contrast topstitching (detail region, colors[2])


def lift(bvh, pts, out=0.0008):
    """Snap points to the mesh in bvh and lift them `out` along its normal (three space)."""
    res = []
    for p in pts:
        loc, nrm, _, _ = bvh.find_nearest(C.to_bl(p))
        q = C.np_from_bl(np.array([loc[:]]))[0]
        n = C.np_from_bl(np.array([nrm[:]]))[0]
        res.append(q + n * out)
    return res


def contrast_stitches(bvh, cuff_bvh):
    """Orange topstitching as real thread geometry (colour needs geometry: maps are relief-only)."""
    top = CL.PANTS_TOP - 2 * BAND_H
    m = C.material("detail.008", STITCH_COL, 0.6)
    lines = []
    for s, tag in ((1, "L"), (-1, "R")):
        lines.append(curve(bvh, [(s * 0.054, top - 0.002), (s * 0.063, top - 0.021), (s * 0.081, top - 0.038),
                                 (s * 0.103, top - 0.044), (s * 0.125, top - 0.044)], n=10))           # J-pocket
        lines.append(curve(bvh, [(s * 0.086, top - 0.006), (s * 0.087, top - 0.017), (s * 0.101, top - 0.018),
                                 (s * 0.102, top - 0.007)], n=6))                                        # coin pocket
        cx = s * 0.060
        lines.append(curve(bvh, [(cx - 0.022, top - 0.019), (cx + 0.022, top - 0.019), (cx + 0.019, top - 0.050),
                                 (cx, top - 0.057), (cx - 0.019, top - 0.050), (cx - 0.022, top - 0.019)],
                           side=back_pt, n=13))                                                          # back pocket
        side = [ray_on(bvh, (s * LEG_X, y, LEG_Z), (s, 0, 0))[0] for y in np.linspace(0.282, 0.102, 8)]
        lines.append(np.array(side))                                                                     # outseam
        ns = int(cuff_bvh[tag].get("segs", 6))
        cv = C.get_verts3(cuff_bvh[tag]).reshape(-1, ns, 3)       # leg_cuffs: ns verts per cross-section
        cen = cv.mean(1)
        k = 1 if cv[:, 1, 1].mean() > cv[:, ns - 1, 1].mean() else ns - 1   # the upper row (loop direction)
        up = cv[:, k] + (cv[:, k] - cen) / np.linalg.norm(cv[:, k] - cen, axis=1, keepdims=True) * 0.0009
        ring = list(up[::3]) + [up[0]]                                # upper stitch row ON the cuff surface
        lines.append(np.array(ring))                                                                     # cuff
    lines.append(curve(bvh, [(0.0195, top - 0.002), (0.0195, 0.312), (0.012, 0.303), (0.0, 0.300)], n=10))  # fly
    out = []
    for i, L in enumerate(lines):
        pts = L if i % 5 == 4 and i < 10 else lift(bvh, L)          # cuff rings already sit on the cuff
        out.append(C.tube(f"jstitch_{i:02d}", pts, [0.0008] * len(pts), m, segs=3, cap=False))
    return out


def slim_legs(pa, hem_r=0.0525, knee_r=0.0565, y_knee=0.175):
    """Straighter, slimmer lower legs (clothing-sheet jeans): below the knee the leg tube is pulled in towards a
    straight radius, never closer than 6 mm to the skin (pants offset)."""
    P = C.get_verts3(pa)
    legs = P[:, 1] < 0.25
    s = np.where(P[:, 0] >= 0, 1.0, -1.0)
    ax = np.stack([s * LEG_X, P[:, 1], np.full(len(P), LEG_Z)], 1)
    r = P - ax
    r[:, 1] = 0
    rl = np.maximum(np.linalg.norm(r, axis=1), 1e-9)
    t = np.clip((y_knee - P[:, 1]) / (y_knee - CL.PANTS_HEM), 0, 1)
    tgt = knee_r + (hem_r - knee_r) * t
    w = legs * CL.smoothstep(0.25, 0.20, P[:, 1])
    newr = np.where(rl > tgt, rl + (tgt - rl) * w, rl)
    P = ax + r * (newr / rl)[:, None]
    C.set_verts3(pa, P)


def enforce_pants_offset(pa, f, off=CL.OFF_PANTS, iters=3):
    """Layer contract after any leg reshaping (slim_legs / trouser_hem): pants >= OFF_PANTS off the skin, with a
    little relaxation so pushed spots stay smooth (chubby calves / thighs of the rev-3 body)."""
    E = C.edges_np(pa)
    P = C.get_verts3(pa)
    for _ in range(iters):
        d = f(P)
        bad = d < off
        if not bad.any():
            break
        P[bad] += C.normals(f, P[bad]) * (off - d[bad])[:, None]
        avg, _ = C.neighbors_avg(P, E)
        mv = bad.copy()
        np.logical_or.at(mv, E[:, 0], bad[E[:, 1]])
        np.logical_or.at(mv, E[:, 1], bad[E[:, 0]])
        P[mv] += 0.3 * (avg[mv] - P[mv])
    d = f(P)
    bad = d < off
    P[bad] += C.normals(f, P[bad]) * (off - d[bad])[:, None]
    C.set_verts3(pa, P)


def hem_to_shin(o):
    """Q61: trouser hems hang from the SHIN - foot / toe weights (picked up from the ankle skin) move to the Leg
    bone, so the hem never twists with the foot into the shoe while walking / sitting; and below the crotch every
    vertex rides its OWN leg (a wide cuff's inner side is about as close to the other leg)."""
    W = RG.weight_matrix(o)
    if not len(W):
        return
    P = C.get_verts3(o)
    for own, other, sgn in (("Left", "Right", 1), ("Right", "Left", -1)):   # lower legs: own side's bones only
        m = (P[:, 0] * sgn > 0.005) & (P[:, 1] < 0.24)
        for b in ("UpLeg", "Leg", "Foot", "ToeBase"):
            i, j = RG.BONES.index(own + b), RG.BONES.index(other + b)
            W[m, i] += W[m, j]
            W[m, j] = 0
    for side in ("Left", "Right"):
        leg = RG.BONES.index(side + "Leg")
        for b in (side + "Foot", side + "ToeBase"):
            j = RG.BONES.index(b)
            W[:, leg] += W[:, j]
            W[:, j] = 0
    # ...except the lowest strip of the BACK half of the hem, which follows the heel a little (at toe-off the
    # heel counter swings back; a hem riding only the shin would let it through the trouser's back wall)
    _, th, _ = CL.leg_polar(P)
    back = CL.smoothstep(-0.2, -0.7, np.cos(th)) * CL.smoothstep(CL.hem_y(th) + HEEL_FOLLOW_H, CL.hem_y(th), P[:, 1])
    for side, sgn in (("Left", 1), ("Right", -1)):
        m = P[:, 0] * sgn > 0.005
        leg, foot = RG.BONES.index(side + "Leg"), RG.BONES.index(side + "Foot")
        t = HEEL_FOLLOW * back * m
        W[:, foot] += W[:, leg] * t
        W[:, leg] *= 1 - t
    RG.set_weights(o, W)


def trouser_shell(base, mat=None):
    """Long trouser shell (jeans / chinos / cargo / dungarees): body-derived, clean waist, slim straight legs, Q61
    tilted + flared hem, >= OFF_PANTS off the skin everywhere."""
    mats = dict(base.mats)
    if mat is not None:
        mats["pants"] = mat
    pants = CL.build_pants(base.body, base.f, base.labels, mats)
    snap_top(pants)
    slim_legs(pants)
    CL.trouser_hem(pants)
    enforce_pants_offset(pants, base.f)
    crotch_ease(pants, base.f)
    return pants


def crotch_ease(pa, f, ease=0.004):
    """Extra room in the crotch / under the seat: seated, the inner-thigh + crotch skin folds out through a
    body-tight crotch (white specks on the lap, Q65 r11 sit sheet). Smooth bump, only pushes out."""
    P = C.get_verts3(pa)
    w = CL.smoothstep(0.07, 0.035, np.abs(P[:, 0])) * CL.smoothstep(0.16, 0.185, P[:, 1]) * \
        CL.smoothstep(0.25, 0.22, P[:, 1])
    m = w > 1e-4
    P[m] += C.normals(f, P[m]) * (ease * w[m])[:, None]
    C.set_verts3(pa, P)


def rolled_leg_cuffs(pants, mat, n=40, segs=8):
    """Rolled cuffs on a Q61 hem; the leg strip under the cuff is dropped (the cuff is the edge). n/segs: a smooth
    round clay roll (32 x 6 read faceted at the sides - Q65 review)."""
    cuffs = CL.leg_cuffs(pants, mat, lift=CUFF_LIFT, n=n, segs=segs)
    # any-vert: the shell ends INSIDE the roll (its last row sat at the hem line, inside the shoe collar when the
    # foot flexes - the Q61 pair check's single-vertex hits)
    CL.drop_faces(pants, lambda P: (P[:, 1] < 0.2) & (P[:, 1] < CL.hem_y(CL.leg_polar(P)[1]) + CUFF_LIFT - 0.002),
                  any_vert=True)
    return cuffs


def back_patch_pockets(bvh, mat, w=0.042, h=0.044, cx=0.060, shape="rect", name="bpocket"):
    """Back patch pockets on the seat (geometry plates, Q53): rect with round bottom corners (chino) or the jeans
    pentagon. Returns (objs, outlines for the relief)."""
    top = CL.PANTS_TOP - 2 * BAND_H - 0.020
    out, lines = [], {}
    nu, nv = 5, 5
    for s, tag in ((1, "L"), (-1, "R")):
        V = []
        for j in range(nv):
            for i in range(nu):
                u, v = i / (nu - 1) - 0.5, j / (nv - 1)           # v: 0 top .. 1 bottom
                x, y = s * cx + u * w, top - v * h
                if shape == "pentagon":
                    x = s * cx + u * w * (1 - 0.12 * v)
                    y -= 0.012 * v * (1 - 2 * abs(u))
                elif v > 0.8 and abs(u) > 0.35:
                    x -= np.sign(u) * 0.004
                    y += 0.004
                V.append(back_pt(bvh, x, y, out=0.0005)[0])
        F = [[j * nu + i, (j + 1) * nu + i, (j + 1) * nu + i + 1, j * nu + i + 1]
             for j in range(nv - 1) for i in range(nu - 1)]
        o = C.mesh_obj(f"{name}_{tag}", np.array(V), F, mat)
        C.fix_normals(o, outward_from=(s * cx, top - h / 2, 0.0))
        CL.solidify(o, 0.0011, 1.0)
        o["layer"] = 1
        out.append(o)
        lines[tag] = (s * cx, top, w, h)
    return out, lines


def patch_relief(rect, k=1.0):
    cx, top, w, h = rect

    def f(P, N):
        dx = np.abs(P[:, 0] - cx) - (w / 2 - 0.0035)
        dy = (top - h + 0.0035) - P[:, 1]
        edge = np.maximum(dx, dy)
        hem = P[:, 1] - (top - 0.008)
        return (NMP.stitch_line(edge, P[:, 1] + P[:, 0], depth=0.0003) * (hem < 0.002)
                + NMP.stitch_line(hem, P[:, 0], depth=0.0003) - 0.0002 * NMP.band(hem - 0.004, 0.0008, 0.8)) * k
    return NMP.NM(f, 256)


def chino_hardware(pa, bvh, mat, button_mat):
    """Plain waistband + one button (Q62 turnaround trousers: no belt loops or rivets)."""
    band = clean_waistband(pa, mat, 0.0026)
    p, n = front_pt(bvh, 0.0, CL.PANTS_TOP - BAND_H, out=0.0052)
    R = np.stack([np.cross([0, 1.0, 0], n) / np.linalg.norm(np.cross([0, 1.0, 0], n)), [0, 1.0, 0], n])
    bf = C.local(C.sd_ellipsoid((0, 0, 0), (0.0055, 0.0055, 0.0018)), p, R[0], R[1], R[2])
    btn = C.blob("jbutton", bf, p, (0.0055, 0.0055, 0.0018), button_mat, res=2, relax=1, R=R)
    for o in (band, btn):
        o["layer"] = 1
    return [band, btn]


def finalize(objs, base, small=()):
    for o in objs:
        if not o.get("cb_keep_weights"):           # (weights set before a topology edit stay as interpolated)
            PL.weight_like_body(o, base)
        hem_to_shin(o)
        C.add_subsurf(o, 0, 2 if o.name.startswith(small) else 1)
        RG.order_modifiers(o)


def jeans(base):
    pants = trouser_shell(base)
    bvh = CL.rest_bvh([pants])
    relief = jeans_relief(bvh)
    hw = jeans_hardware(pants, bvh, base.mats)
    cuffs = rolled_leg_cuffs(pants, base.mats["pants_cuff"])
    objs = [pants] + cuffs + hw + contrast_stitches(bvh, {o.name.split(".")[0][-1]: o for o in cuffs})
    finalize(objs, base, ("jbutton", "rivet", "beltloop", "jstitch"))
    return PL.Part("bottom", "v2-jeans", "Jeans", objs, decimate={"pants": 0.40, "pcuff": 0.46, "waistband": 0.7},
                   normal_maps=NMP.with_clay(relief))


CHARCOAL = "#3b3f47"


def trousers(base):
    """Q62 turnaround default: dark charcoal cotton trousers, rolled cuffs (same cloth), back patch pockets,
    slanted front pockets, plain waistband + button."""
    m = C.material("main.010", CHARCOAL, 0.82, sheen=0.3)
    pants = trouser_shell(base, m)
    bvh = CL.rest_bvh([pants])
    relief = jeans_relief(bvh, style="chino")
    hw = chino_hardware(pants, bvh, m, C.material("detail.010", "#2a2c31", 0.5))
    pockets, rects = back_patch_pockets(bvh, m)
    cuffs = rolled_leg_cuffs(pants, m)
    objs = [pants] + cuffs + hw + pockets
    finalize(objs, base, ("jbutton",))
    relief.update({f"bpocket_{t}": patch_relief(r) for t, r in rects.items()})
    return PL.Part("bottom", "v2-trousers", "Trousers", objs,
                   decimate={"pants": 0.44, "pcuff": 0.62}, normal_maps=NMP.with_clay(relief))


# ------------------------------------------------------------------------------------ shared pieces ----
def widen_legs(pa, f, r_of_y, y_top=0.29):
    """Push the legs out (only outwards) to radius r_of_y(y) round each leg axis below y_top (baggy / A-line)."""
    P = C.get_verts3(pa)
    s, th, r = CL.leg_polar(P)
    w = CL.smoothstep(y_top, y_top - 0.05, P[:, 1])
    tgt = np.maximum(r, r + (r_of_y(P[:, 1]) - r) * w)
    inner = CL.smoothstep(0.3, 0.9, -np.sin(th))                 # never towards the other leg past its own room
    tgt = np.where(inner > 0, np.minimum(tgt, np.maximum(r, LEG_X - 0.006 + 0.0 * r)), tgt)
    k = tgt / np.maximum(r, 1e-9)
    P[:, 0] = s * LEG_X + (P[:, 0] - s * LEG_X) * k
    P[:, 2] = LEG_Z + (P[:, 2] - LEG_Z) * k
    C.set_verts3(pa, P)
    enforce_pants_offset(pa, f)


def shorts_shell(base, mat, hem=0.205, r_hem=0.069):
    """Shorts: the pants shell cut level at `hem` (clean ring per leg), legs widening to r_hem at the hem."""
    mats = dict(base.mats)
    mats["pants"] = mat
    pa = CL.build_pants(base.body, base.f, base.labels, mats)
    snap_top(pa)
    CL.drop_faces(pa, lambda P: P[:, 1] < hem)
    for s in (1, -1):
        idx = CL.opening_loop(pa, lambda c, s=s: c[1] < 0.26 and c[0] * s > 0)
        P = C.get_verts3(pa)
        ring = CL.clean_ring(P[idx], (s * LEG_X, LEG_Z), n=40, smooth=3, y=hem)
        CL.snap_opening(pa, idx, ring)
    widen_legs(pa, base.f, lambda y: np.interp(y, [hem, 0.27], [r_hem, r_hem - 0.006]))
    return pa


def baggy_long_shell(base, mat, knee_r=0.066, hem_r=0.0605):
    """Joggers / cargo: roomy legs (r ~knee_r) on the Q61 hem, to be gathered by rib cuffs."""
    mats = dict(base.mats)
    mats["pants"] = mat
    pa = CL.build_pants(base.body, base.f, base.labels, mats)
    snap_top(pa)
    CL.trouser_hem(pa, hem_r=hem_r)
    widen_legs(pa, base.f, lambda y: np.interp(y, [0.07, 0.10, 0.13, 0.20, 0.27],
                                               [hem_r, hem_r, knee_r, knee_r, knee_r - 0.004]))
    return pa


def jogger_shell(base, mat, thigh_r=0.074, knee_r=0.068, cuff_y=0.108):
    """Joggers (Q65 r1 review): slightly baggy thigh, the leg TAPERS down to a snug ankle (no Q61 flare - the rib
    cuff sits above the shoe collar, so trousers' hem-over-shoe rule does not apply)."""
    mats = dict(base.mats)
    mats["pants"] = mat
    pa = CL.build_pants(base.body, base.f, base.labels, mats)
    snap_top(pa)
    # the body-derived rows near the ankle are ~15-20 mm apart: too coarse for the gather + 10 mm folds, so the lower
    # legs get two extra row cuts. Weights and morph deltas are set BEFORE the cuts and interpolated along the cut
    # edges by the subdivision (t1p: no nearest-surface transfer - it drifted)
    import bmesh
    PL.weight_like_body(pa, base)
    pa["cb_keep_weights"] = 1
    si = X.src_index_of(pa, len(base.Pb))
    if si is not None:
        for n, D in base.deltas.items():
            a = pa.data.attributes.new("cbd_" + n, "FLOAT_VECTOR", "POINT")
            a.data.foreach_set("vector", np.asarray(D[si], dtype=np.float32).ravel())
    for _ in range(2):
        bm = bmesh.new()
        bm.from_mesh(pa.data)
        Pv = {v: C.np_from_bl(np.array([v.co[:]]))[0] for v in bm.verts}

        def vertical(e):                          # ROW cuts only: split the up-down edges (columns stay as they are)
            a, b = (Pv[v] for v in e.verts)
            return abs(a[1] - b[1]) > 0.8 * np.hypot(a[0] - b[0], a[2] - b[2])
        edges = [e for e in bm.edges if all(Pv[v][1] < 0.15 for v in e.verts) and vertical(e)]
        bmesh.ops.subdivide_edges(bm, edges=edges, cuts=1, use_grid_fill=True)
        bm.to_mesh(pa.data)
        bm.free()
    a = pa.data.attributes.get("src_index")
    if a is not None:
        pa.data.attributes.remove(a)
    P = C.get_verts3(pa)
    s, th, r = CL.leg_polar(P)
    leg = P[:, 1] < 0.29
    # target radius: baggy thigh/knee tapering to the ankle; the ankle keeps the body's own shape (+ gap)
    top = cuff_y + 0.0075                                          # cuff top (15 mm flat band centred on cuff_y)
    tgt = np.interp(P[:, 1], [cuff_y, top, top + 0.018, 0.17, 0.23, 0.29],
                    [0.047, 0.047, 0.072, knee_r, thigh_r, thigh_r])  # the leg GATHERS into a ~65% cuff (Q65 r3)
    # 3 deeper bunching folds just above the cuff (5 mm)
    tgt += 0.0050 * np.sin(2 * np.pi * (P[:, 1] - top) / 0.0105) * CL.smoothstep(top + 0.040, top + 0.006, P[:, 1]) \
        * (P[:, 1] > top)
    w = CL.smoothstep(0.29, 0.25, P[:, 1]) * leg
    newr = r + (tgt - r) * w            # may SHRINK (the taper); enforce_pants_offset restores the skin clearance
    inner = CL.smoothstep(0.3, 0.9, -np.sin(th))                 # never towards the other leg past its own room
    newr = np.where(inner > 0, np.minimum(newr, np.maximum(r, LEG_X - 0.006)), newr)
    k = newr / np.maximum(r, 1e-9)
    P[:, 0] = s * LEG_X + (P[:, 0] - s * LEG_X) * k
    P[:, 2] = LEG_Z + (P[:, 2] - LEG_Z) * k
    C.set_verts3(pa, P)
    enforce_pants_offset(pa, base.f)
    return pa


def ankle_rib_cuffs(pants, mat, f, cuff_y=0.108, rw=0.0026, rh=0.0080, gap=0.0040, n=32, segs=8, box=0.3):
    """Elastic rib ankle cuffs (joggers): a LEVEL snug band round the ankle at cuff_y (above the shoe collar), the
    leg ends inside it; no roll."""
    import math as _m
    out = []
    for sd in (1, -1):
        V, F = [], []
        for i in range(n):
            a = 2 * _m.pi * i / n
            d = np.array([_m.sin(a), 0.0, _m.cos(a)])
            o3 = np.array([sd * LEG_X, cuff_y, LEG_Z])
            r0 = C.surface_along(f, o3, d[None])[0]
            if r0 > 0.06:                  # inner ray missed the ankle and reached the OTHER leg: mirror the outer
                dm = np.array([-d[0], 0.0, d[2]])                             # side (else the ring crossed the
                r0 = C.surface_along(f, o3, dm[None])[0]                      # midline -> other-leg weights, a bar)
            r = r0 + gap + rw
            base_p = o3 + d * r
            for k in range(segs):
                t = 2 * _m.pi * k / segs
                ct, st = _m.cos(t), _m.sin(t)
                ct, st = _m.copysign(abs(ct) ** box, ct), _m.copysign(abs(st) ** box, st)   # FLAT cylinder band
                V.append(base_p + d * rw * ct + np.array([0, rh * st, 0]))
        for i in range(n):
            for k in range(segs):
                a0, b0 = i * segs + k, i * segs + (k + 1) % segs
                F.append([a0, b0, ((i + 1) % n) * segs + (k + 1) % segs, ((i + 1) % n) * segs + k])
        o = C.mesh_obj(f"pcuff_{'L' if sd > 0 else 'R'}", np.array(V), F, mat)
        C.fix_normals(o)
        o["layer"] = 1
        o["segs"] = segs
        out.append(o)
    CL.drop_faces(pants, lambda P: (P[:, 1] < 0.2) & (P[:, 1] < cuff_y - 0.003))   # leg runs INTO the band (no gap)
    return out


def rib_leg_cuffs(pants, mat):
    """Knit rib ankle cuffs gathering the leg (joggers / cargo): flush with the Q61 hem, the leg ends inside."""
    # lift 13.5 mm (t1p): 11 mm let the rib's lowest row into the collar seated, 16 mm let the collar show above it
    cuffs = CL.leg_cuffs(pants, mat, rw=0.0058, rh=0.0130, out_push=0.0004, lift=0.0135, name="pcuff", segs=8)
    # any-vert: the leg ends INSIDE the rib (its last row sat in the shoe collar when the foot flexes - Q61 pairs)
    CL.drop_faces(pants, lambda P: (P[:, 1] < 0.2) & (P[:, 1] < CL.hem_y(CL.leg_polar(P)[1]) + 0.0115),
                  any_vert=True)
    return cuffs


def elastic_waist(pa, mat, cord_mat):
    """Elastic waistband (wide, gathered) + drawstring bow at the front."""
    band = clean_waistband(pa, mat, 0.0042, rh=0.0145, out_push=0.0016)
    bvh = CL.rest_bvh([band])
    yc = CL.PANTS_TOP - 0.0145 * 0.8
    out = [band]
    for s in (1, -1):
        p0, n0 = front_pt(bvh, s * 0.006, yc, out=0.0016)
        pts = [p0]
        for t in np.linspace(0.25, 1.0, 4):
            pts.append(p0 + np.array([s * 0.008 * t, -0.022 * t, 0]) - n0 * 0.0006 * t)
        out.append(C.tube(f"cord_{'L' if s > 0 else 'R'}", pts, [(0.0019, 0.0014)] * len(pts), cord_mat, segs=4,
                          ups=[n0] * len(pts)))
        tip = pts[-1] + np.array([0, -0.004, 0])
        out.append(C.blob(f"cordtip_{'L' if s > 0 else 'R'}", C.sd_ellipsoid(tip, (0.0024, 0.0045, 0.0018)), tip,
                          (0.0024, 0.0045, 0.0018), cord_mat, res=1, relax=1))
    for o in out:
        o["layer"] = 1
    return out


def side_rect_plates(pa, f, mat, y0, y1, half_w, name, flap_mat=None):
    """Cargo side pockets (outer thigh) as plates on the leg + a flap over the top (geometry, Q53)."""
    bvh = CL.rest_bvh([pa])
    out = []
    for s, tag in ((1, "L"), (-1, "R")):
        V = []
        nu, nv = 4, 4
        for j in range(nv):
            y = y1 - (y1 - y0) * j / (nv - 1)
            for i in range(nu):
                a = (i / (nu - 1) - 0.5) * 2 * half_w           # angle round the leg, centred on the outer side
                d = np.array([s * np.cos(a), 0, np.sin(a)])
                q, _ = ray_on(bvh, (s * LEG_X, y, LEG_Z), d, out=0.0012)
                V.append(q)
        o = C.mesh_obj(f"{name}_{tag}", np.array(V), CLgrid(nu, nv), mat)
        C.fix_normals(o, outward_from=(s * LEG_X, (y0 + y1) / 2, LEG_Z))
        CL.solidify(o, 0.0024, 1.0)
        out.append(o)
        fl = []
        for j, y in enumerate((y1 + 0.004, y1 - 0.014)):
            for i in range(nu):
                a = (i / (nu - 1) - 0.5) * 2 * (half_w + 0.06)
                d = np.array([s * np.cos(a), 0, np.sin(a)])
                q, _ = ray_on(bvh, (s * LEG_X, y, LEG_Z), d, out=0.0045)
                fl.append(q)
        flap = C.mesh_obj(f"{name}flap_{tag}", np.array(fl), CLgrid(nu, 2), flap_mat or mat)
        C.fix_normals(flap, outward_from=(s * LEG_X, y1, LEG_Z))
        CL.solidify(flap, 0.0026, 1.0)
        out.append(flap)
    for o in out:
        o["layer"] = 1
    return out


def CLgrid(nu, nv):
    return [[j * nu + i, j * nu + i + 1, (j + 1) * nu + i + 1, (j + 1) * nu + i] for j in range(nv - 1)
            for i in range(nu - 1)]


def cotton_relief(style, extra_lines=None, rib_parts=(), rib_amp=0.0004, rib_pitch=0.0034):
    """Generic woven / fleece relief for the non-denim bottoms + side seams; rib cuffs/waist get knit rib."""
    def body(P, N):
        ax = np.abs(P[:, 0])
        leg = P[:, 1] < 0.29
        if style == "fleece":
            h = 0.00005 * NMP.value_noise(P, 700.0) + 0.00003 * NMP.value_noise(P + 3.0, 1500.0)
        else:
            u = np.arctan2(P[:, 2] - LEG_Z, ax - LEG_X) * 0.06
            h = NMP.weave_twill(u, P[:, 1], amp=0.00006, pitch=0.0012) + 0.00003 * NMP.value_noise(P, 300.0)
        h += NMP.seam(P[:, 2] - LEG_Z, depth=0.0004) * leg * (ax > LEG_X + 0.03)
        h += NMP.seam(P[:, 2] - LEG_Z, depth=0.0004) * (~leg) * (ax > 0.11)
        if extra_lines:
            h += extra_lines(P)
        return h

    def rib(P, N):
        s = np.where(P[:, 0] >= 0, 1.0, -1.0)
        a = np.where(P[:, 1] > 0.3, np.arctan2(P[:, 0], P[:, 2]) * 0.12,
                     np.arctan2(P[:, 2] - LEG_Z, np.abs(P[:, 0]) - LEG_X) * 0.06 * s)
        return NMP.knit_rib(a, amp=rib_amp, pitch=rib_pitch)
    out = {"pants": NMP.NM(body, 1024)}
    for p in rib_parts:
        out[p] = NMP.NM(rib, 512)
    return out


def slant_pockets(P):
    """Front slant pocket openings (groove + stitch) for shorts / cargo / chinos-like fronts."""
    top = CL.PANTS_TOP - 2 * BAND_H
    h = 0
    for s in (1, -1):
        d = (np.abs(P[:, 0]) - 0.075) * 0.8 + (P[:, 1] - (top - 0.020)) * 0.6
        m = (P[:, 0] * s > 0) & (P[:, 2] > 0.02) & (P[:, 1] > top - 0.05) & (P[:, 1] < top + 0.002)
        h = h + (-0.0006 * NMP.band(d, 0.0015, 0.8) + NMP.stitch_line(d - 0.004, P[:, 1], depth=0.00025)) * m
    return h


# ------------------------------------------------------------------------------------------ presets ----
def shorts(base):
    """Shorts (clothing-sheet): khaki cotton twill, above-knee legs with rolled cuffs, waistband + button + belt
    loops, slant front pockets, back patch pockets."""
    m = C.material("main.020", "#c8ae84", 0.8, sheen=0.3)
    pa = shorts_shell(base, m)
    bvh = CL.rest_bvh([pa])
    hw = chino_hardware(pa, bvh, m, C.material("detail.020", "#8a6a44", 0.5))
    loops = [o for o in jeans_hardware(pa, bvh, {"pants": m}) if o.name.startswith("beltloop")]
    pockets, rects = back_patch_pockets(bvh, m, w=0.040, h=0.040)
    cuffs = CL.leg_cuffs(pa, m, rw=0.0065, rh=0.0130, out_push=0.0030, lift=0.0080, y_max=0.26)
    CL.drop_faces(pa, lambda P: (P[:, 1] < 0.205 + 0.0080) & (P[:, 1] < 0.26))
    objs = [pa] + hw + loops + pockets + cuffs
    finalize(objs, base, ("jbutton", "beltloop"))
    relief = cotton_relief("twill", slant_pockets)
    relief.update({f"bpocket_{t}": patch_relief(r) for t, r in rects.items()})
    return PL.Part("bottom", "v2-shorts", "Shorts", objs, decimate={"pants": 0.5},
                   normal_maps=NMP.with_clay(relief))


def sweatshorts(base):
    """Sweatshorts (clothing-sheet): cream fleece, wide elastic waist + drawstring, soft above-knee legs with a
    turned hem, side seam pockets."""
    m = C.material("main.021", "#ece0c6", 0.9, sheen=0.4)
    cord = C.material("detail.021", "#f6f1e6", 0.7)
    rib = C.material("accent.021", "#dccfb2", 0.9, sheen=0.35)      # hem bands = own colour region
    pa = shorts_shell(base, m, hem=0.196, r_hem=0.080)             # softer, baggier leg than the twill shorts
    # slightly curved hem: higher at the outer side (sweatshorts cut)
    P = C.get_verts3(pa)
    sd, th, _r = CL.leg_polar(P)
    low = CL.smoothstep(0.196 + 0.03, 0.196, P[:, 1]) * (P[:, 1] < 0.26)
    P[:, 1] += 0.008 * np.maximum(np.sin(th), 0) ** 2 * low
    C.set_verts3(pa, P)
    waist = elastic_waist(pa, m, cord)
    # flat knit RIB hem band (not a rolled cuff): superellipse section, flush with the leg; a small side VENT notch
    hems = CL.leg_cuffs(pa, rib, rw=0.0020, rh=0.0120, out_push=0.0004, lift=0.0070, y_max=0.27, name="pcuff",
                        segs=8, box=0.3, gap_at=(np.pi / 2, 0.10))
    # all-vert drop on the clean hem ring (any-vert left a ragged crotch edge above the band)
    CL.drop_faces(pa, lambda P: (P[:, 1] < 0.196 + 0.0040) & (P[:, 1] < 0.26))
    objs = [pa] + waist + hems
    finalize(objs, base, ("cord",))
    relief = cotton_relief("fleece", slant_pockets, rib_parts=("waistband", "pcuff"), rib_amp=0.0007)
    return PL.Part("bottom", "v2-sweatshorts", "Sweatshorts", objs, decimate={"pants": 0.5},
                   normal_maps=NMP.with_clay(relief))


def joggers(base):
    """Jogger pants (clothing-sheet): heather-grey fleece, roomy legs gathered into rib ankle cuffs on the Q61
    hem, elastic waist + white drawstring, side seam pockets."""
    m = C.material("main.022", "#a9abad", 0.9, sheen=0.4)
    cord = C.material("detail.022", "#f4f2ee", 0.7)
    rib = C.material("accent.022", "#8f9194", 0.9, sheen=0.35)      # cuffs = own colour region (second colour)
    pa = jogger_shell(base, m)
    waist = elastic_waist(pa, m, cord)
    cuffs = ankle_rib_cuffs(pa, rib, base.f)
    objs = [pa] + waist + cuffs
    finalize(objs, base, ("cord",))
    relief = cotton_relief("fleece", slant_pockets, rib_parts=("waistband", "pcuff"), rib_amp=0.0008)
    return PL.Part("bottom", "v2-joggers", "Joggers", objs, decimate={"pants": 0.44, "pcuff": 0.6},
                   normal_maps=NMP.with_clay(relief))


def cargo(base):
    """Cargo pants (clothing-sheet): olive twill, roomy legs with rib ankle cuffs, flapped side cargo pockets,
    waistband + button + belt loops, slant front pockets."""
    m = C.material("main.023", "#6f8443", 0.82, sheen=0.3)
    pa = baggy_long_shell(base, m, knee_r=0.072)
    bvh = CL.rest_bvh([pa])
    hw = chino_hardware(pa, bvh, m, C.material("detail.023", "#4d5a30", 0.5))
    loops = [o for o in jeans_hardware(pa, bvh, {"pants": m}) if o.name.startswith("beltloop")]
    side = side_rect_plates(pa, base.f, m, 0.135, 0.212, 0.52, "cargo")
    cuffs = rib_leg_cuffs(pa, m)
    objs = [pa] + hw + loops + side + cuffs
    finalize(objs, base, ("jbutton", "beltloop"))
    relief = cotton_relief("twill", slant_pockets, rib_parts=("pcuff",))
    return PL.Part("bottom", "v2-cargo", "Cargo pants", objs, decimate={"pants": 0.44, "pcuff": 0.6},
                   normal_maps=NMP.with_clay(relief))


def dungarees(base):
    """Overalls / dungarees (clothing-sheet), BOTTOM part: dark-denim straight legs with rolled cuffs, side button
    closures and orange contrast stitching (the bib + straps are an `outer` layer item, Q48 / stage 5)."""
    m = C.material("main.024", "#2f4a78", 0.8, sheen=0.35)
    pa = trouser_shell(base, m)
    bvh = CL.rest_bvh([pa])
    relief = jeans_relief(bvh)
    band = clean_waistband(pa, m, 0.0030)
    metal = C.material("detail.024", "#c9a15a", 0.4)
    btns = []
    for s in (1, -1):
        p, n = ray_on(bvh, (s * 0.10, CL.PANTS_TOP - BAND_H, 0.0), (s * 0.7, 0, 0.7), out=0.0050)
        btns.append(C.blob(f"jbutton_{s}", C.sd_ellipsoid(p, (0.0058, 0.0058, 0.0058)), p, (0.0058, 0.0058, 0.0058),
                           metal, res=2, relax=1))
    cuffs = rolled_leg_cuffs(pa, C.material("accent.024", "#5a76a6", 0.8, sheen=0.35))
    objs = [pa, band] + btns + cuffs + contrast_stitches(bvh, {o.name.split(".")[0][-1]: o for o in cuffs})
    finalize(objs, base, ("jbutton", "jstitch"))
    return PL.Part("bottom", "v2-dungarees", "Dungarees", objs,
                   decimate={"pants": 0.44, "pcuff": 0.62}, normal_maps=NMP.with_clay(relief))


# ------------------------------------------------------------------------------------------- skirts ----
def skirt_shell(base, mat, hem, flare, folds=0, fold_amp=0.0, pleat=False, n=64, rings=14, clear=0.009):
    """Skirt shell (pleated / A-line): rings from the waist down to `hem`; per angle the radius is the max of a
    flared cone and the body's own extent at that height + `clear` (legs never poke through at rest). Pleats =
    box pleats (flat-topped zig-zag), folds = soft waves; both grow towards the hem."""
    Pb = C.get_verts3(base.body)
    zc = 0.004
    top = CL.PANTS_TOP
    A = np.linspace(-np.pi, np.pi, n, endpoint=False)
    ab = np.arctan2(Pb[:, 0], Pb[:, 2] - zc)
    rb = np.hypot(Pb[:, 0], Pb[:, 2] - zc)
    ys = np.linspace(top, hem, rings)
    R = np.zeros((rings, n))
    for j, y in enumerate(ys):
        m = np.abs(Pb[:, 1] - y) < 0.014
        k = ((ab[m] + np.pi) / (2 * np.pi) * n).astype(int) % n
        req = np.zeros(n)
        np.maximum.at(req, k, rb[m])
        for _ in range(2):
            req = np.maximum(req, (np.roll(req, 1) + np.roll(req, -1)) / 2)
        R[j] = req + (CL.OFF_PANTS if j == 0 else clear)
    base_r = R[0].copy()
    y_f = CL.SHIRT_HEM - 0.004              # stays under any top until below its hem, then flares
    for j, y in enumerate(ys):
        dy = max(0.0, y_f - y)
        t = dy / max(y_f - hem, 1e-6)
        cone = base_r + 0.004 + flare * dy * (0.7 + 0.3 * t)
        R[j] = np.maximum(R[j], cone)
    for j in range(1, rings):                                     # never narrower going down (A-line)
        R[j] = np.maximum(R[j], R[j - 1])
    for _ in range(3):
        R[:, :] = 0.5 * R + 0.25 * (np.roll(R, 1, 1) + np.roll(R, -1, 1))
    V = []
    for j, y in enumerate(ys):
        t = np.clip((CL.SHIRT_HEM - y) / (CL.SHIRT_HEM - hem), 0, 1) ** 0.7
        r = R[j].copy()
        if pleat and folds:
            ph = ((A + np.pi) * folds / (2 * np.pi)) % 1.0
            r = r + fold_amp * t * (ph - 0.5) * 2                     # knife pleats: sawtooth, crisp fold lines
        elif folds:
            r = r + fold_amp * t * np.sin(A * folds)
        for i in range(n):
            V.append([np.sin(A[i]) * r[i], y, zc + np.cos(A[i]) * r[i]])
    F = []
    for j in range(rings - 1):
        for i in range(n):
            a0, b0 = j * n + i, j * n + (i + 1) % n
            F.append([a0, a0 + n, b0 + n, b0])
    o = C.mesh_obj("skirt", np.array(V), F, mat)
    C.fix_normals(o, outward_from=(0, (top + hem) / 2, zc))
    CL.solidify(o, 0.0030)
    o["layer"] = 1
    return o


def skirt_waistband(sk, mat, rw=0.0034, rh=0.0110):
    idx = CL.opening_loop(sk, lambda c: c[1] > 0.3)
    P = C.get_verts3(sk)
    ax = P[idx].mean(0)
    ring = CL.clean_ring(P[idx], (ax[0], ax[2]), n=48, smooth=2, y=CL.PANTS_TOP)
    o = CL.sweep_ring("waistband", ring - np.array([0, rh * 0.8, 0]), rw, rh, mat, out_push=0.0012)
    o["layer"] = 1
    return o


def legs_keep(Pb):
    """Skirts: leg skin is never hidden (it swings out from under the skirt)."""
    return Pb[:, 1] < 0.27


def skirt_relief(style):
    def f(P, N):
        if style == "pleat":
            h = 0.00005 * NMP.value_noise(P, 600.0)
        else:
            h = 0.00003 * NMP.value_noise(P, 900.0)
        y = P[:, 1]
        hem = y.min() if len(y) else 0
        return h
    return f


def pleated_skirt(base):
    """Pleated skirt (clothing-sheet 'Pleated Skirt'): navy, short flared box pleats from a flat waistband."""
    m = C.material("main.025", "#2c3f73", 0.8, sheen=0.35)
    sk = skirt_shell(base, m, hem=0.200, flare=0.75, folds=12, fold_amp=0.0140, pleat=True, n=48, rings=10)
    band = skirt_waistband(sk, m)
    objs = [sk, band]
    finalize(objs, base)

    def rel(P, N):
        a = np.arctan2(P[:, 0], P[:, 2] - 0.004)
        ph = ((a + np.pi) * 12 / (2 * np.pi)) % 1.0
        d = np.minimum(ph, 1 - ph) * (2 * np.pi / 12) * np.hypot(P[:, 0], P[:, 2])   # arc distance to the fold
        t = np.clip((CL.SHIRT_HEM - P[:, 1]) / 0.08, 0, 1)
        crease = (-0.0010 * NMP.band(d, 0.0016, 0.9) + 0.0004 * NMP.band(d - 0.004, 0.003, 0.9)) * t
        hem = NMP.stitch_line(P[:, 1] - 0.207, a * 0.15, depth=0.00025)
        return 0.00005 * NMP.value_noise(P, 600.0) + hem + crease
    return PL.Part("bottom", "v2-pleated-skirt", "Pleated skirt", objs, decimate={}, cover_keep=legs_keep,
                   normal_maps=NMP.with_clay({"skirt": NMP.NM(rel, 1024)}))


def long_skirt(base):
    """Long skirt (clothing-sheet 'Long Skirt'): coral, A-line to mid-calf with soft flowing folds."""
    m = C.material("main.026", "#ec7f70", 0.85, sheen=0.35)
    sk = skirt_shell(base, m, hem=0.105, flare=0.36, folds=8, fold_amp=0.0090, n=48, rings=11)
    band = skirt_waistband(sk, m, rw=0.0028, rh=0.0095)
    objs = [sk, band]
    finalize(objs, base)

    def rel(P, N):
        return 0.00003 * NMP.value_noise(P, 900.0) + NMP.stitch_line(P[:, 1] - 0.112,
                                                                     np.arctan2(P[:, 0], P[:, 2]) * 0.18,
                                                                     depth=0.00025)
    return PL.Part("bottom", "v2-long-skirt", "Long skirt", objs, decimate={}, cover_keep=legs_keep,
                   normal_maps=NMP.with_clay({"skirt": NMP.NM(rel, 1024)}))


PRESETS = [jeans, trousers, shorts, cargo, pleated_skirt, long_skirt, joggers, dungarees, sweatshorts]


def build(base):
    """--only id1,id2 builds just those presets (pipeline keeps the others' manifest entries)."""
    only = PL.arg("--only")
    ids = only.split(",") if only else None
    return [f(base) for f in PRESETS if ids is None or f"v2-{f.__name__.replace('_', '-')}" in ids]


if __name__ == "__main__":
    PL.main("bottoms", build)
