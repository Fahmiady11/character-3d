"""Close-up Cycles renders of EXPORTED parts at export LOD (no subdivision), from a category scene
/tmp/cb-cat/blend/<category>.blend saved by cat_<category>.py (contains the baked parts + body_x).

  blender -b /tmp/cb-cat/blend/hair.blend -P tools/blender/v2/inspect_parts.py -- --out /tmp/cb-s3 [--hat] [--glasses]
      [--pose idle] [--views front,side,back,head,hip] [--key head_square] [--tag x]
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402

import render as RD  # noqa: E402
import rig as RG  # noqa: E402

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(n, d=None):
    return argv[argv.index(n) + 1] if n in argv else d


OUT = arg("--out", "/tmp/cb-s3")
TAG = arg("--tag", "x")
os.makedirs(OUT, exist_ok=True)
parts = [o for o in bpy.data.objects if o.type == "MESH" and "cb_part" in o]
RD.setup(int(arg("--samples", "24")))
for o in bpy.data.objects:
    if o.type == "MESH" and o not in parts and (o.name.startswith("src_") or o.name == "body_full"):
        o.hide_render = True
for o in parts:
    o.hide_render = (o["cb_part"] == "hat" and "--hat" not in argv) or (o["cb_part"] == "glasses" and "--glasses" not in argv)
    if "cb_variant" in o:   # exactly one hair variant: 'hat' with a hat on, 'nohat' otherwise
        o.hide_render = o["cb_variant"] != ("hat" if "--hat" in argv else "nohat")
    ks = o.data.shape_keys
    if ks:
        for kb in ks.key_blocks[1:]:
            kb.value = 1.0 if (kb.name == "hat" and "--hat" in argv) or kb.name == arg("--key") else 0.0
arm = bpy.data.objects["Armature"]
pose = arg("--pose")
RG.apply_pose(arm, RG.load_poses()[pose][0]["bones"] if pose else None)
VIEWS = {
    "front": (0, 0.48, 3.4, 5, (700, 1000)), "side": (90, 0.78, 1.2, 4, (700, 700)),
    "back": (180, 0.78, 1.2, 4, (700, 700)), "head": (0, 0.79, 0.75, 3, (800, 700)),
    "headR": (-90, 0.79, 0.9, 3, (800, 700)), "headL": (90, 0.79, 0.9, 3, (800, 700)),
    "top": (0, 0.8, 1.2, 80, (700, 700)), "hip": (20, 0.36, 1.0, 3, (800, 800)),
    "three": (35, 0.79, 1.0, 5, (800, 700)),
    "hipF": (0, 0.33, 1.1, 3, (900, 700)), "hipL": (70, 0.33, 1.1, 3, (900, 700)), "hipR": (-70, 0.33, 1.1, 3, (900, 700)),
    "headF": (0, 0.79, 1.35, 3, (800, 700)), "headS": (90, 0.79, 1.35, 3, (800, 700)), "headS2": (-90, 0.79, 1.35, 3, (800, 700)),
    "headB": (180, 0.79, 1.35, 3, (800, 700)), "head3": (30, 0.79, 1.35, 3, (800, 700)),
}
for v in arg("--views", "front").split(","):
    az, ty, dist, el, res = VIEWS[v]
    arm.rotation_euler = (0, 0, math.radians(-az))
    bpy.context.view_layer.update()
    RD.shot(os.path.join(OUT, f"{TAG}-{v}.png"), 0, ty, dist, el_deg=el, res=res)
print("done")
