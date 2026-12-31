"""Shared helpers for the clay-toy part scripts (run inside Blender, headless).

Authoring convention: every helper takes coordinates in THREE.JS CHARACTER SPACE
(+Y up, character faces +Z, character's left = +X, metres) at the default rig
dims from rig.json. `to_bl()` converts to Blender space (Z up, faces -Y); the
glTF exporter (export_yup) converts back, so GLB coordinates == three space.

Each mesh object carries a custom property `bone` (BoneId, e.g. "Spine1") or
`socket` (e.g. "head-top") -> exported as glTF node extras -> three userData.
Materials are named by colour region: skin, main, accent, detail, hair, eye, face.
"""
import json
import math
import os

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))

with open(os.path.join(HERE, "rig.json")) as f:
    RIG = json.load(f)
D = RIG["dims"]


def bone_pos(bone_id):
    """World (three) rest position of a bone."""
    return Vector(RIG["bones"][bone_id]["position"])


def socket_pos(socket_id):
    return Vector(RIG["sockets"][socket_id]["position"])


def to_bl(v):
    """three (x, y, z) -> Blender (x, -z, y)."""
    return Vector((v[0], -v[2], v[1]))


# ---------------------------------------------------------------- scene ----

def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


# Default colours per region (overridden at runtime by the builder).
REGION_COLORS = {
    "skin": "#f5cfa8",
    "main": "#7fb3d5",
    "accent": "#5b8db0",
    "detail": "#f4f1ea",
    "hair": "#6b4a3a",
    "eye": "#2b2118",
    "face": "#ffffff",
}


def hex_rgb(h):
    h = h.lstrip("#")
    srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    # sRGB -> linear (Principled base colour is linear)
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]


def material(region, color=None, roughness=0.7):
    """Get/create the region material. Name == region (the colour contract)."""
    m = bpy.data.materials.get(region)
    if m is None:
        m = bpy.data.materials.new(region)
        m.use_nodes = True
        bsdf = m.node_tree.nodes.get("Principled BSDF")
        rgb = hex_rgb(color or REGION_COLORS.get(region, "#cccccc"))
        bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = 0.0
        m.diffuse_color = (*rgb, 1.0)
    return m


# ---------------------------------------------------------------- meshes ----

def make_obj(name, verts, faces, region, bone=None, socket=None, subsurf=0, smooth=True, color=None,
             fix_normals=True):
    """Create a mesh object from three-space verts. Returns the object."""
    me = bpy.data.meshes.new(name)
    me.from_pydata([to_bl(v) for v in verts], [], faces)
    me.validate()
    if fix_normals:
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
    me.update()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    me.materials.append(material(region, color))
    if smooth:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    if subsurf:
        mod = obj.modifiers.new("subsurf", "SUBSURF")
        mod.levels = subsurf
        mod.render_levels = subsurf
    tag(obj, bone=bone, socket=socket)
    return obj


def tag(obj, bone=None, socket=None):
    if bone:
        obj["bone"] = bone
    if socket:
        obj["socket"] = socket


def _se(c, n):
    """Superellipse helper: sign(c) * |c|^(2/n)."""
    return math.copysign(abs(c) ** (2.0 / n), c)


def superellipsoid(center, radii, n_h=2.0, n_v=2.0, segs=24, rings=16, warp=None):
    """Closed superellipsoid (n=2 ellipsoid, n>2 squarer). Returns (verts, faces).
    `warp(v, t_y)` optionally deforms each vertex (t_y in -1..1 bottom->top)."""
    cx, cy, cz = center
    rx, ry, rz = radii
    verts = [Vector((cx, cy - ry, cz))]
    for i in range(1, rings):
        phi = -math.pi / 2 + math.pi * i / rings
        sy, cyr = _se(math.sin(phi), n_v), _se(math.cos(phi), n_v)
        for j in range(segs):
            th = 2 * math.pi * j / segs
            x = rx * cyr * _se(math.sin(th), n_h)
            z = rz * cyr * _se(math.cos(th), n_h)
            verts.append(Vector((cx + x, cy + ry * sy, cz + z)))
    verts.append(Vector((cx, cy + ry, cz)))
    faces = _sphere_faces(segs, rings)
    if warp:
        for k, v in enumerate(verts):
            t = (v.y - cy) / ry if ry else 0
            warp(v, t)
    return verts, faces


def _sphere_faces(segs, rings):
    faces = []
    top = 1 + segs * (rings - 1)
    for j in range(segs):
        faces.append((0, 1 + (j + 1) % segs, 1 + j))
    for i in range(rings - 2):
        a, b = 1 + i * segs, 1 + (i + 1) * segs
        for j in range(segs):
            j1 = (j + 1) % segs
            faces.append((a + j, a + j1, b + j1, b + j))
    last = 1 + (rings - 2) * segs
    for j in range(segs):
        faces.append((last + j, last + (j + 1) % segs, top))
    return faces


def _frame(axis):
    """Orthonormal (u, w) perpendicular to axis; u ~ +X-ish or +Z for x-axes."""
    axis = axis.normalized()
    ref = Vector((0, 0, 1)) if abs(axis.z) < 0.9 else Vector((1, 0, 0))
    u = ref.cross(axis).normalized()
    w = axis.cross(u).normalized()
    return u, w


def lathe(p0, p1, profile, segs=20, n=2.0, cap0=True, cap1=True, frame=None):
    """Tube along p0->p1. profile = [(t, ra, rb), ...] with t in 0..1 along the axis
    (values outside 0..1 extend past the ends); ra/rb are the cross-section radii along
    the frame axes (u, w). Caps close the ends with a pole vertex. Returns (verts, faces)."""
    p0, p1 = Vector(p0), Vector(p1)
    axis = p1 - p0
    u, w = frame if frame else _frame(axis)
    verts, faces = [], []
    for t, ra, rb in profile:
        c = p0 + axis * t
        for j in range(segs):
            th = 2 * math.pi * j / segs
            verts.append(c + u * (ra * _se(math.cos(th), n)) + w * (rb * _se(math.sin(th), n)))
    R = len(profile)
    for i in range(R - 1):
        a, b = i * segs, (i + 1) * segs
        for j in range(segs):
            j1 = (j + 1) % segs
            faces.append((a + j, b + j, b + j1, a + j1))
    if cap0:
        verts.append(p0 + axis * profile[0][0])
        pc = len(verts) - 1
        for j in range(segs):
            faces.append((pc, (j + 1) % segs, j))
    if cap1:
        verts.append(p0 + axis * profile[-1][0])
        pc = len(verts) - 1
        a = (R - 1) * segs
        for j in range(segs):
            faces.append((pc, a + j, a + (j + 1) % segs))
    return verts, faces


def rounded_profile(length, r0, r1, rings=8, end0=True, end1=True, squash0=1.0, squash1=1.0, mid_bulge=0.0):
    """Profile for a capsule-like limb from radius r0 (t=0) to r1 (t=1), with hemispherical
    ends extending beyond 0/1 by r*squash. Returns [(t, r, r)]; caller scales rb if needed."""
    prof = []
    if end0:
        for k in range(rings, 0, -1):
            a = (math.pi / 2) * k / rings
            prof.append((-math.sin(a) * r0 * squash0 / length, r0 * math.cos(a) + 1e-5))
    steps = max(2, rings)
    for k in range(steps + 1):
        t = k / steps
        r = r0 + (r1 - r0) * t + mid_bulge * math.sin(math.pi * t) * (r0 + r1) / 2
        prof.append((t, r))
    if end1:
        for k in range(1, rings + 1):
            a = (math.pi / 2) * k / rings
            prof.append((1 + math.sin(a) * r1 * squash1 / length, r1 * math.cos(a) + 1e-5))
    return prof


def capsule(name, p0, p1, r0, r1, region, bone, depth_scale=1.0, segs=20, rings=6, subsurf=0, **kw):
    length = (Vector(p1) - Vector(p0)).length
    prof = [(t, r, r * depth_scale) for t, r in rounded_profile(length, r0, r1, rings, **kw)]
    v, f = lathe(p0, p1, prof, segs=segs, cap0=False, cap1=False)
    # close the tiny end rings
    v, f = _close_ends(v, f, segs, len(prof), Vector(p0), Vector(p1), prof)
    return make_obj(name, v, f, region, bone=bone, subsurf=subsurf)


def _close_ends(v, f, segs, R, p0, p1, prof):
    axis = p1 - p0
    v.append(p0 + axis * prof[0][0])
    pc = len(v) - 1
    for j in range(segs):
        f.append((pc, (j + 1) % segs, j))
    v.append(p0 + axis * prof[-1][0])
    pc = len(v) - 1
    a = (R - 1) * segs
    for j in range(segs):
        f.append((pc, a + j, a + (j + 1) % segs))
    return v, f


def ring(center, axis, ra, rb, tube, segs=28, tube_segs=8, n=2.0, frame=None, tube_scale=(1.0, 1.0)):
    """Torus-like ring (cuffs, collars, hems, waistbands). ra/rb = major radii along the
    frame axes (u, w); `tube` = minor radius; tube_scale stretches the minor section along
    (axis, radial). Returns (verts, faces)."""
    c = Vector(center)
    axis = Vector(axis).normalized()
    u, w = frame if frame else _frame(axis)
    verts, faces = [], []
    for j in range(segs):
        th = 2 * math.pi * j / segs
        cu, sw = _se(math.cos(th), n), _se(math.sin(th), n)
        p = c + u * (ra * cu) + w * (rb * sw)
        radial = (u * (cu * rb) + w * (sw * ra))
        radial = radial.normalized() if radial.length > 1e-9 else u
        for k in range(tube_segs):
            ph = 2 * math.pi * k / tube_segs
            verts.append(p + axis * (tube * tube_scale[0] * math.sin(ph)) + radial * (tube * tube_scale[1] * math.cos(ph)))
    for j in range(segs):
        j1 = (j + 1) % segs
        for k in range(tube_segs):
            k1 = (k + 1) % tube_segs
            faces.append((j * tube_segs + k, j1 * tube_segs + k, j1 * tube_segs + k1, j * tube_segs + k1))
    return verts, faces


def sweep(points, normals, widths, thicks, segs=10, n=2.0, cap0=True, cap1=True, tip_len=0.8):
    """Sweep an elliptical section along a polyline. Section axes: binormal (width) and
    `normals[i]` (thickness). Used for tapered hair locks. Returns (verts, faces)."""
    pts = [Vector(p) for p in points]
    verts, faces = [], []
    R = len(pts)
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, R - 1)] - pts[max(i - 1, 0)]).normalized()
        nr = Vector(normals[i])
        nr = (nr - t * nr.dot(t)).normalized()
        b = t.cross(nr).normalized()
        flat = max(0.0, min(0.42, 0.6 * (1 - thicks[i] / max(widths[i], 1e-9))))
        for j in range(segs):
            th = 2 * math.pi * j / segs
            # concentrate samples at the (high-curvature) width ends of flat sections
            th = th - flat * math.sin(2 * th)
            verts.append(p + b * (widths[i] * _se(math.cos(th), n)) + nr * (thicks[i] * _se(math.sin(th), n)))
    for i in range(R - 1):
        a, c = i * segs, (i + 1) * segs
        for j in range(segs):
            j1 = (j + 1) % segs
            faces.append((a + j, c + j, c + j1, a + j1))
    if cap0:
        t0 = (pts[0] - pts[1]).normalized()
        verts.append(pts[0] + t0 * min(widths[0], thicks[0]) * 0.6)
        pc = len(verts) - 1
        for j in range(segs):
            faces.append((pc, (j + 1) % segs, j))
    if cap1:
        t1 = (pts[-1] - pts[-2]).normalized()
        verts.append(pts[-1] + t1 * min(widths[-1], thicks[-1]) * tip_len)
        pc = len(verts) - 1
        a = (R - 1) * segs
        for j in range(segs):
            faces.append((pc, a + j, a + (j + 1) % segs))
    return verts, faces


def merge_geo(*geos):
    verts, faces = [], []
    for v, f in geos:
        off = len(verts)
        verts.extend(v)
        faces.extend(tuple(i + off for i in face) for face in f)
    return verts, faces


def mirror_x(verts):
    return [Vector((-v.x, v.y, v.z)) for v in verts]


def mirror_faces(faces):
    return [tuple(reversed(face)) for face in faces]


# ------------------------------------------------------------ metaballs ----

def metaball_mesh(name, elements, region, bone=None, socket=None, resolution=0.01, threshold=0.6,
                  decimate=None, smooth_iters=0):
    """Blobby merged clumps -> mesh. elements = [dict(co=three_vec, radius, type='ELLIPSOID'|'BALL'|'CAPSULE',
    size=(sx,sy,sz) in BLENDER local axes, rot=Quaternion (blender), negative=False, stiffness)]"""
    mb = bpy.data.metaballs.new(name + "_mb")
    mb.resolution = resolution
    mb.render_resolution = resolution
    mb.threshold = threshold
    for e in elements:
        el = mb.elements.new(type=e.get("type", "ELLIPSOID"))
        el.co = to_bl(e["co"])
        el.radius = e["radius"]
        el.stiffness = e.get("stiffness", 2.0)
        el.use_negative = e.get("negative", False)
        if "size" in e:
            el.size_x, el.size_y, el.size_z = e["size"]
        if "rot" in e:
            el.rotation = e["rot"]
    mobj = bpy.data.objects.new(name + "_mbobj", mb)
    bpy.context.scene.collection.objects.link(mobj)
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(mobj.evaluated_get(dg))
    bpy.data.objects.remove(mobj)
    bpy.data.metaballs.remove(mb)
    me.name = name
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    me.materials.clear()
    me.materials.append(material(region))
    _bmesh_cleanup(me, smooth_iters)
    if decimate:
        mod = obj.modifiers.new("decimate", "DECIMATE")
        mod.ratio = decimate
        _apply_all(obj)
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    tag(obj, bone=bone, socket=socket)
    return obj


def _bmesh_cleanup(me, smooth_iters):
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    for _ in range(smooth_iters):
        bmesh.ops.smooth_vert(bm, verts=bm.verts, factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    bm.to_mesh(me)
    bm.free()


def _apply_all(obj):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev)
    old = obj.data
    obj.modifiers.clear()
    obj.data = me
    bpy.data.meshes.remove(old)


def reduce_to(obj, max_tris):
    """Decimate (collapse) an object down to ~max_tris triangles, then re-smooth."""
    n = tri_count([obj])
    if n > max_tris:
        mod = obj.modifiers.new("decimate", "DECIMATE")
        mod.ratio = max_tris / n
        _apply_all(obj)
        obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))
    return obj


def bl_quat_from_dir(direction3, roll=0.0):
    """Quaternion rotating Blender local +X onto a three-space direction (for ellipsoid elements
    whose long axis is size_x)."""
    d = to_bl(Vector(direction3)).normalized()
    q = Vector((1, 0, 0)).rotation_difference(d)
    if roll:
        q = q @ Quaternion(Vector((1, 0, 0)), roll)
    return q


# --------------------------------------------------------------- export ----

def tri_count(objs):
    dg = bpy.context.evaluated_depsgraph_get()
    n = 0
    for o in objs:
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        n += len(me.loop_triangles)
        ev.to_mesh_clear()
    return n


def export_glb(path, objs, texcoords=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_extras=True,
        export_yup=True,
        export_texcoords=texcoords,
        export_normals=True,
        export_materials="EXPORT",
        export_vertex_color="NONE",
        export_animations=False,
        export_skins=False,
        export_morph=False,
        export_cameras=False,
        export_lights=False,
    )
