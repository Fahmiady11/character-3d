"""v2 pilot character: build -> rig -> layers -> (renders) -> (export).

  blender -b --factory-startup -P tools/blender/v2/build.py -- --out /tmp/cb-v2 --iter 1 [--samples 64]
        [--no-render] [--export /tmp/cb-v2/character.glb] [--blend /tmp/cb-v2/character.blend] [--views a,b]

Export LOD = the levels-0 meshes below (body/garments are already Catmull-Clark x2 dense cages; small cages
such as locks/collar/cuffs export at level 1). Renders add one or two more Catmull-Clark levels.
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import numpy as np  # noqa: E402

import accessories as A  # noqa: E402
import body as B  # noqa: E402
import clothes as CL  # noqa: E402
import common as C  # noqa: E402
import hair as H  # noqa: E402
import hands as HN  # noqa: E402
import render as RD  # noqa: E402
import rig as RG  # noqa: E402

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    return argv[argv.index(name) + 1] if name in argv else default


OUT = arg("--out", "/tmp/cb-v2")
IT = arg("--iter", "0")
SAMPLES = int(arg("--samples", "64"))
VIEWS = arg("--views", "front,threequarter,head,hair,walk,acc").split(",")
os.makedirs(OUT, exist_ok=True)
T0 = time.time()


def log(*a):
    print(f"[v2 {time.time() - T0:6.1f}s]", *a, flush=True)


bpy.ops.wm.read_factory_settings(use_empty=True)
mats = {
    "skin": C.material("skin", "#f6cba9", 0.5, sheen=0.25, sss=0.12, blush=True),
    "main": C.material("main", "#93bde0", 0.78, sheen=0.45),               # t-shirt
    "detail": C.material("detail", C.COLORS["detail"], 0.7, sheen=0.3),     # (button-shirt collar/buttons)
    "pants": C.material("main.001", "#4f74a6", 0.8, sheen=0.35),           # jeans
    "pants_cuff": C.material("accent.001", "#7fa1cb", 0.8, sheen=0.35),    # turned-up denim
    "shoe": C.material("main.002", "#2f3a52", 0.6, sheen=0.3),             # canvas upper
    "sole": C.material("detail.002", "#f4f1ea", 0.55),
    "hair": C.material("hair", "#8a5236", 0.42, sheen=0.2, coat=0.12),
    "hat": C.material("main.003", "#4c9a5b", 0.7, sheen=0.35),
    "hat_accent": C.material("accent.003", "#3f8a4e", 0.7, sheen=0.35),
    "glasses": C.material("main.004", "#2a2421", 0.35),
    "eye": C.material("eye", C.COLORS["eye"], 0.2),
    "white": C.material("eye_hl", C.COLORS["white"], 0.3),
    "brow": C.material("brow", "#6e3b22", 0.6),
    "mouth": C.material("mouth", C.COLORS["mouth"], 0.5),
}

HN.write_gestures()
HN.write_rig()

# ------------------------------------------------------------------ body ----
body, f, parts, order = B.build_body()
B.refine_head(body, f)
P = C.get_verts3(body)
labels = B.labels_for(parts, order, P)
body.data.materials.append(mats["skin"])
B.paint_blush(body, parts)
log("body", len(body.data.polygons), "faces")
f_head = B.group_sdf(parts["head"])
center = B.HEAD_C

arm = RG.build_armature()
missing = RG.heat_weights(body, arm)
log("heat weights; missing groups:", missing)
RG.smooth_weights(body, iters=4, lam=0.5)
RG.order_modifiers(body)

# ears + nose: cage blobs, one CC level baked, joined into the body as Head-weighted islands
extras = B.ears_nose(parts, mats)
for o in extras:
    C.add_subsurf(o, 1, 1)
    baked = C.evaluated_copy(o, o.name + "_b")
    bpy.data.objects.remove(o)
    RG.set_weights(baked, np.tile(np.eye(len(RG.BONES))[RG.BONES.index("Head")], (len(baked.data.vertices), 1)))
    with bpy.context.temp_override(active_object=body, selected_editable_objects=[body, baked], object=body):
        bpy.ops.object.join()
labels += ["ear"] * (len(body.data.vertices) - len(labels))
log("ears/nose joined")

# ------------------------------------------------------------- garments ----
shirt = CL.build_shirt(body, f, labels, mats, style=arg("--top", "tshirt"))
pants = CL.build_pants(body, f, labels, mats)
STYLE = arg("--top", "tshirt")
garments = [shirt, pants] + CL.sleeve_cuffs(shirt, mats) + CL.pant_cuffs(pants, mats)
garments += CL.neck_rib(shirt, mats) if STYLE == "tshirt" else CL.collar(f, mats) + CL.placket(f, mats)
shoes = CL.build_shoes(mats)
for o in garments + shoes:
    RG.transfer(o, body, arm)
log("garments", [o.name for o in garments + shoes])

# full body copy for penetration checks (hidden), then delete covered faces of inner layers
body_full = body.copy()
body_full.data = body.data.copy()
body_full.name = "body_full"
C.link(body_full)
body_full.hide_render = True
body_full["check_only"] = True
outers_body = [shirt, pants] + shoes + [o for o in garments if o.name.startswith(("cuff", "pcuff"))]
Pb = C.get_verts3(body)
neckline = (Pb[:, 1] > 0.57) & (np.hypot(Pb[:, 0], Pb[:, 2]) < 0.088)   # keep skin visible in the neck opening
b0, b1 = CL.delete_covered(body, outers_body, erode=2, keep=neckline)
p0, p1 = CL.delete_covered(pants, [shirt], erode=1)
log(f"hidden faces deleted: body {b0}->{b1}, pants {p0}->{p1}")

# ------------------------------------------------------------------ hair ----
hair = H.build_hair(body_full, f_head, center, mats["hair"])
for o in hair:
    RG.rigid(o, "Head", arm)
    C.add_subsurf(o, 0 if o.name == "hair_cap" else 1, 2)
    RG.order_modifiers(o)
H.add_hat_shape_key(hair, f_head, center, A.band_y)
# under-hat hair variant (shown instead of `hair` while a hat is worn)
hat_hair = H.build_hat_hair(body_full, f_head, center, mats["hair"], A.band_y)
for o in hat_hair:
    RG.rigid(o, "Head", arm)
    C.add_subsurf(o, 0, 2)   # already a dense continuous surface
    RG.order_modifiers(o)
    o.hide_render = True

# ---------------------------------------------------------- face (render) ----
face = B.face_features(parts, mats)
for o in face:
    RG.rigid(o, "Head", arm)
    C.add_subsurf(o, 0, 2)
    RG.order_modifiers(o)

# ---------------------------------------------------------- accessories ----
eye_pts = {}
for s in (1, -1):
    eye_pts[s] = B.head_surface(f_head, (s * 0.066, 0.762 - center[1], 0.155))
ears = [body]  # ears are part of the body mesh now
hat = A.build_hat(f_head, center, mats)
glasses = A.build_glasses(f_head, center, eye_pts, hair + [body_full], mats)
for o in hat + glasses:
    RG.rigid(o, "Head", arm)
    C.add_subsurf(o, 0 if o.name.startswith(("hat_crown", "hat_brim", "glasses")) else 1, 2)
    RG.order_modifiers(o)

# ------------------------------------------------------------ subdivision ----
for o in [body, body_full]:
    C.add_subsurf(o, 0, 1)
for o in garments + shoes:
    lv = 0 if o in (shirt, pants) or o.name.startswith(("shoe", "sole", "cuff", "pcuff", "neck_rib", "lace")) else 1
    C.add_subsurf(o, lv, 2 if lv else 1)
for o in bpy.data.objects:
    if o.type == "MESH":
        RG.order_modifiers(o)

# tri counts at export LOD (viewport levels)
groups = {"body": [body], "shirt+collar+placket+cuffs": [o for o in garments if o is not pants and
                                                          not o.name.startswith("pcuff")],
          "pants+cuffs": [pants] + [o for o in garments if o.name.startswith("pcuff")], "shoes": shoes,
          "hair": hair, "hat": hat, "glasses": glasses}
tris = {k: sum(C.tri_count(o) for o in v) for k, v in groups.items()}
log("export tris", tris, "character total", sum(v for k, v in tris.items() if k not in ("hat", "glasses")))

blend = arg("--blend", os.path.join(OUT, "character.blend"))
bpy.ops.wm.save_as_mainfile(filepath=blend)
log("saved", blend)


# ---------------------------------------------------------------- export ----
def export(path, objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs + [arm]:
        o.select_set(True)
    bpy.context.view_layer.objects.active = arm
    kw = dict(filepath=path, export_format="GLB", use_selection=True, export_apply=True, export_yup=True,
              export_skins=True, export_animations=False, export_morph=True, export_extras=True)
    try:
        bpy.ops.export_scene.gltf(**kw, export_vertex_color="NONE")
    except TypeError:
        bpy.ops.export_scene.gltf(**kw)
    log("exported", path)


exp = arg("--export")
if exp:
    RG.apply_pose(arm, None)
    export(exp, [body] + garments + shoes + hair)
    export(os.path.join(os.path.dirname(exp), "hat.glb"), hat)
    export(os.path.join(os.path.dirname(exp), "glasses.glb"), glasses)

# Builder parts are produced by the catalog scripts (cat_<category>.py / run_all.py, docs/ASSET-PRODUCTION.md);
# this script is the full-character look-dev / penetration scene (character.blend + renders).
if arg("--parts"):
    raise SystemExit("build.py --parts was replaced by: python3 tools/blender/v2/run_all.py")

# ---------------------------------------------------------------- render ----
if "--no-render" not in argv:
    RD.setup(SAMPLES)
    body_full.hide_render = True
    poses = RG.load_poses()
    idle = poses["idle"][0]["bones"]

    def show(objs, on):
        for o in objs:
            o.hide_render = not on

    show(hat + glasses, False)
    RG.apply_pose(arm, idle)
    pre = os.path.join(OUT, f"iter{IT}-")
    import math

    def shot(path, az, ty, dist, el_deg=5, res=(900, 1200)):
        """Orbit by turning the character (camera stays in front of the cyclorama)."""
        arm.rotation_euler = (0, 0, math.radians(-az))
        bpy.context.view_layer.update()
        RD.shot(path, 0, ty, dist, el_deg=el_deg, res=res)
        arm.rotation_euler = (0, 0, 0)
    if "front" in VIEWS:
        shot(pre + "front.png", 0, 0.48, 3.6, res=(900, 1200))
    if "threequarter" in VIEWS:
        shot(pre + "threequarter.png", 35, 0.48, 3.6, res=(900, 1200))
    if "back" in VIEWS:
        shot(pre + "back.png", 180, 0.48, 3.6, res=(900, 1200))
    if "head" in VIEWS:
        shot(pre + "head.png", 15, 0.77, 1.35, res=(900, 900))
    if "hair" in VIEWS:
        for nm, az, el in (("front", 0, 4), ("side", 90, 4), ("back", 180, 4), ("top", 0, 82)):
            shot(pre + f"hair-{nm}.png", az, 0.78, 1.5, el_deg=el, res=(640, 640))
    if "walk" in VIEWS:
        RG.apply_pose(arm, poses["walk"][1]["bones"])
        shot(pre + "walk.png", 55, 0.48, 3.6, res=(900, 1200))
    if "hands" in VIEWS:
        import json
        show(hat + glasses, False)
        gest = json.load(open(os.path.join(C.HERE, "gestures.json")))["gestures"]
        cyl = None
        hx, hy = HN.PALM_C[0] + 0.02, HN.HAND_Y
        only = arg("--gestures")
        for g, quats in gest.items():
            if only and g not in only.split(","):
                continue
            frame = {b: {"q": q} for b, q in quats.items()}
            RG.apply_pose(arm, frame)
            if g == "grip":
                bpy.ops.mesh.primitive_cylinder_add(radius=HN.GRIP_RADIUS, depth=0.09, vertices=32,
                                                    location=C.to_bl((0.343, hy - 0.0135 - HN.GRIP_RADIUS + 0.001, 0)),
                                                    rotation=(math.pi / 2, 0, 0))
                cyl = bpy.context.active_object
                cyl.name = "grip_cylinder"
                cyl.data.materials.append(C.material("prop", "#c9a26b", 0.6))
            views = []
            for k, (az, el) in enumerate(((0, 80), (30, 18), (150, -25))):   # back of hand, front, palm side
                pth = os.path.join(OUT, f"_hand{k}.png")
                RD.shot(pth, az, hy - 0.004, 0.40, el_deg=el, res=(600, 600), target_x=hx, target_z=0.008)
                views.append(pth)
            RD.montage(os.path.join(OUT, f"hands-{g}.png"), 600, views)
            if cyl is not None:
                bpy.data.objects.remove(cyl)
                cyl = None
        RG.apply_pose(arm, idle)
    if "acc" in VIEWS:
        RG.apply_pose(arm, idle)
        show(hat + glasses, True)
        for o in hair:
            o.hide_render = True
        for o in hat_hair:
            o.hide_render = False
        shot(pre + "acc-head.png", 30, 0.78, 1.5, res=(900, 900))
        shot(pre + "acc-side.png", 90, 0.78, 1.5, res=(900, 900))
log("done")
