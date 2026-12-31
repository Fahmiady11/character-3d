"""Render preview PNGs of the pilot character from the exported GLBs.

  blender -b --factory-startup -P tools/blender/render_preview.py -- [--parts public/parts] [--out /tmp/cb-pilot]

Imports every GLB in the manifest (verifies the export), optionally poses arms down by
rotating arm/hand meshes about the shoulder (using their `bone` extras + rig.json), and
renders front / three-quarter / head close-up with Eevee.
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
from mathutils import Euler, Matrix, Vector  # noqa: E402

import clay  # noqa: E402

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
root = os.path.abspath(os.path.join(clay.HERE, "..", ".."))
parts_dir = os.path.join(root, "public", "parts")
out = "/tmp/cb-pilot"
tpose = False
head_id = "clay-round"
only_head = False
for i, a in enumerate(argv):
    if a == "--head":
        head_id = argv[i + 1]
    if a == "--only-head":
        only_head = True
    if a == "--parts":
        parts_dir = os.path.abspath(argv[i + 1])
    if a == "--out":
        out = argv[i + 1]
    if a == "--tpose":
        tpose = True
os.makedirs(out, exist_ok=True)

clay.reset_scene()
scene = bpy.context.scene
with open(os.path.join(parts_dir, "manifest.json")) as f:
    manifest = json.load(f)

COLORS = {"skin": "#f2c8a4", "hair": "#8a5236", "face": "#ffffff"}
SLOT_MAIN = {"top": "#9cc39a", "bottom": "#c9a46a", "shoes": "#8b5e3c"}
SLOT_ACCENT = {"top": "#709a6e", "bottom": "#a8884f", "shoes": "#6b4a35"}
SLOT_DETAIL = {"shoes": "#f4f1ea"}

def set_color(mat, hexc):
    rgb = clay.hex_rgb(hexc)
    bsdf = mat.node_tree.nodes.get("Principled BSDF") if mat.node_tree else None
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*rgb, 1)
        bsdf.inputs["Roughness"].default_value = 0.7

imported = []
seen = set()
for e in manifest["parts"]:
    # one part per slot: the requested head, else the first manifest entry of each slot
    if e["slot"] == "head" and e["id"] != head_id:
        continue
    if e["slot"] in seen:
        continue
    seen.add(e["slot"])
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(parts_dir, e["file"]))
    new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        if o.type != "MESH":
            continue
        for slot in o.material_slots:
            m = slot.material
            region = m.name.split(".")[0]
            # per-slot copy so slots can differ
            m = m.copy()
            slot.material = m
            if region == "main":
                set_color(m, SLOT_MAIN.get(e["slot"], "#7fb3d5"))
            elif region == "accent":
                set_color(m, SLOT_ACCENT.get(e["slot"], "#5b8db0"))
            elif region == "detail" and e["slot"] in SLOT_DETAIL:
                set_color(m, SLOT_DETAIL[e["slot"]])
            elif region in COLORS:
                set_color(m, COLORS[region])
            if region == "face":
                m.blend_method = "BLEND" if hasattr(m, "blend_method") else None
                bsdf = m.node_tree.nodes.get("Principled BSDF")
                bsdf.inputs["Alpha"].default_value = 0.0
        imported.append(o)

# arms-down pose: rotate arm chain meshes about the shoulder (bone extras)
if not tpose:
    for side, s in (("Left", 1), ("Right", -1)):
        pivot = clay.to_bl(clay.bone_pos(f"{side}Arm"))
        rot = Matrix.Translation(pivot) @ Matrix.Rotation(math.radians(s * 72), 4, "Y") @ Matrix.Translation(-pivot)
        # Blender Y axis == -three Z: rotating about Blender -Y... sign chosen so arms go down
        for o in imported:
            b = o.get("bone")
            if b in (f"{side}Arm", f"{side}ForeArm", f"{side}Hand"):
                o.matrix_world = rot @ o.matrix_world

# world / lights / camera
world = bpy.data.worlds.new("w")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = (0.33, 0.32, 0.31, 1)
bg.inputs["Strength"].default_value = 0.9

def light(name, kind, loc, energy, size=1.0, rot=None):
    ld = bpy.data.lights.new(name, kind)
    ld.energy = energy
    if kind == "AREA":
        ld.size = size
    lo = bpy.data.objects.new(name, ld)
    lo.location = loc
    scene.collection.objects.link(lo)
    direction = Vector((0, 0, 0.55)) - Vector(loc)
    lo.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    return lo

light("key", "AREA", (1.2, -2.0, 2.2), 260, 2.0)
light("fill", "AREA", (-1.8, -1.2, 1.2), 90, 2.5)
light("rim", "AREA", (0.0, 2.0, 2.0), 120, 2.0)

floor = bpy.data.meshes.new("floor")
floor.from_pydata([(-5, -5, 0), (5, -5, 0), (5, 5, 0), (-5, 5, 0)], [], [(0, 1, 2, 3)])
fo = bpy.data.objects.new("floor", floor)
scene.collection.objects.link(fo)
fm = bpy.data.materials.new("floor")
fm.use_nodes = True
fm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.33, 0.32, 0.31, 1)
floor.materials.append(fm)

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 900
scene.render.resolution_y = 1200
scene.view_settings.view_transform = "AgX"
try:
    scene.eevee.use_shadows = True
    scene.eevee.use_raytracing = True
except Exception:
    pass

cam_data = bpy.data.cameras.new("cam")
cam_data.lens = 85
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
scene.camera = cam

def shot(name, az_deg, target_z, dist, el_deg=6, res=(900, 1200)):
    scene.render.resolution_x, scene.render.resolution_y = res
    az, el = math.radians(az_deg), math.radians(el_deg)
    target = Vector((0, 0, target_z))
    cam.location = target + Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el))) * dist
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = os.path.join(out, name)
    bpy.ops.render.render(write_still=True)
    print("[render]", scene.render.filepath)

suffix = ("-tpose" if tpose else "") + ("" if head_id == "clay-round" else f"-{head_id}")
if only_head:
    shot(f"head{suffix}.png", 20, 0.84, 1.3, res=(900, 900))
    shot(f"headfront{suffix}.png", 0, 0.84, 1.3, res=(900, 900))
    raise SystemExit(0)
shot(f"front{suffix}.png", 0, 0.52, 3.0)
shot(f"threequarter{suffix}.png", 35, 0.52, 3.0)
shot(f"back{suffix}.png", 180, 0.52, 3.0)
shot(f"head{suffix}.png", 20, 0.84, 1.3, res=(900, 900))
shot(f"feet{suffix}.png", 30, 0.08, 1.0, el_deg=12, res=(900, 600))
