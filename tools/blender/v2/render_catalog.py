"""Per-category render harness: every preset of a category on the default character, 4 views + a contact sheet
next to the matching crop of the reference sheet.

  blender -b --factory-startup -P tools/blender/v2/render_catalog.py -- <category> [--only id1,id2]
        [--out /tmp/cb-cat] [--samples 32] [--hat]

Writes <out>/<category>/<id>-{front,3q,side,back}.png and <out>/<category>/contact.png (one row per preset:
the 4 views + the reference crop). `--hat` also puts the default cap on (hair under-hat variants).
Renders use the look-dev subdivision levels (export LOD is checked in the builder / check_category.py).
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import numpy as np  # noqa: E402

import body as B  # noqa: E402
import catalog_scene as CS  # noqa: E402
import contract as K  # noqa: E402
import pipeline as PL  # noqa: E402
import render as RD  # noqa: E402
import rig as RG  # noqa: E402

REF = os.path.join(K.ROOT, "docs", "reference")
# reference crop per category: (sheet, (x0, y0, x1, y1) as fractions of the sheet, from the top-left)
REF_CROPS = {
    "tops": ("clothing-sheet.jpg", (0.03, 0.19, 0.97, 0.43)),
    "outer": ("clothing-sheet.jpg", (0.03, 0.19, 0.97, 0.43)),
    "bottoms": ("clothing-sheet.jpg", (0.03, 0.48, 0.97, 0.73)),
    "shoes": ("clothing-sheet.jpg", (0.03, 0.78, 0.97, 0.98)),
    "hair": ("hair-sheet.png", (0.0, 0.0, 1.0, 1.0)),
    "hats": ("accessories-sheet.jpg", (0.51, 0.17, 0.955, 0.55)),
    "glasses": ("accessories-sheet.jpg", (0.51, 0.58, 0.955, 0.73)),
    "back": ("accessories-sheet.jpg", (0.04, 0.77, 0.49, 0.95)),
    "handheld": ("accessories-sheet.jpg", (0.51, 0.77, 0.955, 0.95)),
    "body": ("body-sheet.jpg", (0.0, 0.0, 1.0, 1.0)),
}
VIEWS = (("front", 0), ("3q", 35), ("side", 90), ("back", 180))
# framing per category: target height, camera distance, resolution
FRAMES = {"head": (0.74, 1.85, (640, 640)), "full": (0.48, 3.4, (640, 900)), "feet": (0.12, 1.3, (760, 560))}


def frame_of(cat):
    return FRAMES["head"] if cat in CS.HEAD_CATEGORIES else FRAMES["feet"] if cat == "shoes" else FRAMES["full"]


def load_px(path):
    im = bpy.data.images.load(path)
    w, h = im.size
    a = np.array(im.pixels[:], np.float32).reshape(h, w, im.channels)
    if im.channels == 3:
        a = np.concatenate([a, np.ones((h, w, 1), np.float32)], 2)
    bpy.data.images.remove(im)
    return a   # rows bottom-up (Blender)


def resize(a, H):
    h, w = a.shape[:2]
    nw = max(1, round(w * H / h))
    yi = (np.arange(H) * h / H).astype(int)
    xi = (np.arange(nw) * w / nw).astype(int)
    return a[yi][:, xi]


def ref_crop(cat):
    sheet, (x0, y0, x1, y1) = REF_CROPS[cat]
    a = load_px(os.path.join(REF, sheet))
    h, w = a.shape[:2]
    return a[int((1 - y1) * h):int((1 - y0) * h), int(x0 * w):int(x1 * w)]


def save_px(a, path):
    img = bpy.data.images.new("sheet", a.shape[1], a.shape[0], alpha=True)
    img.pixels = a.ravel()
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def main():
    args = PL.argv()
    if not args or args[0].startswith("--"):
        raise SystemExit("usage: render_catalog.py -- <category> [--only ids] [--out dir] [--samples n] [--hat]")
    cat = args[0]
    out = os.path.join(PL.arg("--out", "/tmp/cb-cat"), cat)
    os.makedirs(out, exist_ok=True)
    only = PL.arg("--only")
    sc = CS.Scene(cat, with_hat="--hat" in args)
    b = sc.base
    C_ = __import__("common")
    for o in [b.body]:
        C_.add_subsurf(o, 0, 1)
    for o in B.face_features(b.parts, b.mats):   # render-only face (the app paints it from the atlas)
        PL.rigid(o, b, "Head")
        C_.add_subsurf(o, 0, 2)
        RG.order_modifiers(o)
    RD.setup(int(PL.arg("--samples", "32")))
    ty, dist, res = frame_of(cat)
    targets = sc.parts or [None]          # body category: the bare default character
    rows = []
    for p in targets:
        if p is not None and only and p.id not in only.split(","):
            continue
        pid = p.id if p is not None else "v2-chibi"
        worn = sc.wearing(p) if p is not None else sc.outfit
        sc.show(worn)
        paths = []
        for vname, az in VIEWS:
            b.arm.rotation_euler = (0, 0, math.radians(-az))
            bpy.context.view_layer.update()
            path = os.path.join(out, f"{pid}-{vname}.png")
            RD.shot(path, 0, ty, dist, el_deg=5, res=res)
            paths.append(path)
        b.arm.rotation_euler = (0, 0, 0)
        H = res[1] // 2
        tiles = [resize(load_px(pth), H) for pth in paths] + [resize(ref_crop(cat), H)]
        rows.append(np.concatenate(tiles, axis=1))
        PL.log(f"rendered {cat}/{pid}")
    if rows:
        W = max(r.shape[1] for r in rows)
        rows = [np.concatenate([r, np.ones((r.shape[0], W - r.shape[1], 4), np.float32)], 1) for r in rows]
        save_px(np.concatenate(rows[::-1], axis=0), os.path.join(out, "contact.png"))
        PL.log("contact sheet", os.path.join(out, "contact.png"))
    else:
        PL.log(f"{cat}: no presets yet")


if __name__ == "__main__":
    main()
