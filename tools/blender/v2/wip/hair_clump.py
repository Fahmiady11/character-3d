"""Q79 'clumped stylized' hair: smooth plump rounded clump volumes over a smooth scalp dome, built as a clean quad
cage (STD = cage, HI = Catmull-Clark L1 of the same cage). No voxel union / decimation.

A clump = tube along a head-space path [(az, el, lift)] (see hair.L conventions), cross-section = flattened rounded
ellipse with `grooves` broad soft dips on its top side, width profile plump in the middle, rounded (hemispherical)
tip; the root end is sunk into the scalp dome. Clumps overlap each other like sculpted clay pieces.
"""
import math

import numpy as np

import common as C
import hair as H

GROOVE = (0.0035, 0.0075)   # depth, half-width of the between-clump grooves
FUSED = [False]
EDGES = []          # per-clump (tip-arc points, normal) for shingle steps
LINES = []          # clump centre lines of the current build (groove carving between clumps)


def clump(name, f_head, center, path, w, th=0.55, grooves=2, gdepth=0.22, tip=0.0, segs=8, rings=10, mat=None,
          root_sink=0.004, flick=0.0, world=None, edge=False, taper=False, pinch=0.0, point=False):
    ts = np.linspace(0, 1, rings)
    if world is not None:                       # free hanging clump: world-space control points
        path3 = H._catmull(np.asarray(world, float), rings)
        nrm = np.tile(np.array([0.0, 0.0, -1.0]), (rings, 1))   # 'up' of the section = away from the head (back)
    else:
        ctrl = np.array([np.append(H.dir_of(az, el), lift) for az, el, lift in path])
        S = H._catmull(ctrl, rings)
        dirs = S[:, :3] / np.linalg.norm(S[:, :3], axis=1, keepdims=True)
        lifts = S[:, 3] + flick * ts ** 3
        r = C.surface_along(f_head, center, dirs)
        surf = center + dirs * r[:, None]
        nrm = C.normals(f_head, surf)
        path3 = surf + nrm * lifts[:, None]
        path3[0] -= nrm[0] * (0.0 if FUSED[0] else root_sink)   # fused: no sunk roots (crown creases)
    LINES.append(path3.copy())
    if edge and world is None:                  # arc across the clump just above its rounded tip (shingle step)
        k = int(rings * 0.78)
        tg = path3[min(k + 1, rings - 1)] - path3[k - 1]
        tg /= np.linalg.norm(tg)
        n = nrm[k] - tg * (nrm[k] @ tg)
        n /= np.linalg.norm(n)
        b = np.cross(n, tg)
        wk = w * 1.1
        arc = [path3[k] + b * wk * t - tg * w * 0.35 * (1 - t * t) for t in np.linspace(-1, 1, 9)]
        EDGES.append((np.array(arc), n))
    # width: plump body, rounded tip (last 25 % closes as a quarter circle)
    if taper:                                   # flat nape clump: full at the root, tapering down to a soft tip
        body = 1.10 - 0.55 * ts
    else:
        body = 0.70 + 0.55 * np.sin(np.clip(ts, 0, 1) * math.pi * 0.85)
    endc = np.sqrt(np.clip(1 - np.clip((ts - 0.75) / 0.25, 0, 1) ** 2, 0, 1))
    if point:                                   # rounded-POINTED tail tip (no squared cut end)
        endc = np.cos(np.clip((ts - 0.50) / 0.50, 0, 1) * math.pi / 2) ** 0.75
    if pinch:                                   # gathered at the tie: narrow root swelling into the plump tail
        t = np.clip(ts / 0.30, 0, 1)
        body = body * (pinch + (1 - pinch) * t * t * (3 - 2 * t))
    widths = w * body * endc
    widths[-1] = 0.0
    V, F = [], []
    for i in range(rings):
        p = path3[i]
        tg = path3[min(i + 1, rings - 1)] - path3[max(i - 1, 0)]
        tg /= np.linalg.norm(tg)
        n = nrm[i] - tg * (nrm[i] @ tg)
        n /= np.linalg.norm(n)
        b = np.cross(n, tg)
        if i == rings - 1:
            V.append(p + tg * w * 0.18)
            continue
        for s in range(segs):
            a = 2 * math.pi * s / segs
            ca, sa = math.cos(a), math.sin(a)
            # flattened section, fuller on top; broad soft grooves on the top side only
            gr = gdepth * min(1.0, ts[i] / 0.3)        # no grooves at the narrow root (they pinch into slits)
            g = 1.0 - gr * max(0.0, math.cos(grooves * a)) * max(0.0, sa) ** 2 if grooves else 1.0
            hh = widths[i] * th * (1.0 if sa > 0 else 0.55)
            V.append(p + b * widths[i] * ca + n * hh * sa * g)
    nr = rings - 1
    for i in range(nr - 1):
        for s in range(segs):
            a, b2 = i * segs + s, i * segs + (s + 1) % segs
            F.append([a, b2, b2 + segs, a + segs])
    tipv = len(V) - 1
    for s in range(segs):
        F.append([(nr - 1) * segs + s, (nr - 1) * segs + (s + 1) % segs, tipv])
    F.append(list(range(segs))[::-1])                       # root cap (buried)
    o = C.mesh_obj(name, np.array(V), F, mat)
    C.fix_normals(o)
    o.data.polygons.foreach_set("use_smooth", [True] * len(o.data.polygons))
    return o


def build_clumped(f_head, center, mat, st):
    dense = 14 if st.get("fuse") else None
    LINES.clear()
    EDGES.clear()
    FUSED[0] = bool(st.get("fuse"))
    """Scalp dome (hairline-curve shell, coarse quads) + the style's clumps."""
    objs = [H.build_shell(f_head, center, mat, st["hairline_fn"], thick=st.get("shell_thick", 0.007),
                          res=st.get("shell_res", 26))]
    objs[0].data.polygons.foreach_set("use_smooth", [True] * len(objs[0].data.polygons))
    for i, c in enumerate(st["clumps"]):
        objs.append(clump(f"clump_{i:02d}", f_head, center, c.get("pts"), c["w"], th=c.get("th", 0.55), world=c.get("world"), edge=c.get("edge", False), taper=c.get("taper", False), pinch=c.get("pinch", 0.0), point=c.get("point", False),
                          grooves=c.get("grooves", 2), gdepth=c.get("gdepth", 0.22), flick=c.get("flick", 0.0),
                          segs=c.get("segs", dense or 8), rings=c.get("rings", dense or 10), mat=mat))
        if c.get("mirror"):
            p2 = [(-a, e, l) for a, e, l in c["pts"]]
            objs.append(clump(f"clump_{i:02d}m", f_head, center, p2, c["w"], th=c.get("th", 0.55),
                              grooves=c.get("grooves", 2), gdepth=c.get("gdepth", 0.22), flick=c.get("flick", 0.0),
                              segs=c.get("segs", dense or 8), rings=c.get("rings", dense or 10), mat=mat))
    if st.get("whorl"):                         # cover the point where the clump roots converge (crown pinhole)
        az, el = st["whorl"]
        d = H.dir_of(az, el)
        r = C.surface_along(f_head, center, d[None])[0]
        p = center + d * (r + 0.004)
        n = C.normals(f_head, p[None])[0]
        side = np.cross(n, [0, 1.0, 0])
        side /= max(np.linalg.norm(side), 1e-6)
        up = np.cross(side, n)
        R = np.stack([side, up, n])
        rad = (0.030, 0.030, 0.008)
        objs.append(C.blob("whorl_cap", C.local(C.sd_ellipsoid((0, 0, 0), rad), p, side, up, n), p, rad, mat,
                           res=3, relax=1, R=R))
    if st.get("fuse"):
        for o in objs[1:]:
            pass
        return [fuse_clumps(objs, f_head, mat, st.get("budget", 4800))]
    return objs


def fuse_clumps(objs, f_head, mat, budget, voxel=0.0016):
    """Smooth clay merges: voxel-union the dome + dense clumps, smooth, drop what is buried in the scalp, QuadriFlow to
    the budget (even quads; HI = CC L1 of this), clean, outward normals."""
    import bpy
    import bmesh
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs, object=objs[0]):
        bpy.ops.object.join()
    h = objs[0]
    h.name = h.data.name = "hair"
    H._apply(h, "REMESH", mode="VOXEL", voxel_size=voxel, use_smooth_shade=True)
    H._apply(h, "SMOOTH", factor=0.5, iterations=3)
    crown_smooth(h, f_head)                     # clump roots converge at the crown: remove the creases there
    if EDGES:                                   # shingle edges: one clean step along each clump's lower/outer tip
        shingle_edges(h, EDGES)
        H._apply(h, "SMOOTH", factor=0.5, iterations=2)
    P = C.get_verts3(h)
    bur = f_head(P) < -0.0025
    bm = bmesh.new()
    bm.from_mesh(h.data)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if all(bur[v.index] for v in f.verts)], context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(h.data)
    bm.free()
    if not H.quad_remesh(h, int(budget * 0.94)):       # QuadriFlow overshoots its target a little
        n = sum(len(p.vertices) - 2 for p in h.data.polygons)
        H._apply(h, "DECIMATE", ratio=budget / n)
    H.fill_small_holes(h)
    H.clean_mesh(h)
    n = sum(len(p.vertices) - 2 for p in h.data.polygons)
    if n > budget:                                      # hard cap (hole fill adds a few)
        H._apply(h, "DECIMATE", ratio=budget / n * 0.99)
    h.data.polygons.foreach_set("use_smooth", [True] * len(h.data.polygons))
    h.data.materials.clear()
    h.data.materials.append(mat)
    return h


def shingle_edges(h, edges, depth=0.0040, width=0.0035):
    """Press a soft step just below each edge arc (the upper clump's tip overlapping the one below): verts within
    `width` below the arc (along the clump direction) are pushed in by up to `depth`, nothing else moves."""
    import normalmaps as NMP
    P = C.get_verts3(h)
    me = h.data
    N = np.zeros(len(me.vertices) * 3)
    me.vertices.foreach_get("normal", N)
    N = C.np_from_bl(N.reshape(-1, 3))
    D = np.zeros(len(P))
    for arc, n in edges:
        d, _ = NMP.polyline(P, arc, closed=False)
        side = ((P - arc.mean(0)) @ n) < 0.02
        D = np.maximum(D, NMP.band(d, width, 0.9) * side)
    C.set_verts3(h, P - N * (depth * D)[:, None])


def crown_smooth(h, f_head, y0=0.855, iters=30):
    """Local Laplacian smoothing of the top of the head (above y0, fading in over 3 cm): no creases where many clump
    roots meet; keeps everything off the scalp."""
    E = C.edges_np(h)
    P = C.get_verts3(h)
    w = np.clip((P[:, 1] - y0) / 0.03, 0, 1)
    for _ in range(iters):
        avg, _ = C.neighbors_avg(P, E)
        P += (0.5 * w)[:, None] * (avg - P)
    d = f_head(P)
    low = d < 0.002
    P[low] += C.normals(f_head, P[low]) * (0.002 - d[low])[:, None]
    C.set_verts3(h, P)
