"""STABLE scene assembly for the catalog harnesses (render_catalog.py, check_category.py): the shared base +
the default outfit + every preset of one category, all built in-process from the category scripts (exactly the
objects the exporter bakes), riding one armature.
"""
import importlib
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402

import contract as K  # noqa: E402
import export_parts as X  # noqa: E402
import pipeline as PL  # noqa: E402

# what the character wears while another category is inspected (first preset of each)
DEFAULT_OUTFIT = ["tops", "bottoms", "shoes", "hair"]
HEAD_CATEGORIES = ("hair", "hats", "glasses")


def category_module(cat):
    if cat not in K.CATEGORY_SLOTS:
        raise SystemExit(f"unknown category {cat!r}; known: {list(K.CATEGORY_SLOTS)}")
    return importlib.import_module(f"cat_{cat}")


class Scene:
    def __init__(self, category, with_hat=False):
        self.category = category
        self.base = PL.Base()
        b = self.base
        self.parts = [] if category == "body" else category_module(category).build(b)
        self.outfit = []
        for cat in DEFAULT_OUTFIT + (["hats"] if with_hat and category != "hats" else []):
            if cat == category:
                continue
            ps = category_module(cat).build(b)
            if ps:
                self.outfit.append(ps[0])
        for p in self.parts + self.outfit:
            for o in p.objs:
                o["cb_slot"] = p.slot

    def wearing(self, part):
        """Parts worn together with `part` (the outfit minus anything in the same slot)."""
        return [p for p in self.outfit if p.slot != part.slot] + [part]

    def show(self, worn):
        """Render visibility: body + worn parts (hair variant chosen by whether a hat is worn)."""
        hat_on = any(p.slot == "hat" for p in worn)
        shown = set()
        for p in worn:
            for o in p.objs:
                v = o.get("cb_variant")
                if v is None or v == ("hat" if hat_on else "nohat"):
                    shown.add(o.name)
        for o in bpy.data.objects:
            if o.type == "MESH" and "cb_slot" in o:
                o.hide_render = o.name not in shown
                o.hide_viewport = o.name not in shown
        return [o for o in bpy.data.objects if o.name in shown]

    def cover_union(self, worn):
        """Body vertex mask hidden by the worn covering parts (the runtime layer contract)."""
        b = self.base
        m = np.zeros(len(b.Pb), bool)
        for p in worn:
            if p.slot in K.COVERING_SLOTS:
                keep = p.cover_keep(b.Pb) if p.cover_keep else None
                m |= X.cover_mask(b.body_x, p.objs, erode=p.cover_erode, keep=keep)
        return m

    def visible_body(self, worn, name="vis_body"):
        """Copy of the skinned body with the covered faces removed (what the builder renders)."""
        b = self.base
        hide = self.cover_union(worn)
        old = bpy.data.objects.get(name)
        if old is not None:
            bpy.data.objects.remove(old)
        o = b.body.copy()
        o.data = b.body.data.copy()
        o.name = name
        bpy.context.scene.collection.objects.link(o)
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bm.verts.ensure_lookup_table()
        dead = [f for f in bm.faces if all(hide[v.index] for v in f.verts)]
        bmesh.ops.delete(bm, geom=dead, context="FACES_ONLY")
        bm.to_mesh(o.data)
        bm.free()
        o.data.update()
        o.hide_render = True
        return o
