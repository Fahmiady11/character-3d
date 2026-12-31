"""Head look-dev vs the reference heads: bald + with the default hair, front / side / back, next to the
body-sheet 'Round/Chibi' head and the hair-sheet side-part row.

  blender -b --factory-startup -P tools/blender/v2/render_head.py -- [--out /tmp/cb-std] [--samples 48]
      [--no-hair]
Writes <out>/head/<variant>-<view>.png and <out>/head-compare.png
(row 1: reference front | side | back, row 2: ours bald, row 3: ours with hair).
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import numpy as np  # noqa: E402

import body as B  # noqa: E402
import common as C  # noqa: E402
import contract as K  # noqa: E402
import pipeline as PL  # noqa: E402
import render as RD  # noqa: E402
import render_catalog as RC  # noqa: E402
import rig as RG  # noqa: E402

REF = os.path.join(K.ROOT, "docs", "reference")
# (sheet, crop fractions x0, y0, x1, y1)
REF_TILES = [
    ("body-sheet.jpg", (0.055, 0.215, 0.128, 0.318)),     # round/chibi front
    ("body-sheet.jpg", (0.132, 0.215, 0.198, 0.318)),     # round/chibi side
    ("body-sheet.jpg", (0.852, 0.728, 0.948, 0.822)),     # proportions back (head)
]
REF_HAIR = [
    ("hair-sheet.png", (0.262, 0.226, 0.362, 0.302)),     # side part front
    ("hair-sheet.png", (0.445, 0.226, 0.545, 0.302)),     # side
    ("hair-sheet.png", (0.630, 0.226, 0.730, 0.302)),     # back
]
VIEWS = (("front", 0), ("side", 90), ("back", 180))


def crop(sheet, box):
    a = RC.load_px(os.path.join(REF, sheet))
    h, w = a.shape[:2]
    x0, y0, x1, y1 = box
    return a[int((1 - y1) * h):int((1 - y0) * h), int(x0 * w):int(x1 * w)]


def main():
    out = PL.arg("--out", "/tmp/cb-std")
    d = os.path.join(out, "head")
    os.makedirs(d, exist_ok=True)
    base = PL.Base()
    C.add_subsurf(base.body, 0, 1)
    for o in B.face_features(base.parts, base.mats):
        PL.rigid(o, base, "Head")
        C.add_subsurf(o, 0, 2)
        RG.order_modifiers(o)
    hair = []
    if "--no-hair" not in PL.argv():
        import cat_hair
        part = cat_hair.PRESETS[0](base)
        hair = [o for o in part.objs if o.get("cb_variant") == "nohat"]
        for o in part.objs:
            o.hide_render = True
    RD.setup(int(PL.arg("--samples", "48")))
    res = (520, 520)
    rows = []
    for variant, objs in (("bald", []), ("hair", hair)):
        if variant == "hair" and not hair:
            continue
        for o in hair:
            o.hide_render = variant != "hair"
        tiles = []
        for vname, az in VIEWS:
            base.arm.rotation_euler = (0, 0, math.radians(-az))
            bpy.context.view_layer.update()
            p = os.path.join(d, f"{variant}-{vname}.png")
            RD.shot(p, 0, 0.775, 1.25, el_deg=4, res=res)
            tiles.append(RC.load_px(p))
        base.arm.rotation_euler = (0, 0, 0)
        rows.append(tiles)
    H = 360
    ref_rows = [[RC.resize(crop(*t), H) for t in REF_TILES], [RC.resize(crop(*t), H) for t in REF_HAIR]]
    lines = [np.concatenate(r, 1) for r in ref_rows] + [np.concatenate([RC.resize(t, H) for t in r], 1) for r in rows]
    W = max(x.shape[1] for x in lines)
    lines = [np.concatenate([x, np.ones((H, W - x.shape[1], 4), np.float32)], 1) for x in lines]
    RC.save_px(np.concatenate(lines[::-1], 0), os.path.join(out, "head-compare.png"))
    PL.log("wrote", os.path.join(out, "head-compare.png"))


if __name__ == "__main__":
    main()
