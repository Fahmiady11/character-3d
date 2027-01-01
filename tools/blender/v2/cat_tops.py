"""Catalog category TOPS (slot `top`): shells derived from the body + rib/cuffs/collars. Owns public/parts/v2/top/.

  blender -b --factory-startup -P tools/blender/v2/cat_tops.py -- [--out public/parts/v2] [--only v2-tshirt]
Add a preset: write a function (base) -> PL.Part and append it to PRESETS (see docs/ASSET-PRODUCTION.md).
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import math  # noqa: E402

import numpy as np  # noqa: E402

import clothes as CL  # noqa: E402
import common as C  # noqa: E402
import normalmaps as NMP  # noqa: E402
import pipeline as PL  # noqa: E402
import rig as RG  # noqa: E402


def neck_keep(Pb, r=0.088):
    """Skin inside the neck opening is never hidden by a top."""
    return (Pb[:, 1] > 0.57) & (np.hypot(Pb[:, 0], Pb[:, 2]) < r)


def tee_neck_keep(Pb):
    """Tee: the crew rib sits close to the neck, so a tighter keep zone; with the default zone (+ erosion) the
    shoulder-top skin stayed rendered out to |x| 0.13 and poked through the shirt with the arms up (jump)."""
    return neck_keep(Pb, 0.078)


ARM_Y = 0.5575   # arm axis height (rig)


def pocket_height(P, rect, proud=0.0016, edge=0.0016, r_corner=0.004):
    """Patch pocket baked into the shirt's own map (conformal by construction: it cannot peel, notch or drift
    under skinning): a raised plateau with rounded corners + soft edges, a folded top hem, edge + hem stitching.
    Front of the chest only (z > 0)."""
    cx, cy, w, h = rect
    qx = np.abs(P[:, 0] - cx) - (w / 2 - r_corner)
    qy = np.abs(P[:, 1] - cy) - (h / 2 - r_corner)
    sd = np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - r_corner   # < 0 inside
    front = CL.smoothstep(0.0, 0.03, P[:, 2])
    t = np.clip(-sd / edge, 0, 1)
    plate = proud * t * t * (3 - 2 * t)
    hem = P[:, 1] - (cy + h / 2 - 0.0065)
    st = NMP.stitch_line(sd + 0.0028, P[:, 0] + P[:, 1], depth=0.00025) * (hem < 0)
    st += NMP.stitch_line(hem, P[:, 0], depth=0.00022) * (sd < -0.001)
    fold = -0.00025 * NMP.band(hem - 0.0028, 0.0007, 0.8) * (sd < -0.001)
    return (plate + st + fold) * front


def tshirt_relief(rib, cuffs, pocket=None, hem=None):
    """Q53b fine relief of the casual t-shirt (clothing-sheet): cotton jersey, a stitched hem 12 mm above the
    bottom edge, a stitch line under the ribbed crew collar, side seams (soft-edged; the planar armhole / shoulder seams
    baked as lumpy ridges / flat bands, Q65); optional baked patch pocket; ribbed collar knit;
    sleeve hem bands with a stitch line and a fold groove."""
    R = C.get_verts3(rib).reshape(-1, 6, 3).mean(1)          # collar rib centre line
    xc = {k: float(np.abs(C.get_verts3(o)[:, 0]).mean()) for k, o in cuffs.items()}

    def shirt(P, N):
        ax = np.abs(P[:, 0])
        h = NMP.jersey(P)
        s_t = np.arctan2(P[:, 0], P[:, 2]) * 0.11
        h += NMP.stitch_line(P[:, 1] - (CL.SHIRT_HEM + 0.019), s_t) * (P[:, 1] < 0.40)
        d, s = NMP.polyline(P, R)
        h += NMP.stitch_line(d - 0.0145, s) * (P[:, 1] > 0.50)
        h += NMP.seam(P[:, 2]) * (CL.smoothstep(0.08, 0.095, ax) * CL.smoothstep(0.50, 0.48, P[:, 1]) * CL.smoothstep(0.17, 0.155, ax))           # side seams
        if pocket:
            h += pocket_height(P, pocket)
        return h

    def neck(P, N):
        return NMP.knit_rib(np.arctan2(P[:, 0], P[:, 2] - 0.004) * 0.075, amp=0.0005, pitch=0.0040)

    def cuff(key):
        def f(P, N):
            ax = np.abs(P[:, 0])
            s = np.arctan2(P[:, 2], P[:, 1] - ARM_Y) * 0.05
            return NMP.jersey(P) + NMP.stitch_line(ax - (xc[key] + 0.001), s) + NMP.seam(ax - (xc[key] - 0.0075))
        return f
    spec = {"shirt": NMP.NM(shirt, 2048 if pocket else 1024), "neck_rib": NMP.NM(neck, 512),
            **{k: NMP.NM(cuff(k), 512) for k in cuffs}}
    if hem is not None:
        # hem band: jersey + one stitch line round its middle (also gives the band UVs - it shipped without any)
        yh = float(C.get_verts3(hem)[:, 1].mean())

        def band(P, N):
            return NMP.jersey(P) + NMP.stitch_line(P[:, 1] - yh, np.arctan2(P[:, 0], P[:, 2]) * 0.11)
        spec[hem.name] = NMP.NM(band, 512)
    return spec


def drape(shell, y_top=0.445, y_full=0.40, flare=0.035, axis_z=0.01, bins=48):
    """Clothing-sheet t-shirt hangs straight from the chest/belly: below y_full the shell never curves back in
    towards the hips (no balloon hem); it keeps the widest radius of the belly band per angle, flaring a little
    towards the hem. Only pushes outwards (layer contract safe)."""
    P = C.get_verts3(shell)
    torso = np.abs(P[:, 0]) < 0.15
    q = P[:, 2] - axis_z
    a = np.arctan2(P[:, 0], q)
    r = np.hypot(P[:, 0], q)
    k = ((a + np.pi) / (2 * np.pi) * bins).astype(int) % bins
    band = torso & (P[:, 1] > 0.36) & (P[:, 1] < y_top)
    rmax = np.zeros(bins)
    np.maximum.at(rmax, k[band], r[band])
    rmax = np.maximum(rmax, (np.roll(rmax, 1) + np.roll(rmax, -1)) / 2)
    t = np.clip((y_top - P[:, 1]) / (y_top - y_full), 0, 1)
    t = t * t * (3 - 2 * t)
    tgt = rmax[k] * (1 + flare * np.clip((y_full - P[:, 1]) / 0.1, 0, 1))
    newr = np.where(torso, np.maximum(r, r + (tgt - r) * t), r)
    P[:, 0] = np.sin(a) * newr
    P[:, 2] = axis_z + np.cos(a) * newr
    C.set_verts3(shell, P)


def box_torso(shell, y_lo=CL.SHIRT_HEM - 0.02, y_box=0.47, y_free=0.53, axis_z=0.01, bins=64, flare=0.0,
              ease=0.0):
    """Clothing-sheet tee/sweater silhouette: the torso hangs STRAIGHT from the chest to the hem (no bell from a
    narrow chest over a round belly, no pinched hem). Every torso row below y_box gets the same cross-section:
    per angle the widest radius of the whole torso band (smoothed round the loop), + `ease`; blended back to the
    body-following shape between y_box and y_free (shoulders/armpits). Only pushes outwards (layer contract)."""
    P = C.get_verts3(shell)
    torso = np.abs(P[:, 0]) < 0.155
    wx = CL.smoothstep(0.165, 0.135, np.abs(P[:, 0]))          # soft side edge (no step at the armpit)
    q = P[:, 2] - axis_z
    a = np.arctan2(P[:, 0], q)
    r = np.hypot(P[:, 0], q)
    k = ((a + np.pi) / (2 * np.pi) * bins).astype(int) % bins
    band = torso & (P[:, 1] > y_lo) & (P[:, 1] < y_box + 0.01)
    rmax = np.zeros(bins)
    np.maximum.at(rmax, k[band], r[band])
    for _ in range(4):
        rmax = np.maximum(rmax, (np.roll(rmax, 1) + np.roll(rmax, -1)) / 2)
    for _ in range(3):
        rmax = 0.5 * rmax + 0.25 * (np.roll(rmax, 1) + np.roll(rmax, -1))
    rmax = rmax + ease
    t = np.clip((y_free - P[:, 1]) / (y_free - y_box), 0, 1)
    t = t * t * (3 - 2 * t) * wx
    tgt = rmax[k] * (1 + flare * np.clip((y_box - P[:, 1]) / (y_box - y_lo), 0, 1))
    newr = np.maximum(r, r + (tgt - r) * t)
    P[:, 0] = np.sin(a) * newr
    P[:, 2] = axis_z + np.cos(a) * newr
    C.set_verts3(shell, P)

def sleeve_ease(shell, ease=0.004):
    """Looser short sleeves (clothing-sheet): +ease radially round the arm axis towards the sleeve end, so raised
    arms (jump) never push the upper-arm skin through the sleeve."""
    P = C.get_verts3(shell)
    ax = np.abs(P[:, 0])
    # smooth in BOTH directions: a hard |y - ARM_Y| < 0.08 cut left a step (a raised ridge running from the collar
    # down the sloping shoulder to the sleeve - user-found defect, Q65)
    w = CL.smoothstep(0.13, 0.19, ax) * CL.smoothstep(0.085, 0.055, np.abs(P[:, 1] - ARM_Y))
    c = np.stack([P[:, 0], np.full(len(P), ARM_Y), np.zeros(len(P))], 1)
    r = P - c
    r[:, 0] = 0
    rl = np.maximum(np.linalg.norm(r, axis=1, keepdims=True), 1e-9)
    C.set_verts3(shell, P + r / rl * (ease * w)[:, None])


def shoulder_ease(shell, f, ease=0.0025):
    """Shoulder cap room for raised arms (jump: the deltoid top bulged 2-5 mm through the shirt where the shell is
    crushed between shoulder and neck). Wide smooth ramps on every side (no ridge - Q65 user defect)."""
    P = C.get_verts3(shell)
    ax = np.abs(P[:, 0])
    w = CL.smoothstep(0.07, 0.10, ax) * CL.smoothstep(0.165, 0.135, ax) * \
        CL.smoothstep(0.54, 0.575, P[:, 1]) * CL.smoothstep(0.645, 0.615, P[:, 1])
    m = w > 1e-4
    P[m] += C.normals(f, P[m]) * (ease * w[m])[:, None]
    C.set_verts3(shell, P)


def flatten_hem(shell, y_top=0.335, iters=6):
    """Straight, flat hem: relax the lowest rows around the waist in x/z (no gathered / elastic waviness)."""
    P = C.get_verts3(shell)
    E = C.edges_np(shell)
    low = (P[:, 1] < y_top) & (np.abs(P[:, 0]) < 0.16)
    for _ in range(iters):
        avg, _ = C.neighbors_avg(P, E)
        Q = P.copy()
        Q[low, 0] += 0.6 * (avg[low, 0] - P[low, 0])
        Q[low, 2] += 0.6 * (avg[low, 2] - P[low, 2])
        P = Q
    C.set_verts3(shell, P)


def enforce_offset(shell, f, extra=0.0):
    """Layer contract after reshaping: shirt >= shirt_off (+extra over the pants' belt loops/stitches)."""
    P = C.get_verts3(shell)
    need = CL.shirt_off(P) + extra * (P[:, 1] < 0.40)
    d = f(P)
    bad = d < need
    if bad.any():
        P[bad] += C.normals(f, P[bad]) * (need[bad] - d[bad])[:, None]
        C.set_verts3(shell, P)


def hem_band(shell, mat, lift=0.0080, rw=0.0030, rh=0.0085, out_push=0.0022, name="hem_band"):
    """Flat turned-up hem band round the bottom edge (clothing-sheet t-shirt). The shell's hem loop is first
    snapped to a clean level ring sampled by angle (no zig-zag from the body faces -> no blobs in the band)."""
    idx = CL.opening_loop(shell, lambda c: c[1] < 0.36)
    P = C.get_verts3(shell)
    ax = P[idx].mean(0)
    ring = CL.clean_ring(P[idx], (ax[0], ax[2]), n=30, smooth=3, y=float(P[idx, 1].mean()))
    CL.snap_opening(shell, idx, ring)
    o = CL.sweep_ring(name, ring + np.array([0, lift, 0]), rw, rh, mat, out_push=out_push)
    o["layer"] = 2
    return o


def crew_rib(shell, mat, f=None, rw=0.0088, rh=0.0098, out_push=0.0018, name="neck_rib", hug=0.0085):
    """Thick clean crew-neck rib (clothing-sheet t-shirt): the shell's neckline is snapped to a smooth closed
    ring (radius + height resampled by angle, heavily smoothed), and the rib torus is swept round it."""
    idx = CL.opening_loop(shell, lambda c: c[1] > 0.57 and abs(c[0]) < 0.05)
    P = C.get_verts3(shell)
    ax = P[idx].mean(0)
    ring = CL.clean_ring(P[idx], (ax[0], ax[2]), n=36, smooth=10)
    if f is not None:      # hug the neck all round (no dark gap into the shirt behind the collar)
        for i in range(len(ring)):
            o3 = np.array([ax[0], ring[i, 1], ax[2]])
            d = ring[i] - o3
            d /= np.linalg.norm(d)
            ring[i] = o3 + d * (C.surface_along(f, o3, d[None])[0] + hug)
        for _ in range(3):
            ring = 0.5 * ring + 0.25 * (np.roll(ring, 1, 0) + np.roll(ring, -1, 0))
    CL.snap_opening(shell, idx, ring)
    o = CL.sweep_ring(name, ring, rw, rh, mat, out_push=out_push)
    o["layer"] = 3
    return o


def rolled_cuffs(shell, mat, sleeve_x=CL.SLEEVE_X, rw=0.0068, rh=0.0098, out_push=0.0026, inset=0.0072):
    """Thick rolled sleeve cuffs (Q62 turnaround tee): a chunky band round each sleeve end."""
    out = []
    for s in (1, -1):
        o = CL.loop_band(f"cuff_{'L' if s > 0 else 'R'}", shell, lambda c, s=s: c[0] * s > sleeve_x - 0.02, rw, rh,
                         mat, out_push=out_push, smooth=3, keep_radius=True)
        P = C.get_verts3(o)
        P[:, 0] -= s * inset
        C.set_verts3(o, P)
        o["layer"] = 2
        out.append(o)
    return out


def ray_front(bvh, x, y, out=0.0):
    hit = bvh.ray_cast(C.to_bl(np.array([x, y, 0.4])), C.to_bl(np.array([0, 0, -1.0])), 0.6)
    q = C.np_from_bl(np.array([hit[0][:]]))[0]
    n = C.np_from_bl(np.array([hit[1][:]]))[0]
    return q + n * out


POCKET = (0.056, 0.503, 0.036, 0.040)     # centre x (wearer's left chest), centre y, width, height


def chest_pocket(shell, mat, name="pocket", rect=None):
    """Small chest patch pocket (Q63 girl turnaround tee): a thin plate following the shirt front, round bottom
    corners; the top hem + edge stitching come from its normal map."""
    bvh = CL.rest_bvh([shell])
    cx, cy, w, h = rect or POCKET
    nu, nv = 7, 7
    V = []
    for j in range(nv):
        for i in range(nu):
            u, v = i / (nu - 1) - 0.5, j / (nv - 1) - 0.5
            x, y = cx + u * w, cy + v * h
            V.append(ray_front(bvh, x, y, out=0.0026))      # lifted over the DECIMATED shell (rays hit the source)
    F = [[j * nu + i, j * nu + i + 1, (j + 1) * nu + i + 1, (j + 1) * nu + i] for j in range(nv - 1) for i in range(nu - 1)]
    o = C.mesh_obj(name, smooth_grid(np.array(V), nu, nv), F, mat)
    C.fix_normals(o, outward_from=(cx, cy, 0.0))
    CL.solidify(o, 0.0011, 1.0).use_even_offset = False   # even offset spiked the corners on the curved chest
    o["layer"] = 3
    return o


def pocket_relief(rect=None):
    cx, cy, w, h = rect or POCKET

    def f(P, N):
        dx, dy = np.abs(P[:, 0] - cx) - (w / 2 - 0.003), P[:, 1] - (cy - h / 2 + 0.003)
        edge = np.maximum(dx, -dy)                                   # sides + bottom, inset 3 mm
        hem = P[:, 1] - (cy + h / 2 - 0.007)
        return (NMP.jersey(P) + NMP.stitch_line(edge, P[:, 1] + P[:, 0], depth=0.00025) * (hem < 0.002)
                + NMP.stitch_line(hem, P[:, 0], depth=0.00025) - 0.0002 * NMP.band(hem - 0.003, 0.0008, 0.8))
    return NMP.NM(f, 256)


def weigh_top_part(o, base, shell=None):
    """Patch pockets / plackets copy the weights of the nearest SHIRT vertex (they must move exactly with the cloth
    under them). Nearest-BODY weights picked up the arm near the armpit and dragged the pocket corner; a rigid chest
    bone let the shirt swallow it when the arms hang down (user-found 'dented pocket', Q65)."""
    if shell is not None and o.name.startswith(("pocket", "kpocket", "placket", "button", "hem_band", "cuff_", "string",
                                                "aglet", "collar", "hood_bead")):
        from mathutils.kdtree import KDTree
        from mathutils import Vector
        S = C.get_verts3(shell)
        W = RG.weight_matrix(shell)
        ids = np.arange(len(S))
        nn = 8
        if o.name.startswith(("hem_band", "cuff_")):
            # bands sit ON the shell's open edge: copy the edge loop's own weights (2 nearest loop verts). The 8
            # nearest shell verts mixed in rows above the edge, so in sit the band parted from the hem at the back
            # corners (peeling flap + trousers specks, Q65 r11)
            cnt = {}
            for f in shell.data.polygons:
                for k in f.edge_keys:
                    cnt[k] = cnt.get(k, 0) + 1
            ids = np.array(sorted({v for k, c in cnt.items() if c == 1 for v in k}))
            nn = 2
        kd = KDTree(len(ids))
        for j, i in enumerate(ids):
            kd.insert(Vector(S[i]), int(i))
        kd.balance()
        Wo = []
        for p in C.get_verts3(o):                      # smooth: inverse-distance blend of the nearest shirt verts
            hits = kd.find_n(Vector(p), nn)
            d0 = hits[0][2]
            w = np.array([1.0 / (d - d0 + 0.003) ** 2 for _, _, d in hits])
            Wo.append((w[:, None] * W[[j for _, j, _ in hits]]).sum(0) / w.sum())
        RG.set_weights(o, np.array(Wo))
        RG.attach(o, base.arm)
    else:
        PL.weight_like_body(o, base)


def pose_aware_weights(o, lap=0.35, under=0.15, lap_back=0.0):
    """Tee hem + sleeves in poses (cb-code findings): the lower FRONT of the hem shares `lap` of its weight with
    its own thigh (sit: lifts over the lap instead of a rigid tube the elbows sink into / that pokes into the
    trousers); the sleeve UNDERSIDE keeps `under` of its arm weight on the chest (arms hanging: it no longer
    rotates into the shirt body)."""
    W = RG.weight_matrix(o)
    if not len(W):
        return
    P = C.get_verts3(o)
    low = CL.smoothstep(0.36, 0.31, P[:, 1])
    # front: `lap` (over the lap); sides + back: `lap_back` (sit: the seat / hip of the trousers rotates with the
    # thigh and poked through a hips-only hem at the back corners - Q65 sit sheet)
    hem = low * (lap_back / lap + (1 - lap_back / lap) * CL.smoothstep(-0.06, 0.08, P[:, 2]))   # wide: no side kink
    ax = np.abs(P[:, 0])
    # underside near the armpit only: on the outer sleeve / cuff the chest share made the sleeve lag when the arms
    # go up (jump: upper-arm skin 5-7 mm through the cuff underside) -> fade out before the cuff
    und = CL.smoothstep(0.115, 0.13, ax) * CL.smoothstep(0.155, 0.14, ax) * \
        CL.smoothstep(ARM_Y + 0.01, ARM_Y - 0.05, P[:, 1])
    hips, chest = RG.BONES.index("Hips"), RG.BONES.index("Spine2")
    for side, sgn in (("Left", 1), ("Right", -1)):
        m = (P[:, 0] * sgn > 0).astype(float)
        leg = RG.BONES.index(side + "UpLeg")
        t = lap * hem * m
        moved = W * t[:, None]
        W = W - moved
        W[:, leg] += moved.sum(1)
        for b in (side + "Arm", side + "ForeArm"):
            j = RG.BONES.index(b)
            t2 = under * und * m
            W[:, chest] += W[:, j] * t2
            W[:, j] *= 1 - t2
    RG.set_weights(o, W)


TEE_LONGER, TEE_EASE = 0.008, 0.003       # Q62 ref review: tee a little longer + a touch fuller


def seat_ease(shell, f, ease=0.010):
    """Room over the trousers' seat + back patch pockets at the back of the hem: seated, the seat rotates with the
    thighs and its pockets poked through a body-tight tee back (charcoal specks, Q65 r11 sit sheet)."""
    P = C.get_verts3(shell)
    w = CL.smoothstep(0.38, 0.32, P[:, 1]) * CL.smoothstep(0.05, -0.01, P[:, 2]) * \
        CL.smoothstep(0.20, 0.17, np.abs(P[:, 0]))
    m = w > 1e-4
    P[m] += C.normals(f, P[m]) * (ease * w[m])[:, None]
    C.set_verts3(shell, P)


def lengthen_hem(shell, dy, y_top=0.36):
    """Stretch the lowest rows down by up to dy (smooth ramp below y_top; the hem loop moves the full dy)."""
    P = C.get_verts3(shell)
    y0 = float(P[:, 1].min())
    t = np.clip((y_top - P[:, 1]) / max(y_top - y0, 1e-6), 0, 1)
    P[:, 1] -= dy * t
    C.set_verts3(shell, P)


def make_tee(base, pid, label, pocket=False):
    """Casual tee (clothing-sheet + Q62/Q63 turnarounds): straight box torso, flat hem band continuous with the
    body, clean crew rib, thick rolled sleeve cuffs; optional chest patch pocket."""
    shirt = CL.build_shirt(base.body, base.f, base.labels, base.mats, style="tshirt")
    lengthen_hem(shirt, TEE_LONGER)
    box_torso(shirt, ease=TEE_EASE)
    seat_ease(shirt, base.f)
    sleeve_ease(shirt)
    shoulder_ease(shirt, base.f)
    enforce_offset(shirt, base.f)
    cuffs = rolled_cuffs(shirt, base.mats["main"])
    rib = [crew_rib(shirt, base.mats["main"], base.f)]
    hem = hem_band(shirt, base.mats["main"], lift=0.0085, rw=0.0024, rh=0.0085, out_push=0.0004)
    objs = [shirt] + cuffs + rib + [hem]
    # the tee pocket is baked into the shirt's map (same colour); a separate plate peeled / notched under skinning
    relief = tshirt_relief(rib[0], {o.name: o for o in cuffs}, pocket=POCKET if pocket else None, hem=hem)
    PL.weight_like_body(shirt, base)
    pose_aware_weights(shirt)
    for o in objs[1:]:          # hem band + cuffs: the shirt's own (pose-aware) weights -> they never part from it
        weigh_top_part(o, base, shirt)
    for o in objs:
        C.add_subsurf(o, 0, 1)
        RG.order_modifiers(o)
    return PL.Part("top", pid, label, objs, decimate={"cuff_": 0.9, "shirt": 0.80}, cover_keep=tee_neck_keep, cover_erode=1,
                   normal_maps=NMP.with_clay(relief))


# ---------------------------------------------------------------------------------- long sleeves ----
WRIST_X = 0.282


def build_top_shell(base, sleeve_x, mat, ease=0.0, neck_y=CL.NECK_Y, neck_r=0.072, thick=0.0035):
    """Body-derived top shell (clothes.build_shirt generalised): sleeve length `sleeve_x` (to the wrist for long
    sleeves), knit `ease` added to the shirt offset, sleeves standing off the arm by a radius that TAPERS with the
    (Q59 slim) forearm instead of a fixed tube."""
    P = C.get_verts3(base.body)
    bad = set(("head", "ear", "hand", "thumb", "index", "middle", "ring", "pinky", "thigh", "shin", "foot"))
    if sleeve_x < 0.21:
        bad.add("forearm")
    badm = np.array([lb.split("_")[0] in bad for lb in base.labels])
    rn = np.hypot(P[:, 0], P[:, 2] - 0.004)
    neck_hole = (P[:, 1] > neck_y) & (rn < neck_r)
    lim = sleeve_x + (0.012 if sleeve_x < 0.21 else 0.0)      # long sleeves: never reach into the hand join
    vm = ~badm & ~neck_hole & (P[:, 1] >= CL.SHIRT_HEM - 0.012) & (P[:, 1] <= 0.64) & (np.abs(P[:, 0]) <= lim)
    sh = CL.subset(base.body, vm, "shirt", mat)
    off = lambda Q: CL.shirt_off(Q) + ease          # noqa: E731

    def sleeves(Q):
        Q = Q.copy()
        ax = np.abs(Q[:, 0])
        w = CL.smoothstep(0.115, 0.19, ax) * CL.smoothstep(0.085, 0.055, np.abs(Q[:, 1] - ARM_Y))
        c = np.stack([Q[:, 0], np.full(len(Q), ARM_Y), np.zeros(len(Q))], 1)
        r = Q - c
        r[:, 0] = 0
        rl = np.linalg.norm(r, axis=1)
        R = np.interp(ax, [0.12, 0.20, 0.25, WRIST_X], [0.054, 0.046, 0.038, 0.034]) + 0.5 * ease
        newr = rl + (np.maximum(rl, R) - rl) * w
        return c + r * (newr / np.maximum(rl, 1e-9))[:, None]

    def snap(Q, bnd):
        Q = Q.copy()
        sl = bnd & (np.abs(Q[:, 0]) > 0.14) & (Q[:, 1] > 0.45)
        Q[sl, 0] = np.sign(Q[sl, 0]) * sleeve_x
        hem = bnd & (Q[:, 1] < 0.4) & ~sl
        Q[hem, 1] = CL.SHIRT_HEM
        return Q

    CL.inflate(sh, base.f, off, iters=8, snap=snap, extra=sleeves)
    CL.solidify(sh, thick)
    sh["layer"] = 2
    return sh


def rib_cuffs(shell, mat, sleeve_x, rw=0.0045, rh=0.0110, out_push=0.0008, inset=0.0105, name="cuff"):
    """Knit rib cuffs at the sleeve ends (sweater / hoodie): a snug band, flush with the sleeve end."""
    out = []
    for s in (1, -1):
        o = CL.loop_band(f"{name}_{'L' if s > 0 else 'R'}", shell, lambda c, s=s: c[0] * s > sleeve_x - 0.02, rw, rh,
                         mat, out_push=out_push, smooth=6, keep_radius=True)   # smoother rim (Q65: jaggy in side view)
        P = C.get_verts3(o)
        P[:, 0] -= s * inset
        C.set_verts3(o, P)
        o["layer"] = 2
        out.append(o)
    return out


def knit_relief(rib_objs, cuffs, sleeve_x, stitch=0.0028):
    """Sweater knit (clothing-sheet 'Sweater / Pullover'): stockinette V columns on the body + sleeves, vertical
    rib on the collar / cuffs / hem band, raglan-ish armhole seam."""
    def body(P, N):
        ax = np.abs(P[:, 0])
        on_sleeve = ax > 0.135
        col = np.where(on_sleeve, np.arctan2(P[:, 2], P[:, 1] - ARM_Y) * 0.05, np.arctan2(P[:, 0], P[:, 2]) * 0.12)
        row = np.where(on_sleeve, ax, P[:, 1])
        v = np.abs(np.sin(np.pi * col / stitch))                        # columns
        chev = np.sin(2 * np.pi * (row + 0.5 * stitch * v) / (stitch * 1.1))
        h = 0.00012 * v * chev + 0.00003 * NMP.value_noise(P, 900.0)
        return h

    def rib_v(P, N):            # ribs running across the band (cuffs: round the arm, hem: vertical)
        return NMP.knit_rib(np.arctan2(P[:, 0], P[:, 2]) * 0.12, amp=0.0004, pitch=0.0034)

    def rib_arm(P, N):
        return NMP.knit_rib(np.arctan2(P[:, 2], P[:, 1] - ARM_Y) * 0.04, amp=0.0004, pitch=0.0034)
    out = {"shirt": NMP.NM(body, 1024), "neck_rib": NMP.NM(rib_v, 512), "hem_band": NMP.NM(rib_v, 512)}
    out.update({c.name: NMP.NM(rib_arm, 512) for c in cuffs})
    return out


SWEATER_RED = "#c4453a"


def weigh_long_top(sh, objs, base):
    """Tee weighting contract for every top: shell = body weights + pose-aware hem/underside shares; bands, cuffs,
    pockets take the shell's own (edge-loop) weights; the rest (ribs, hood, strings) the body's."""
    PL.weight_like_body(sh, base)
    pose_aware_weights(sh)
    for o in objs:
        if o is sh:
            continue
        if o.name.startswith(("string", "aglet")):
            RG.rigid(o, "Spine2", base.arm)        # cords hang off the chest: no shoulder / head bones (posed kink)
        elif o.name.startswith(("hem_band", "cuff_", "kpocket", "pocket", "placket", "button", "collar", "hood_bead")):
            weigh_top_part(o, base, sh)
        else:
            PL.weight_like_body(o, base)


def sweater(base):
    """Sweater / pullover (clothing-sheet): chunky knit, long sleeves to the wrist following the slim forearm, rib
    cuffs, rib crew collar, deep rib hem band; the body blouses slightly over the hem rib."""
    m = C.material("main.013", SWEATER_RED, 0.85, sheen=0.5)
    sx = WRIST_X - 0.008
    sh = build_top_shell(base, sx, m, ease=0.004, thick=0.0045)
    box_torso(sh, ease=0.003)
    seat_ease(sh, base.f)
    enforce_offset(sh, base.f)
    cuffs = rib_cuffs(sh, m, sx, out_push=-0.0012, rw=0.0050, rh=0.0125)   # rib gathers in at the wrist
    rib = crew_rib(sh, m, base.f, rw=0.0080, rh=0.0110, out_push=0.0016, hug=0.0112)   # inner side 3 mm off the neck (poses)
    hem = hem_band(sh, m, lift=0.0145, rw=0.0048, rh=0.0145, out_push=0.0004)
    objs = [sh] + cuffs + [rib, hem]
    relief = knit_relief(rib, cuffs, sx)
    weigh_long_top(sh, objs, base)
    for o in objs:
        C.add_subsurf(o, 0, 1)
        RG.order_modifiers(o)
    return PL.Part("top", "v2-sweater", "Sweater", objs, decimate={"shirt": 0.64, "cuff_": 0.9, "hem_band": 0.85},
                   cover_keep=tee_neck_keep, cover_erode=1, normal_maps=NMP.with_clay(relief))


# ------------------------------------------------------------------------------------------ hoodie ----
HOODIE_YELLOW = "#d99f2b"
CREAM = "#f3ecdc"


def front_grid(bvh, xs, ys, out, shape=None):
    """Grid of points ray-cast onto the front of a mesh (rows = ys, cols = xs(row) or xs)."""
    V = []
    for j, y in enumerate(ys):
        row = xs(j) if callable(xs) else xs
        for x in row:
            V.append(ray_front(bvh, x, y, out=out))
    return np.array(V)


def grid_faces(nu, nv, flip=False):
    F = []
    for j in range(nv - 1):
        for i in range(nu - 1):
            q = [j * nu + i, j * nu + i + 1, (j + 1) * nu + i + 1, (j + 1) * nu + i]
            F.append(q[::-1] if flip else q)
    return F


def kangaroo_pocket(shell, mat):
    """Hoodie kangaroo pocket (clothing-sheet): a wide trapezoid patch on the belly, slanted hand openings."""
    bvh = CL.rest_bvh([shell])
    ys = np.linspace(0.330, 0.402, 4)
    nu = 7

    def xs(j):
        t = j / 3
        half = 0.078 - 0.026 * t
        return np.linspace(-half, half, nu)
    V = front_grid(bvh, xs, ys, out=0.0010)
    o = C.mesh_obj("kpocket", V, grid_faces(nu, 4), mat)
    C.fix_normals(o, outward_from=(0, 0.36, 0.0))
    CL.solidify(o, 0.0020, 1.0)
    o["layer"] = 3
    return o


def hood(base, mat, shell=None):
    """Hood lying down on the upper back (clothing-sheet hoodie): a soft thick mass behind the neck + a rolled
    opening rim crossing over at the front of the neck."""
    # draped volume lying ON the upper back + shoulder tops (Q65 r2: the old ellipsoid read as a ball behind the
    # neck): a shell between body+inner and body+outer, thickest at the fold near the neck, masked to a wide,
    # flat region of the back; its inner side starts right at the neck rib (no dark slit at the back of the neck)
    reg = C.sd_ellipsoid((0, 0.585, -0.060), (0.125, 0.062, 0.090))

    def g(P):
        d = base.f(P)
        t = 0.016 + 0.008 * CL.smoothstep(0.55, 0.615, P[:, 1])       # soft VOLUME: 16-24 mm off the back (Q65 r3)
        t = 0.006 + (t - 0.006) * CL.smoothstep(0.0, 0.012, -reg(P))   # only the last 12 mm thin (under the edge bead)
        inner = 0.004 + 0.006 * CL.smoothstep(0.60, 0.56, P[:, 1])     # hugs the neck at the top edge
        band = C.smax_v(d - (inner + t), inner - d, 0.004)
        e = C.smax_v(band, reg(P), 0.016)                              # (no sawtooth rim at the shoulder side)
        return C.smax_v(e, P[:, 2] + 0.012, 0.016)                     # back only
    hd = C.blob("hood", g, (0, 0.585, -0.062), (0.136, 0.072, 0.092), mat, res=4, relax=8)   # cage encloses the region (no sawtooth edge)
    pts = []
    for th in np.radians(np.linspace(-100, 100, 13)):   # rim ends before the back (no knob behind the neck)
        y = 0.622 - 0.030 * max(0.0, math.cos(th)) ** 2
        o3 = np.array([0, y, 0.004])
        d = np.array([math.sin(th), 0, math.cos(th)])
        r = C.surface_along(base.f, o3, d[None])[0] + 0.011
        pts.append(o3 + d * r)
    pts = np.array(pts)
    for _ in range(4):                                   # smooth rim line (the body SDF made it wavy)
        pts[1:-1] = 0.5 * pts[1:-1] + 0.25 * (pts[:-2] + pts[2:])
    rim = C.tube("hood_rim", list(pts), [(0.0110, 0.0075)] * len(pts), mat, segs=6)
    out = [hd, rim]
    # rounded rolled EDGE BEAD (Q65 r3): a ~7 mm tube along the hood's outline, sitting on the shirt, so the hood
    # ends in a clean round silhouette (hides the blob edge); the top of the outline meets the neck rib (no bead)
    bvh = CL.rest_bvh([shell]) if shell is not None else None
    if bvh is not None:
        cx, cy, ax, ay = 0.0, 0.585, 0.118, 0.057
        bead = []
        for ph in np.radians(np.linspace(160, 380, 21)):          # sides + bottom (sin < ~0.34 at the ends)
            x, y = cx + ax * math.cos(ph), cy + ay * math.sin(ph)
            hit = bvh.ray_cast(C.to_bl(np.array([x, y, -0.35])), C.to_bl(np.array([0, 0, 1.0])), 0.5)
            if hit[0] is None:
                continue
            q = C.np_from_bl(np.array([hit[0][:]]))[0]
            n = C.np_from_bl(np.array([hit[1][:]]))[0]
            n = n if n[2] < 0 else -n
            bead.append(q + n * 0.0045)
        if len(bead) > 4:
            B = np.array(bead)
            for _ in range(3):
                B[1:-1] = 0.5 * B[1:-1] + 0.25 * (B[:-2] + B[2:])
            tb = C.tube("hood_bead", list(B), [0.0035] * len(B), mat, segs=6)
            out.append(tb)
    for o in out:
        o["layer"] = 3
    return out


def drawstrings(base, mat, shell=None, r_cord=0.0016, gap=0.0018):
    """Round cream cords (~3 mm) LYING on the shirt front (gap mm off the actual shell, following the chest/belly
    curve, smoothed), from just under the neck rib, ending in a rounded aglet (tapered tube). Rigid to Spine2
    (weigh_long_top): posed shoulder/head weights had kinked them."""
    bvh = CL.rest_bvh([shell]) if shell is not None else None
    out = []
    for s in (1, -1):
        pts = []
        for y in np.linspace(0.590, 0.512, 8):        # starts below the rib edge (no cap speck on the rib)
            x = s * (0.020 + 0.0035 * (0.590 - y) / 0.078)
            if bvh is not None:
                q = ray_front(bvh, x, y, out=gap + r_cord)
            else:
                rr = C.surface_along(base.f, np.array([x, y, 0.004]), np.array([[0, 0, 1.0]]))[0] + 0.0175
                q = np.array([x, y, 0.004 + rr])
            pts.append(q)
        P = np.array(pts)
        for _ in range(3):                             # smooth the curve (no kinks from the shell facets)
            P[1:-1] = 0.5 * P[1:-1] + 0.25 * (P[:-2] + P[2:])
        pts = list(P)
        out.append(C.tube(f"string_{'L' if s > 0 else 'R'}", pts, [r_cord] * len(pts), mat, segs=6))
        d = pts[-1] - pts[-2]
        d /= np.linalg.norm(d)
        ag = [pts[-1] - d * 0.0015 + d * t for t in (0.0, 0.004, 0.0065, 0.0080)]
        out.append(C.tube(f"aglet_{'L' if s > 0 else 'R'}", ag, [r_cord * 1.45, r_cord * 1.45, r_cord * 1.3, r_cord * 0.85],
                          mat, segs=6))                              # blunt, rounded end
    for o in out:
        o["layer"] = 3
    return out


def hoodie(base):
    """Hoodie (clothing-sheet 'Hoodie'): fleece, long sleeves with rib cuffs, rib hem band, hood down on the back
    with a crossover rim, cream drawstrings + aglets, kangaroo pocket."""
    m = C.material("main.014", HOODIE_YELLOW, 0.85, sheen=0.45)
    cream = C.material("detail.014", CREAM, 0.7)
    sx = WRIST_X - 0.008
    sh = build_top_shell(base, sx, m, ease=0.005, thick=0.0045)
    box_torso(sh, ease=0.004)
    seat_ease(sh, base.f)
    enforce_offset(sh, base.f)
    cuffs = rib_cuffs(sh, m, sx, out_push=-0.0012, rw=0.0050, rh=0.0125)
    rib = crew_rib(sh, m, base.f, rw=0.0070, rh=0.0090, out_push=0.0016, hug=0.0102)
    hem = hem_band(sh, m, lift=0.0145, rw=0.0048, rh=0.0145, out_push=0.0004)
    # hood drape dropped (Q65 r3 fallback, t1p): it fought in 6 iterations (ball / pancake / sawtooth / bead drift);
    # the hoodie ships with the rib neck + cords; the hood returns later as an up/down variant
    objs = [sh] + cuffs + [rib, hem, kangaroo_pocket(sh, m)] + drawstrings(base, cream, sh)
    relief = knit_relief(rib, cuffs, sx)

    def fleece(P, N):
        return 0.00005 * NMP.value_noise(P, 700.0) + 0.00003 * NMP.value_noise(P + 3.0, 1500.0)
    relief["shirt"] = NMP.NM(fleece, 1024)
    kx = lambda P: np.abs(P[:, 0]) - (0.078 - 0.026 * np.clip((P[:, 1] - 0.33) / 0.072, 0, 1)) + 0.004  # noqa: E731
    relief["kpocket"] = NMP.NM(lambda P, N: fleece(P, N) + NMP.stitch_line(kx(P), P[:, 1], depth=0.0003)
                               + NMP.stitch_line(P[:, 1] - 0.398, P[:, 0], depth=0.0003), 512)
    weigh_long_top(sh, objs, base)
    for o in objs:
        C.add_subsurf(o, 0, 1)
        RG.order_modifiers(o)
    return PL.Part("top", "v2-hoodie", "Hoodie", objs, decimate={"shirt": 0.72, "cuff_": 0.8, "hood_rim": 0.85, "hood_bead": 0.78, "hood": 0.9, "neck_rib": 0.65, "hem_band": 0.75},
                   cover_keep=tee_neck_keep, cover_erode=1, normal_maps=NMP.with_clay(relief))


# --------------------------------------------------------------------------------------- button-up ----
SHIRT_WHITE, TEAL_TRIM = "#f4f1ea", "#4fb3a7"
SHIRT_POCKET = (0.054, 0.486, 0.040, 0.046)     # clear of the armpit (arm weights)


def inherit_src_index(o, shell):
    """Give a plate ON the shell the src_index of its nearest shell vertex: its morph / frame keys are then the
    shell's own (exact), so it cannot pinch or drift off the shell under frame_female / body morphs (Q65 r2: the
    placket pinched at the bust; a nearest-BODY key transfer followed a different body vertex than the boxed shell)."""
    from mathutils.kdtree import KDTree
    from mathutils import Vector
    a = shell.data.attributes.get("src_index")
    if a is None:
        return
    si = np.zeros(len(shell.data.vertices), dtype=np.int64)
    a.data.foreach_get("value", si)
    S = C.get_verts3(shell)
    kd = KDTree(len(S))
    for i, q in enumerate(S):
        kd.insert(Vector(q), i)
    kd.balance()
    idx = [si[kd.find(Vector(q))[1]] for q in C.get_verts3(o)]
    b = o.data.attributes.get("src_index") or o.data.attributes.new("src_index", "INT", "POINT")
    b.data.foreach_set("value", np.array(idx, dtype=np.int32))


def smooth_grid(V, nu, nv, iters=3):
    """Laplacian-smooth a (nv x nu) plate grid in place (interior only): no steps / dog-ears from stray rays."""
    G = V.reshape(nv, nu, 3).copy()
    for _ in range(iters):
        H = G.copy()
        H[1:-1, 1:-1] = 0.5 * G[1:-1, 1:-1] + 0.125 * (G[:-2, 1:-1] + G[2:, 1:-1] + G[1:-1, :-2] + G[1:-1, 2:])
        H[0, 1:-1] = 0.5 * G[0, 1:-1] + 0.25 * (G[0, :-2] + G[0, 2:])          # edges along themselves
        H[-1, 1:-1] = 0.5 * G[-1, 1:-1] + 0.25 * (G[-1, :-2] + G[-1, 2:])
        H[1:-1, 0] = 0.5 * G[1:-1, 0] + 0.25 * (G[:-2, 0] + G[2:, 0])
        H[1:-1, -1] = 0.5 * G[1:-1, -1] + 0.25 * (G[:-2, -1] + G[2:, -1])
        G = H
    return G.reshape(-1, 3)


def rolled_collar(base, mat, shell=None, neck_y=0.614, stand_h=0.0085, leaf=(0.008, 0.012), drop=0.024, thick=0.0030, n=20):
    """Shirt collar = a thin STAND round the neck + the turned-down LEAF as one rolled tube with a flat elliptical
    cross-section lying on the shirt (round edges by construction, no flat planes / back shelf). leaf = half-depth
    at the back / at the front points; the points drop `drop` in front."""
    f = base.f
    g = CL.shirt_surface(f)
    bvh = CL.rest_bvh([shell]) if shell is not None else None
    out = []
    # stand: open at the front (+-20 deg), hugging the neck just above the neckline
    sp = []
    for th in np.radians(np.linspace(20, 340, 16)):
        d = np.array([math.sin(th), 0, math.cos(th)])
        o3 = np.array([0, neck_y + stand_h * 0.35, 0.003])
        sp.append(o3 + d * (C.surface_along(f, o3, d[None])[0] + 0.0060))   # sits ON the neckline (no float)
    stand = C.tube("collar_stand", sp, [(0.0022, stand_h * 0.55)] * len(sp), mat, segs=5, cap=True)
    stand["layer"] = 3
    out.append(stand)
    # leaf: one tube per side from the front point round to the back centre (they meet at the back)
    for s in (1, -1):
        pts, rad, ups = [], [], []
        for u in np.linspace(0.0, 1.0, n // 2):
            th = math.radians(14 + u * (180 - 14))
            d = np.array([s * math.sin(th), 0, math.cos(th)])
            w = leaf[1] + (leaf[0] - leaf[1]) * u ** 0.7
            yc = neck_y + stand_h - 0.8 * w - drop * (1 - u) ** 2.0
            o3 = np.array([0, yc, 0.0])
            r = C.surface_along(g, o3, d[None])[0] + 0.0030 + thick
            q = o3 + d * r
            if bvh is not None:                  # ON the real (boxed, eased) shell: first hit going OUT from the neck axis
                hit = bvh.ray_cast(C.to_bl(o3), C.to_bl(d), 0.25)      # (nearest-point snapping jumped onto the sleeve)
                if hit[0] is not None:
                    qs = C.np_from_bl(np.array([hit[0][:]]))[0]
                    ns = C.np_from_bl(np.array([hit[1][:]]))[0]
                    ns = ns if ns @ d > 0 else -ns
                    q = qs + ns * (0.0020 + thick)
            up = d * 0.8 + np.array([0, 1.0, 0])                          # steady frame: no flips along the ring
            pts.append(q)
            rad.append((w, thick))
            ups.append(up / np.linalg.norm(up))
        leaf_o = C.tube(f"collar_{'L' if s > 0 else 'R'}", pts, rad, mat, segs=8, cap=True, ups=ups)
        leaf_o["layer"] = 3
        out.append(leaf_o)
    return out


def front_placket(shell, mat, btn_mat, y0=CL.SHIRT_HEM + 0.004, y1=0.596, n=14, buttons=(0.345, 0.405, 0.465, 0.53)):
    """Centre-front button placket strip + round buttons ON the actual (boxed) shell."""
    bvh = CL.rest_bvh([shell])
    ys = np.linspace(y0, y1, n)
    xs = list(np.linspace(-0.0105, 0.0105, 3))
    V = smooth_grid(front_grid(bvh, xs, ys, out=0.0022), len(xs), n)   # clear of the decimated shell, no steps
    o = C.mesh_obj("placket", V, grid_faces(len(xs), n), mat)
    C.fix_normals(o, outward_from=(0, 0.45, 0.0))
    CL.solidify(o, 0.0024, 1.0)
    o["layer"] = 3
    out = [o]
    for i, y in enumerate(buttons):
        c = ray_front(bvh, 0.0, y, out=0.0060)
        r = (0.0058, 0.0058, 0.0022)
        b = C.blob(f"button_{i}", C.sd_ellipsoid(c, r), c, r, btn_mat, res=2, relax=1)
        b["layer"] = 3
        out.append(b)
    return out


def button_up(base):
    """Button-up shirt (clothing-sheet 'Button-up Shirt'): white short-sleeve shirt with teal turned-down collar,
    teal centre placket with white buttons, teal sleeve bands and a teal chest pocket."""
    m = C.material("main.015", SHIRT_WHITE, 0.75, sheen=0.3)
    teal = C.material("detail.015", TEAL_TRIM, 0.7, sheen=0.3)
    sh = build_top_shell(base, CL.SLEEVE_X, m, ease=0.001, neck_y=0.614)
    box_torso(sh)
    seat_ease(sh, base.f)
    sleeve_ease(sh)
    enforce_offset(sh, base.f)
    cuffs = rolled_cuffs(sh, teal, rw=0.0052, rh=0.0100, out_push=0.0016)
    # the rolled-tube collar (rolled_collar) snapped onto the sleeves / floated at the neck in 3 tries; the flap
    # collar with a Bezier roll + thickness is the stable base (round-2 look) - kept until a proper remodel
    collar = CL.collar(base.f, {"detail": m}, reach=0.014, drop=0.030, reach_front=0.006, nu=13, rows=5,
                       thick=0.0055, back_fall=0.008, rounded=True)
    hem = hem_band(sh, m, lift=0.006, rw=0.0018, rh=0.0060, out_push=0.0003)
    plk = front_placket(sh, teal, m)
    pk = chest_pocket(sh, teal, rect=SHIRT_POCKET)
    objs = [sh] + cuffs + collar + [hem] + plk + [pk]

    def poplin(P, N):
        ax = np.abs(P[:, 0])
        h = 0.00003 * NMP.value_noise(P, 1200.0)
        h += NMP.seam(P[:, 2], depth=0.0004) * (CL.smoothstep(0.07, 0.09, ax) * CL.smoothstep(0.16, 0.14, ax) * CL.smoothstep(0.52, 0.55, P[:, 1]))
        h += NMP.stitch_line(P[:, 1] - (CL.SHIRT_HEM + 0.006), P[:, 0], depth=0.00025) * (P[:, 1] < 0.40)
        return h
    relief = {"shirt": NMP.NM(poplin, 1024), "pocket": pocket_relief(SHIRT_POCKET),
              "placket": NMP.NM(lambda P, N: NMP.stitch_line(np.abs(P[:, 0]) - 0.0085, P[:, 1], depth=0.00025), 256)}
    weigh_long_top(sh, objs, base)
    for o in plk + [pk]:
        inherit_src_index(o, sh)
    for o in objs:
        C.add_subsurf(o, 0, 1)
        RG.order_modifiers(o)
    return PL.Part("top", "v2-button-up", "Button-up shirt", objs, decimate={"shirt": 0.82, "cuff_": 0.9, "hem_band": 0.75, "button": 0.5},
                   cover_keep=tee_neck_keep, cover_erode=1, normal_maps=NMP.with_clay(relief))


def tshirt(base):
    return make_tee(base, "v2-tshirt", "T-shirt")


def tshirt_pocket(base):
    return make_tee(base, "v2-tshirt-pocket", "T-shirt (pocket)", pocket=True)


PRESETS = [tshirt, tshirt_pocket, sweater, hoodie, button_up]


def build(base):
    """--only id1,id2 builds just those presets (pipeline keeps the others' manifest entries)."""
    only = PL.arg("--only")
    ids = only.split(",") if only else None
    return [f(base) for f in PRESETS if ids is None or f"v2-{f.__name__.replace('_', '-')}" in ids]


if __name__ == "__main__":
    PL.main("tops", build)
