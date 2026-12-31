"""Render exported parts of a category scene with each morph target applied (body: /tmp/cb-cat/blend/body.blend
saved by cat_body.py; any category blend works, it renders whatever cb_part objects it contains).

  blender -b /tmp/cb-cat/blend/body.blend -P tools/blender/v2/preview_parts.py -- --out /tmp/cb-s2 [--samples 24]
Writes <out>/morph-body.png (neutral + body types, front + side) and <out>/morph-head.png (round + head shapes).
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402

import render as RD  # noqa: E402

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = argv[argv.index("--out") + 1] if "--out" in argv else "/tmp/cb-s2"
SAMPLES = int(argv[argv.index("--samples") + 1]) if "--samples" in argv else 24

parts = [o for o in bpy.data.objects if o.type == "MESH" and "cb_part" in o]
for o in bpy.data.objects:
    if o.type == "MESH":
        o.hide_render = o not in parts
arm = bpy.data.objects["Armature"]
RD.setup(SAMPLES)
for o in bpy.data.objects:   # setup() may add backdrop meshes: keep those visible
    if o.type == "MESH" and o not in parts and not o.name.startswith("src_") and o.name != "body_full":
        o.hide_render = False
for o in parts:
    if o["cb_part"] in ("hat", "glasses") or o.get("cb_variant") == "hat":
        o.hide_render = True


def set_key(name):
    for o in parts:
        ks = o.data.shape_keys
        if not ks:
            continue
        for kb in ks.key_blocks[1:]:
            kb.value = 1.0 if kb.name == name else 0.0


def shot(path, az, ty, dist, res):
    arm.rotation_euler = (0, 0, math.radians(-az))
    bpy.context.view_layer.update()
    RD.shot(path, 0, ty, dist, el_deg=5, res=res)
    arm.rotation_euler = (0, 0, 0)


for group, keys, ty, dist, res in (("body", ["", "body_slender", "body_muscular", "body_chubby", "body_toddler"],
                                    0.48, 3.4, (420, 620)),
                                   ("head", ["", "head_oval", "head_chubby", "head_square", "head_heart",
                                             "head_toddler"], 0.77, 1.3, (420, 420))):
    paths = []
    for k in keys:
        set_key(k)
        for az in (0, 90):
            p = os.path.join(OUT, f"_m_{group}_{k or 'base'}_{az}.png")
            shot(p, az, ty, dist, res)
            paths.append(p)
    RD.montage(os.path.join(OUT, f"morph-{group}.png"), res[1], paths)
    set_key("")
print("done")
