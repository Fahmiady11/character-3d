"""Render EXPORTED catalog GLBs (exactly what ships: export LOD, baked normal maps, layer culling) in the Cycles
look-dev scene. Used for the Q54 comparison sheets.

  blender -b --factory-startup -P tools/blender/v2/render_glb.py -- --dir public/parts/v2 \
      --parts body/v2-chibi,top/v2-tshirt,bottom/v2-jeans --views front,3q,side,back \
      [--focus top/v2-tshirt] [--alone] [--pose relaxed|tpose] [--zoom 1.0] [--res 600x700] \
      [--samples 48] [--prefix /tmp/cb-std/tshirt-worn] [--az0 0] [--el 8] [--clip walk@2] [--morph frame_female=1]
      [--shots "m-rest:-:-;f-walk:walk@1:frame_female=1"]

--focus frames the camera on that part's bounding box (default: everything shown); --alone shows only the focus
part (no body). The body's covered triangles are culled with the worn parts' coverBody ids like the builder.
The face is drawn with the render-only stand-ins (eyes/brows/mouth) instead of the atlas plate.
Writes <prefix>-<view>.png.
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

import body as B  # noqa: E402
import common as C  # noqa: E402
import pipeline as PL  # noqa: E402
import render as RD  # noqa: E402

VIEW_AZ = {"front": 0, "3q": 35, "side": 90, "back": 180, "3qb": 145, "left": -90, "top": 0}
REGION_COLOR = {"skin": os.environ.get("CB_SKIN", "#eeac84"), "hair": os.environ.get("CB_HAIR", "#8a5236")}   # app defaults (config)


def runs(r):
    out = []
    for i in range(0, len(r) - 1, 2):
        out += range(r[i], r[i] + r[i + 1])
    return out


def import_part(root, key):
    slot, pid = key.split("/")
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(root, slot, pid + ".glb"))
    new = [o for o in bpy.data.objects if o not in before]
    frag = json.load(open(os.path.join(root, slot, "manifest.json")))
    entry = next(e for e in frag["parts"] if e["id"] == pid)
    entry["_bodyHash"] = frag.get("bodyHash")
    for o in new:
        o["cb_key"] = key
    return new, entry


def pose(arms, mode):
    if mode == "tpose":
        return
    down = 35 if mode == "flat" else 72          # flat = flat-lay sheet angle (items alone)
    for arm in arms:
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode="POSE")
        for side, ang in (("Left", down), ("Right", -down)):
            pb = arm.pose.bones.get(f"mixamorig{side}Arm")
            if pb is None:
                continue
            head = arm.matrix_world @ pb.head
            R = Matrix.Translation(head) @ Matrix.Rotation(math.radians(ang), 4, "Y") @ Matrix.Translation(-head)
            pb.matrix = arm.matrix_world.inverted() @ R @ arm.matrix_world @ pb.matrix
            bpy.context.view_layer.update()
            fa = arm.pose.bones.get(f"mixamorig{side}ForeArm")
            if fa is not None and mode != "flat":   # slight elbow bend forward
                h2 = arm.matrix_world @ fa.head
                R2 = Matrix.Translation(h2) @ Matrix.Rotation(math.radians(10 if side == "Left" else 10), 4, "X") @ \
                    Matrix.Translation(-h2)
                fa.matrix = arm.matrix_world.inverted() @ R2 @ arm.matrix_world @ fa.matrix
                bpy.context.view_layer.update()
        bpy.ops.object.mode_set(mode="OBJECT")


def cull_body(body_objs, hidden):
    for o in body_objs:
        if o.type != "MESH":
            continue
        a = o.data.attributes.get("_vid") or o.data.attributes.get("_VID")
        if a is None:
            continue
        vid = np.zeros(len(o.data.vertices), np.float32)
        a.data.foreach_get("value", vid)
        hid = hidden[np.clip(np.round(vid).astype(int), 0, len(hidden) - 1)]
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bm.verts.ensure_lookup_table()
        dead = [f for f in bm.faces if all(hid[v.index] for v in f.verts)]
        bmesh.ops.delete(bm, geom=dead, context="FACES_ONLY")
        bm.to_mesh(o.data)
        bm.free()


def bbox(objs):
    dg = bpy.context.evaluated_depsgraph_get()
    lo, hi = np.full(3, 1e9), np.full(3, -1e9)
    for o in objs:
        if o.type != "MESH" or o.hide_render:
            continue
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        P = np.array([(o.matrix_world @ v.co)[:] for v in me.vertices])
        ev.to_mesh_clear()
        if len(P):
            lo, hi = np.minimum(lo, P.min(0)), np.maximum(hi, P.max(0))
    return lo, hi


def main():
    a = PL.argv()
    root = os.path.abspath(PL.arg("--dir", "public/parts/v2"))
    keys = PL.arg("--parts", "body/v2-chibi").split(",")
    focus = PL.arg("--focus")
    alone = "--alone" in a
    views = PL.arg("--views", "front,3q,side,back").split(",")
    prefix = PL.arg("--prefix", "/tmp/cb-std/glb")
    w, h = (int(x) for x in PL.arg("--res", "600x700").split("x"))
    zoom = float(PL.arg("--zoom", "1.0"))
    el = float(PL.arg("--el", "6"))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    RD.setup(int(PL.arg("--samples", "48")))
    objs, entries = {}, {}
    for k in keys:
        if alone and k != focus:
            continue
        objs[k], entries[k] = import_part(root, k)
    arms = [o for v in objs.values() for o in v if o.type == "ARMATURE"]
    for v in objs.values():          # importer bone-shape helpers (Icosphere) are not part of the asset
        for o in [o for o in v if o.type == "MESH" and not any(m.type == "ARMATURE" for m in o.modifiers)]:
            o.hide_render = True
        v[:] = [o for o in v if not (o.type == "MESH" and o.hide_render)]
    # CB_TINT="top:main=#6f9fcb,shoes:accent=#..." recolours a slot's region (what the app's colour picker does)
    tint = dict(t.split("=") for t in os.environ.get("CB_TINT", "").split(",") if "=" in t)
    for pk, o in [(pk, o) for pk, v in objs.items() for o in v if o.type == "MESH"]:
        for s in o.material_slots:
            if s.material is not None:
                reg = s.material.name.split(".")[0]
                col = tint.get(f"{str(pk).split('/')[0]}:{reg}", REGION_COLOR.get(reg))
                if col:
                    s.material.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = \
                        (*C.hex_rgb(col), 1)
                bs0 = s.material.node_tree.nodes.get("Principled BSDF")
                if os.environ.get("CB_NO_NM") and bs0 is not None:      # diagnose: geometry only (no baked relief)
                    for ln in list(bs0.inputs["Normal"].links):
                        s.material.node_tree.links.remove(ln)
                if bs0 is not None and reg in ("main", "accent", "detail") and "Sheen Weight" in bs0.inputs:
                    bs0.inputs["Sheen Weight"].default_value = min(bs0.inputs["Sheen Weight"].default_value, 0.25)
                if reg == "hair":     # the app renders hair as plain MeshStandard (no sheen / coat)
                    bs = s.material.node_tree.nodes["Principled BSDF"]
                    for k in ("Sheen Weight", "Coat Weight"):
                        if k in bs.inputs:
                            bs.inputs[k].default_value = 0.0
                    bs.inputs["Roughness"].default_value = 0.6
        # tiers: STD (cb_lod absent) by default; --lod shows LITE (cb_lod 1), --hi shows HI (cb_lod 'hi', Q77);
        # a part without the requested tier shows its STD meshes
        want = 1 if "--lod" in a else "hi" if "--hi" in a else None
        present = {p.get("cb_lod") for p in bpy.data.objects if p.get("cb_key") == o.get("cb_key")}
        if o.get("cb_lod") != (want if want in present else None):
            o.hide_render = True
        if o.name.startswith("face") or o.get("cb_variant") == "hat" and not any(k.startswith("hat/") for k in keys):
            o.hide_render = True
        if o.get("cb_variant") == "nohat" and any(k.startswith("hat/") for k in keys):
            o.hide_render = True
    body_key = next((k for k in objs if k.startswith("body/")), None)
    if body_key:
        # stale parts cull the WRONG body triangles (holes on forearms / neck): refuse to render a mismatch
        bh = entries[body_key].get("_bodyHash")
        stale = [k for k, e in entries.items() if "coverBody" in e and e.get("_bodyHash") != bh]
        if stale and "--allow-stale" not in a:
            raise SystemExit(f"render_glb: parts {stale} were exported against another body than {bh} "
                             "(coverBody ids would cull the wrong triangles); re-export them or pass --allow-stale")
        nb = max(max(runs(e.get("coverBody", [0, 0])) or [0]) for e in entries.values()) + 1
        hidden = np.zeros(max(nb, 20000), bool)
        for k, e in entries.items():
            if "coverBody" in e:
                hidden[runs(e["coverBody"])] = True
        cull_body(objs[body_key], hidden)
        # render-only face (the builder paints it from the atlas)
        parts = B.build_parts()
        mats = PL.materials()
        arm = next(o for o in objs[body_key] if o.type == "ARMATURE")
        for o in B.face_features(parts, mats):
            o.parent = arm
            m = o.modifiers.new("Armature", "ARMATURE")
            m.object = arm
            g = o.vertex_groups.new(name="mixamorigHead")
            g.add(list(range(len(o.data.vertices))), 1.0, "REPLACE")
            C.add_subsurf(o, 0, 2)
            o.modifiers.move(len(o.modifiers) - 1, 0)
    bpy.context.scene.view_settings.exposure = float(PL.arg("--exposure", "-0.9"))
    import rig as RG
    # one shot = (tag, clip, morphs); --shots "m-rest:-:-;f-walk:walk@1:frame_female=1" renders several poses /
    # body frames in ONE process (files <prefix>-<tag>-<view>.png); default = the single --clip/--morph shot
    shots = [x.split(":") for x in PL.arg("--shots", "").split(";") if x] or \
        [["", PL.arg("--clip", "-") or "-", PL.arg("--morph", "-") or "-"]]
    for tag, clip, morph in shots:
        for arm in arms:
            RG.apply_pose(arm, None)
        if clip and clip != "-":                    # animation frame from poses.json: name@frame-index (walk@2)
            name, _, fi = clip.partition("@")
            fr = RG.load_poses()[name][int(fi or 0)]["bones"]
            for arm in arms:
                RG.apply_pose(arm, fr)
        else:
            pose(arms, PL.arg("--pose", "flat" if alone else "relaxed"))
        morphs = {} if morph in ("", "-") else dict((kv.split("=")[0], float(kv.split("=")[1]))
                                                     for kv in morph.split(","))
        for o in [o for v in objs.values() for o in v if o.type == "MESH" and o.data.shape_keys]:
            for kb in o.data.shape_keys.key_blocks[1:]:     # e.g. frame_female=1 (every part carries the body keys)
                kb.value = morphs.get(kb.name, 0.0)
        render_views(objs, focus, views, zoom, el, w, h, arms, prefix + (f"-{tag}" if tag else ""))
    PL.log("rendered", prefix, views, [t[0] for t in shots])


def render_views(objs, focus, views, zoom, el, w, h, arms, prefix):
    shown = [o for v in objs.values() for o in v if o.type == "MESH" and not o.hide_render]
    fobjs = [o for o in objs.get(focus, []) if o.type == "MESH" and not o.hide_render] if focus else shown
    lo, hi = bbox(fobjs or shown)
    c = (lo + hi) / 2                     # Blender coords
    if PL.arg("--center"):                # explicit three-space target x,y,z
        tx, ty, tz = (float(x) for x in PL.arg("--center").split(","))
        c = np.array([tx, -tz, ty])
    size = float(max(hi - lo)) * 1.25 / zoom
    lens = 85.0
    fov = 2 * math.atan(18.0 / lens * min(w, h) / max(w, h))
    dist = (size / 2) / math.tan(fov / 2)
    # turn the character (armatures at the origin), not the camera: the cyclorama wall is ~1 m behind it
    for v in views:
        az = VIEW_AZ[v] + float(PL.arg("--az0", "0"))
        e = 70 if v == "top" else el
        for arm in arms:
            arm.rotation_mode = "XYZ"          # glTF import uses quaternions
            arm.rotation_euler = (0, 0, math.radians(-az))
        bpy.context.view_layer.update()
        ca, sa = math.cos(math.radians(-az)), math.sin(math.radians(-az))
        tx, ty = ca * c[0] - sa * c[1], sa * c[0] + ca * c[1]
        RD.shot(f"{prefix}-{v}.png", 0, float(c[2]), dist, el_deg=e, res=(w, h), target_x=float(tx),
                target_z=float(-ty))
    for arm in arms:
        arm.rotation_euler = (0, 0, 0)
    bpy.context.view_layer.update()


if __name__ == "__main__":
    main()
