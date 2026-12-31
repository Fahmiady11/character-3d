"""v2 shared helpers: rig data, three<->Blender axes, materials, numpy SDF toolkit, mesh builders.

All modelling coordinates are THREE.JS CHARACTER SPACE (+Y up, faces +Z, character's left = +X, metres)
at the default rig dims (tools/blender/rig.json). `to_bl` converts to Blender (Z up, faces -Y); the glTF
exporter (export_yup) converts back, so GLB coordinates == three space.
"""
import json
import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HERE, "..", "rig.json")) as f:
    RIG = json.load(f)
D = RIG["dims"]


def bone_pos(bone_id):
    return np.array(RIG["bones"][bone_id]["position"], dtype=float)


def to_bl(v):
    return Vector((float(v[0]), float(-v[2]), float(v[1])))


def np_to_bl(P):
    P = np.asarray(P, dtype=float)
    return np.stack([P[:, 0], -P[:, 2], P[:, 1]], axis=1)


def np_from_bl(P):
    P = np.asarray(P, dtype=float)
    return np.stack([P[:, 0], P[:, 2], -P[:, 1]], axis=1)


# ------------------------------------------------------------- materials ----

COLORS = {
    "skin": "#f3d2bc",
    "main": "#86a9c9",     # shirt
    "accent": "#c7a77a",   # pants
    "detail": "#f6f2ea",   # collar / buttons / soles
    "hair": "#8a4f31",
    "shoe": "#8b5a3c",
    "eye": "#2a1a12",
    "white": "#ffffff",
    "mouth": "#9c3b2c",
}


def hex_rgb(h):
    h = h.lstrip("#")
    srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]


def material(name, color, roughness=0.62, sheen=0.0, sss=0.0, blush=False, coat=0.0):
    """Region material. glTF-friendly Principled; `blush` mixes a render-only vertex-colour blush."""
    m = bpy.data.materials.get(name)
    if m is not None:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    rgb = hex_rgb(color)
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    for key, val in (("Sheen Weight", sheen), ("Subsurface Weight", sss), ("Coat Weight", coat)):
        if key in bsdf.inputs:
            bsdf.inputs[key].default_value = val
    if sss and "Subsurface Radius" in bsdf.inputs:
        bsdf.inputs["Subsurface Radius"].default_value = (0.9, 0.45, 0.3)
        if "Subsurface Scale" in bsdf.inputs:
            bsdf.inputs["Subsurface Scale"].default_value = 0.006
    if blush:
        attr = nt.nodes.new("ShaderNodeAttribute")
        attr.attribute_name = "blush"
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.inputs[6].default_value = (*rgb, 1.0)
        mix.inputs[7].default_value = (*hex_rgb("#f08f84"), 1.0)
        nt.links.new(attr.outputs["Fac"], mix.inputs[0])
        nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    m.diffuse_color = (*rgb, 1.0)
    return m


# ------------------------------------------------------------------ SDF ----
# Every sdf takes P (N,3) numpy and returns (N,) distances (approximate where noted).

def sd_ellipsoid(c, r):
    c = np.asarray(c, float)
    r = np.asarray(r, float)

    def f(P):
        q = (P - c) / r
        k0 = np.linalg.norm(q, axis=1)
        k1 = np.linalg.norm(q / r, axis=1)
        return k0 * (k0 - 1.0) / np.maximum(k1, 1e-9)
    return f


def sd_cone(a, b, ra, rb):
    """Round cone approx: capsule with linearly interpolated radius."""
    a = np.asarray(a, float)
    b = np.asarray(b, float)
    ba = b - a
    L2 = ba @ ba

    def f(P):
        pa = P - a
        h = np.clip(pa @ ba / L2, 0, 1)
        return np.linalg.norm(pa - h[:, None] * ba, axis=1) - (ra + (rb - ra) * h)
    return f


def sd_box(c, half, rad):
    c = np.asarray(c, float)
    half = np.asarray(half, float)

    def f(P):
        q = np.abs(P - c) - half + rad
        return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(axis=1), 0) - rad
    return f


def local(f, origin, X, Y, Z):
    """Evaluate f in a local frame (f defined around the origin; axes X,Y,Z in world)."""
    R = np.stack([X, Y, Z], axis=0)
    o = np.asarray(origin, float)

    def g(P):
        return f((P - o) @ R.T)
    return g


def smin_v(a, b, k):
    if k <= 0:
        return np.minimum(a, b)
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def smax_v(a, b, k):
    return -smin_v(-a, -b, k)


def union(*parts):
    """parts: [(sdf, k)] — sequential smooth union (first k ignored)."""
    def f(P):
        d = parts[0][0](P)
        for g, k in parts[1:]:
            d = smin_v(d, g(P), k)
        return d
    return f


def grad(f, P, eps=1e-4):
    g = np.zeros_like(P)
    for i in range(3):
        e = np.zeros(3)
        e[i] = eps
        g[:, i] = (f(P + e) - f(P - e)) / (2 * eps)
    return g


def normals(f, P):
    g = grad(f, P)
    return g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)


def project(f, P, iters=40, max_step=0.02):
    P = np.array(P, float)
    for _ in range(iters):
        d = f(P)
        g = grad(f, P)
        gg = np.maximum((g * g).sum(1), 1e-9)
        step = (d / gg)[:, None] * g
        n = np.linalg.norm(step, axis=1, keepdims=True)
        step = step * np.minimum(1.0, max_step / np.maximum(n, 1e-12))
        P -= step
    return P


def surface_along(f, origin, dirs, rmax=0.5):
    """Bisection along rays origin + t*dir for the first exit of f (origin inside)."""
    dirs = np.asarray(dirs, float)
    lo = np.zeros(len(dirs))
    hi = np.full(len(dirs), rmax)
    o = np.asarray(origin, float)
    for _ in range(40):
        mid = 0.5 * (lo + hi)
        inside = f(o + dirs * mid[:, None]) < 0
        lo = np.where(inside, mid, lo)
        hi = np.where(inside, hi, mid)
    return 0.5 * (lo + hi)


# --------------------------------------------------------------- meshes ----

def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def mesh_obj(name, verts3, faces, mat=None, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in np_to_bl(verts3)], [], [list(map(int, f)) for f in faces])
    me.validate()
    me.update()
    if smooth:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    obj = link(bpy.data.objects.new(name, me))
    if mat is not None:
        me.materials.append(mat)
    return obj


def get_verts3(obj):
    me = obj.data
    co = np.zeros(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    return np_from_bl(co.reshape(-1, 3))


def set_verts3(obj, P):
    obj.data.vertices.foreach_set("co", np_to_bl(P).ravel())
    obj.data.update()


def faces_of(obj):
    return [list(p.vertices) for p in obj.data.polygons]


def edges_np(obj):
    e = np.zeros(len(obj.data.edges) * 2, dtype=np.int64)
    obj.data.edges.foreach_get("vertices", e)
    return e.reshape(-1, 2)


def neighbors_avg(P, E):
    n = len(P)
    acc = np.zeros_like(P)
    cnt = np.zeros(n)
    np.add.at(acc, E[:, 0], P[E[:, 1]])
    np.add.at(acc, E[:, 1], P[E[:, 0]])
    np.add.at(cnt, E[:, 0], 1)
    np.add.at(cnt, E[:, 1], 1)
    return acc / np.maximum(cnt, 1)[:, None], cnt


def relax_project(f, P, E, iters=6, lam=0.5, fixed=None):
    for _ in range(iters):
        avg, _ = neighbors_avg(P, E)
        newP = P + lam * (avg - P)
        if fixed is not None:
            newP[fixed] = P[fixed]
        P = project(f, newP, iters=12)
    return P


def add_subsurf(obj, view, render, name="subsurf"):
    m = obj.modifiers.new(name, "SUBSURF")
    m.levels = view
    m.render_levels = render
    m.uv_smooth = "PRESERVE_BOUNDARIES"
    return m


def evaluated_copy(obj, name):
    """Bake the object's modifier stack into a new mesh object."""
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev)
    new = link(bpy.data.objects.new(name, me))
    new.matrix_world = obj.matrix_world.copy()
    return new


def cube_sphere(res):
    """Quad cube-sphere (unit), res cuts per edge. Returns verts (N,3), faces."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=res, use_grid_fill=True)
    V = np.array([v.co[:] for v in bm.verts])
    F = [[v.index for v in f.verts] for f in bm.faces]
    bm.free()
    V = V / np.linalg.norm(V, axis=1, keepdims=True)
    return V, F


def blob(name, f, center, radii, mat, res=4, relax=4, R=None):
    """Quad blob shrink-projected onto sdf f (cube-sphere cage scaled to `radii` around `center`)."""
    V, F = cube_sphere(res)
    V = V * np.asarray(radii, float) * 1.15
    if R is not None:
        V = V @ np.asarray(R, float)
    V = V + np.asarray(center, float)
    V = project(f, V)
    obj = mesh_obj(name, V, F, mat)
    if relax:
        P = relax_project(f, get_verts3(obj), edges_np(obj), iters=relax)
        set_verts3(obj, P)
    fix_normals(obj)   # local frames may be left-handed (mirrored side) -> keep normals outward
    return obj


def tube(name, pts, radii, mat, segs=8, cap=True, flat=None, ups=None):
    """Closed tube along pts (three space). radii per point (float or (w,h)); flat cross-section uses `ups`."""
    pts = [np.asarray(p, float) for p in pts]
    V, F = [], []
    n = len(pts)
    for i, p in enumerate(pts):
        t = pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]
        t /= np.linalg.norm(t)
        up = np.asarray(ups[i], float) if ups is not None else np.array([0.0, 1.0, 0.0])
        if abs(up @ t) > 0.95:
            up = np.array([0.0, 0.0, 1.0])
        b = np.cross(t, up)
        b /= np.linalg.norm(b)
        u = np.cross(b, t)
        r = radii[i]
        rw, rh = (r, r) if np.isscalar(r) else r
        for s in range(segs):
            a = 2 * math.pi * s / segs
            V.append(p + b * rw * math.cos(a) + u * rh * math.sin(a))
    for i in range(n - 1):
        for s in range(segs):
            a, b2 = i * segs + s, i * segs + (s + 1) % segs
            F.append([a, b2, b2 + segs, a + segs])
    if cap:
        c0 = len(V)
        V.append(pts[0] - (pts[1] - pts[0]) * 0.15)
        c1 = len(V)
        V.append(pts[-1] + (pts[-1] - pts[-2]) * 0.15)
        for s in range(segs):
            F.append([c0, (s + 1) % segs, s])
            F.append([c1, (n - 1) * segs + s, (n - 1) * segs + (s + 1) % segs])
    obj = mesh_obj(name, np.array(V), F, mat)
    fix_normals(obj)
    return obj


def fix_normals(obj, outward_from=None):
    """Consistent winding; for open shells pass `outward_from` (three-space point inside) to pick the side."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if outward_from is not None:
        o = to_bl(outward_from)
        score = sum((f.calc_center_median() - o).dot(f.normal) * f.calc_area() for f in bm.faces)
        if score < 0:
            bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def torus(name, center, axis, R, r_ax, r_rad, mat, segs=16, tsegs=6):
    """Rolled-cuff ring: major radius R around `axis`, elliptic tube (r_ax along axis, r_rad radial)."""
    axis = np.asarray(axis, float)
    axis /= np.linalg.norm(axis)
    ref = np.array([0.0, 1.0, 0.0]) if abs(axis[1]) < 0.9 else np.array([1.0, 0.0, 0.0])
    e1 = np.cross(axis, ref)
    e1 /= np.linalg.norm(e1)
    e2 = np.cross(axis, e1)
    V, F = [], []
    for i in range(segs):
        th = 2 * math.pi * i / segs
        rdir = e1 * math.cos(th) + e2 * math.sin(th)
        for j in range(tsegs):
            ph = 2 * math.pi * j / tsegs
            V.append(np.asarray(center) + rdir * (R + r_rad * math.cos(ph)) + axis * r_ax * math.sin(ph))
    for i in range(segs):
        for j in range(tsegs):
            a = i * tsegs + j
            b = i * tsegs + (j + 1) % tsegs
            c = ((i + 1) % segs) * tsegs + (j + 1) % tsegs
            d = ((i + 1) % segs) * tsegs + j
            F.append([a, b, c, d])
    obj = mesh_obj(name, np.array(V), F, mat)
    fix_normals(obj)
    return obj


def tri_count(obj):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = ev.to_mesh()
    n = sum(len(p.vertices) - 2 for p in me.polygons)
    ev.to_mesh_clear()
    return n
