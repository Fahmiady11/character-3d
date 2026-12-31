"""v2 Cycles look-dev scene: grey cyclorama, soft area lights + grey world, AgX, denoised."""
import math
import os

import bpy
from mathutils import Vector

import common as C


def setup(samples=64):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        scene.cycles.device = "GPU"
    except Exception as e:  # CPU fallback
        print("[render] GPU unavailable:", e)
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "None"

    world = bpy.data.worlds.new("w")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (*C.hex_rgb("#a9a6a2"), 1)
    bg.inputs["Strength"].default_value = 0.55

    # cyclorama: floor curving up into a back wall
    prof = [(-6.0, 0.0)] + [(1.0 + 1.2 * math.sin(i / 13 * math.pi / 2), 1.2 - 1.2 * math.cos(i / 13 * math.pi / 2))
                            for i in range(14)] + [(2.2, 6.0)]
    verts, faces = [], []
    for x in (-6.0, 6.0):
        for y, z in prof:
            verts.append((x, y, z))  # back wall ~2.2 m behind (blender +Y = behind)
    n = len(prof)
    for i in range(n - 1):
        faces.append((i, i + 1, n + i + 1, n + i))
    me = bpy.data.meshes.new("cyc")
    me.from_pydata(verts, [], faces)
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    cyc = C.link(bpy.data.objects.new("cyc", me))
    cm = bpy.data.materials.new("backdrop")
    cm.use_nodes = True
    b = cm.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*C.hex_rgb("#9e9b97"), 1)
    b.inputs["Roughness"].default_value = 0.9
    me.materials.append(cm)

    def light(name, loc, energy, size):
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy = energy
        ld.size = size
        lo = C.link(bpy.data.objects.new(name, ld))
        lo.location = loc
        d = Vector((0, 0, 0.5)) - Vector(loc)
        lo.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()

    light("key", (1.3, -2.2, 2.6), 300, 2.4)
    light("fill", (-2.2, -1.6, 1.3), 110, 3.0)
    light("rim", (-0.6, 2.0, 2.2), 90, 2.0)

    cam_data = bpy.data.cameras.new("cam")
    cam_data.lens = 85
    cam = C.link(bpy.data.objects.new("cam", cam_data))
    scene.camera = cam
    return scene


def shot(path, az_deg, target_y, dist, el_deg=5, res=(900, 1200), target_x=0.0, target_z=0.0):
    scene = bpy.context.scene
    cam = scene.camera
    scene.render.resolution_x, scene.render.resolution_y = res
    az, el = math.radians(az_deg), math.radians(el_deg)
    target = Vector((target_x, -target_z, target_y))
    cam.location = target + Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el))) * dist
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print("[render]", path)


def montage(out, H, paths):
    """Side-by-side strip (common height) — used for per-gesture multi-view sheets."""
    import numpy as np
    tiles = []
    for p in paths:
        im = bpy.data.images.load(p)
        w, h = im.size
        nw = max(1, round(w * H / h))
        im.scale(nw, H)
        a = np.array(im.pixels[:], np.float32).reshape(H, nw, im.channels)
        if im.channels == 3:
            a = np.concatenate([a, np.ones((H, nw, 1), np.float32)], 2)
        tiles.append(a)
        bpy.data.images.remove(im)
    buf = np.concatenate(tiles, axis=1)
    img = bpy.data.images.new("montage", buf.shape[1], H, alpha=True)
    img.pixels = buf.ravel()
    img.filepath_raw = out
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)
