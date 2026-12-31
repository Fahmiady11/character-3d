"""STABLE layer-check primitives (posed, evaluated meshes; nearest-surface signed distance; 12-view visibility).
Used by check_penetration.py (full look-dev character) and check_category.py (catalog categories)."""
import bmesh
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree


def evaluate(ob_list, solid=True):
    """World-space (blender) verts + polys of the evaluated, posed meshes (optionally without solidify)."""
    toggled = []
    if not solid:
        for o in ob_list:
            for m in o.modifiers:
                if m.type == "SOLIDIFY" and m.show_viewport:
                    m.show_viewport = False
                    toggled.append(m)
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    V, F, BF = [], [], []
    for o in ob_list:
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        b = len(V)
        mw = o.matrix_world
        V += [mw @ v.co for v in me.vertices]
        bm = bmesh.new()
        bm.from_mesh(me)
        for f in bm.faces:
            F.append([b + v.index for v in f.verts])
            BF.append(any(e.is_boundary for e in f.edges))
        bm.free()
        ev.to_mesh_clear()
    for m in toggled:
        m.show_viewport = True
    return V, F, np.array(BF, bool)


class Layer:
    def __init__(self, ob_list, solid=True):
        self.V, self.F, self.BF = evaluate(ob_list, solid)
        self.bvh = BVHTree.FromPolygons(self.V, self.F) if self.F else None

    def signed(self, pts, max_d=0.05):
        """(signed distance, on_boundary) per point; sign by the nearest face normal; nan if farther than max_d."""
        out = np.full(len(pts), np.nan)
        bnd = np.zeros(len(pts), bool)
        for i, p in enumerate(pts):
            hit = self.bvh.find_nearest(p, max_d)
            if hit[0] is None:
                continue
            loc, n, fi, d = hit
            out[i] = d if (p - loc).dot(n) > 0 else -d
            bnd[i] = self.BF[fi]
        return out, bnd


VIEW_DIRS = [np.array([np.cos(a) * np.cos(e), np.sin(e), np.sin(a) * np.cos(e)])
             for e in (0.0, 0.6) for a in np.linspace(0, 2 * np.pi, 6, endpoint=False)]
def visible_mask(pts, scene_bvh):
    """A point is visible if, from any of 12 view directions, the first hit coming in toward it is the point."""
    from mathutils import Vector
    out = np.zeros(len(pts), bool)
    for i, p in enumerate(pts):
        for d3 in VIEW_DIRS:
            d = Vector((d3[0], -d3[2], d3[1]))
            hit = scene_bvh.ray_cast(p + d * 1.0, -d, 1.2)
            if hit[0] is not None and (hit[0] - p).length < 0.0015:
                out[i] = True
                break
    return out


