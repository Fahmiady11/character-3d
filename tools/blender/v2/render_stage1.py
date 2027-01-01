"""Catalog stage 1 look-dev renders of the SHIPPED body GLB (Q49 stage 1, Q54 sheets): body-type / head-shape morph
targets, skin swatches and finger gestures, optionally dressed with other exported parts (morph keys are applied to
every imported mesh that has them, so clothing follows the body through its transferred keys).

  blender -b --factory-startup -P tools/blender/v2/render_stage1.py -- --parts body/v2-chibi[,top/v2-tshirt,...] \
      [--morph body_chubby=1,head_square=1] [--skin #f6cba9] [--gesture L=fist,R=peace] [--noface] \
      [--frame full|head|torso|handL|handR] [--views front,side] [--handview up|forward] \
      [--res 500x600] [--samples 32] [--zoom 1] [--el 6] --prefix /tmp/cb-s1/x
Writes <prefix>-<view>.png (hand frames: <prefix>.png).
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Quaternion, Vector  # noqa: E402

import body as B  # noqa: E402
import common as C  # noqa: E402
import pipeline as PL  # noqa: E402
import render as RD  # noqa: E402
import render_glb as RG  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
T = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))      # three -> blender

# arm poses (three local Euler XYZ degrees, rest-relative) + view dir (three, hand -> camera); like src/hands SHOWCASE
SHOW = {
    "up": {"L": ({"LeftArm": (0, 0, -10), "LeftForeArm": (0, 0, 100)}, (1, 0.1, 0.3)),
           "R": ({"RightArm": (0, 0, 10), "RightForeArm": (0, 0, -100)}, (-1, 0.1, 0.3))},
    "forward": {"L": ({"LeftArm": (0, -70, -25), "LeftForeArm": (0, -15, 0)}, (1, 0.25, 0.15)),
                "R": ({"RightArm": (0, 70, 25), "RightForeArm": (0, 15, 0)}, (-1, 0.25, 0.15))},
}
SHOW["top"] = {"L": ({}, (0.0, 1.0, 0.25)), "R": ({}, (0.0, 1.0, 0.25))}     # T-pose arm seen from above
RG.VIEW_AZ.update({"3qr": -35, "sider": -90, "3qbr": -145})     # turnaround angles of the ref sheets (Q62)
RELAX = {"LeftArm": (0, 0, -64), "RightArm": (0, 0, 64), "LeftForeArm": (10, 0, 0), "RightForeArm": (10, 0, 0)}


def euler_q3(e):
    x, y, z = (math.radians(v) for v in e)
    qx, qy, qz = Quaternion((1, 0, 0), x), Quaternion((0, 1, 0), y), Quaternion((0, 0, 1), z)
    return qx @ qy @ qz          # three 'XYZ' order


def q3_to_bl(q):
    """three-space rotation (x,y,z,w list or Quaternion) -> blender-space 3x3."""
    if not isinstance(q, Quaternion):
        q = Quaternion((q[3], q[0], q[1], q[2]))
    return T @ q.to_matrix() @ T.transposed()


def pose_bones(arm, rots):
    """rots: {bone id without prefix: three-space local quaternion} (rest rotation identity in three, so a bone's
    world delta = parent delta @ q). Applied parent-first, rotating about each bone head in armature space."""
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    order = sorted(arm.pose.bones, key=lambda pb: len(pb.parent_recursive))
    for pb in order:
        key = pb.name.replace("mixamorig", "")
        if key not in rots:
            continue
        rest3 = pb.bone.matrix_local.to_3x3()
        par = pb.parent
        Dp = (par.matrix.to_3x3() @ par.bone.matrix_local.to_3x3().inverted()) if par else Matrix.Identity(3)
        cur = pb.matrix.copy()
        new3 = Dp @ q3_to_bl(rots[key]) @ rest3
        M = new3.to_4x4()
        M.translation = cur.translation
        pb.matrix = M
        bpy.context.view_layer.update()
    bpy.ops.object.mode_set(mode="OBJECT")


def set_morphs(meshes, morphs):
    hit = set()
    for o in meshes:
        ks = o.data.shape_keys
        if not ks:
            continue
        for kb in ks.key_blocks[1:]:
            kb.value = morphs.get(kb.name, 0.0)
            if kb.name in morphs:
                hit.add(kb.name)
    return hit


def main():
    a = PL.argv()
    root = os.path.abspath(PL.arg("--dir", "public/parts/v2"))
    keys = PL.arg("--parts", "body/v2-chibi").split(",")
    prefix = PL.arg("--prefix", "/tmp/cb-s1/x")
    frame = PL.arg("--frame", "full")
    views = PL.arg("--views", "front,side").split(",")
    w, h = (int(x) for x in PL.arg("--res", "500x600").split("x"))
    zoom = float(PL.arg("--zoom", "1.0"))
    el = float(PL.arg("--el", "6"))
    morphs = {}
    for kv in filter(None, PL.arg("--morph", "").split(",")):
        k, v = kv.split("=")
        morphs[k] = float(v)
    gest = dict(kv.split("=") for kv in filter(None, PL.arg("--gesture", "").split(",")))
    if PL.arg("--skin"):
        RG.REGION_COLOR["skin"] = PL.arg("--skin")
    os.makedirs(os.path.dirname(prefix), exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    RD.setup(int(PL.arg("--samples", "32")))
    if "--keyleft" in sys.argv:        # ref-like key light from the upper LEFT, harder -> sculpt grooves read
        k = bpy.data.objects.get("key")
        if k is not None:
            k.location = (-1.6, -2.0, 2.8)
            k.data.energy *= 1.5
            k.data.size = 1.2
            import mathutils
            d = mathutils.Vector((0, 0, 0.75)) - k.location
            k.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
        f = bpy.data.objects.get("fill")
        if f is not None:
            f.data.energy *= 0.6
    objs, entries = {}, {}
    for k in keys:
        objs[k], entries[k] = RG.import_part(root, k)
    arms = [o for v in objs.values() for o in v if o.type == "ARMATURE"]
    for v in objs.values():
        for o in [o for o in v if o.type == "MESH" and not any(m.type == "ARMATURE" for m in o.modifiers)]:
            o.hide_render = True
        v[:] = [o for o in v if not (o.type == "MESH" and o.hide_render)]
    meshes = [o for v in objs.values() for o in v if o.type == "MESH"]
    has_hat = any(k.startswith("hat/") for k in keys)
    for o in meshes:
        for s in o.material_slots:
            if s.material is None:
                continue
            reg = s.material.name.split(".")[0]
            bs = s.material.node_tree.nodes.get("Principled BSDF")
            if bs is None:
                continue
            if reg in RG.REGION_COLOR:
                bs.inputs["Base Color"].default_value = (*C.hex_rgb(RG.REGION_COLOR[reg]), 1)
            if reg == "skin" and PL.arg("--skinsheen") and "Sheen Weight" in bs.inputs:
                bs.inputs["Sheen Weight"].default_value = float(PL.arg("--skinsheen"))
            if reg in ("main", "accent", "detail") and "Sheen Weight" in bs.inputs:
                bs.inputs["Sheen Weight"].default_value = min(bs.inputs["Sheen Weight"].default_value, 0.25)
        for sl in o.material_slots:          # Q67b blush: emulate the builder's shared radial alpha map (render only)
            mt = sl.material
            if mt is None or mt.name.split(".")[0] != "blush" or mt.get("_radial"):
                continue
            nt = mt.node_tree
            bsd = nt.nodes.get("Principled BSDF")
            tc = nt.nodes.new("ShaderNodeTexCoord")
            mp = nt.nodes.new("ShaderNodeMapping")
            mp.inputs["Location"].default_value = (-1, -1, 0)
            mp.inputs["Scale"].default_value = (2, 2, 1)
            gr = nt.nodes.new("ShaderNodeTexGradient")
            gr.gradient_type = "SPHERICAL"
            nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])
            nt.links.new(mp.outputs["Vector"], gr.inputs["Vector"])
            mm = nt.nodes.new("ShaderNodeMath")
            mm.operation = "MULTIPLY"
            mm.inputs[1].default_value = 0.7
            nt.links.new(gr.outputs["Fac"], mm.inputs[0])
            nt.links.new(mm.outputs["Value"], bsd.inputs["Alpha"])
            mt["_radial"] = 1
        has_lod = any(q.get("cb_lod") for q in meshes if q.get("cb_key") == o.get("cb_key"))
        if has_lod and bool(o.get("cb_lod")) != ("--lod" in a):   # cb_lod copies replace the full meshes only with --lod
            o.hide_render = True
        if o.name.startswith("face") or (o.get("cb_variant") == "hat" and not has_hat) or \
                (o.get("cb_variant") == "nohat" and has_hat):
            o.hide_render = True
    if "--clearnormals" in a:      # diagnose: drop the GLB's custom split normals (pure smooth vertex normals)
        for o in meshes:
            bpy.context.view_layer.objects.active = o
            with bpy.context.temp_override(object=o, active_object=o, selected_editable_objects=[o]):
                bpy.ops.mesh.customdata_custom_splitnormals_clear()
            o.data.shade_smooth()
    if "--nonormalmap" in a:
        for o in meshes:
            for sl in o.material_slots:
                nt = sl.material.node_tree if sl.material else None
                if nt:
                    for l in [l for l in nt.links if l.to_socket.name == "Normal"]:
                        nt.links.remove(l)
    if "--wire" in a:          # diagnose: dark wireframe over the surface
        for o in [o for o in meshes if o.name.startswith("body")]:
            wo = o.copy()
            wo.data = o.data
            bpy.context.collection.objects.link(wo)
            wm = wo.modifiers.new("wire", "WIREFRAME")
            wm.thickness = 0.0004
            wm.use_replace = True
            mt = bpy.data.materials.new("wire")
            mt.use_nodes = True
            mt.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.02, 0.02, 0.05, 1)
            wm.material_offset = len(o.data.materials)
            o.data.materials.append(mt)
            meshes.append(wo)
            for k in objs:
                if o in objs[k]:
                    objs[k].append(wo)
    if PL.arg("--partcolor"):     # "top/v2-tshirt:main=#7fa6d4,bottom/v2-jeans:main=#3c4048"
        for item in PL.arg("--partcolor").split(","):
            key, rv = item.split(":")
            reg, col = rv.split("=")
            for o in objs.get(key, []):
                if o.type != "MESH":
                    continue
                for sl in o.material_slots:
                    if sl.material and sl.material.name.split(".")[0] == reg:
                        sl.material = sl.material.copy()
                        sl.material.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = \
                            (*C.hex_rgb(col), 1)
    hit = set_morphs(meshes, morphs)
    missing = set(morphs) - hit
    if missing:
        raise RuntimeError(f"morph keys not found: {missing}")
    # per-mesh report: which shown meshes carry the requested keys (clothing must follow the body)
    for o in meshes:
        ks = o.data.shape_keys
        names = [kb.name for kb in ks.key_blocks[1:]] if ks else []
        PL.log("mesh", o.get("cb_key"), o.name, "keys:", len(names), "follows:", all(m in names for m in morphs))

    body_key = next((k for k in objs if k.startswith("body/")), None)
    if body_key:
        nb = max(max(RG.runs(e.get("coverBody", [0, 0])) or [0]) for e in entries.values()) + 1
        hidden = np.zeros(max(nb, 20000), bool)
        for e in entries.values():
            if "coverBody" in e:
                hidden[RG.runs(e["coverBody"])] = True
        RG.cull_body(objs[body_key], hidden)
        has3d = any(o.name.startswith("eye_") for o in objs[body_key])   # Q67 3D face shipped in the GLB
        if "--noface" not in a and not has3d:
            parts = B.build_parts()
            mats = PL.materials()
            arm = next(o for o in objs[body_key] if o.type == "ARMATURE")
            mats["eye"].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*C.hex_rgb("#1b2350"), 1)
            mats["brow"].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*C.hex_rgb("#6b4630"), 1)
            for o in B.face_features(parts, mats):
                o.parent = arm
                m = o.modifiers.new("Armature", "ARMATURE")
                m.object = arm
                g = o.vertex_groups.new(name="mixamorigHead")
                g.add(list(range(len(o.data.vertices))), 1.0, "REPLACE")
                C.add_subsurf(o, 0, 2)
                o.modifiers.move(len(o.modifiers) - 1, 0)
                # face stand-ins follow the head morph through the head bone only (sheet heads have no face)

    if "--handonly" in a and frame in ("handL", "handR", "hands") and body_key:
        # keep only the hand(s) + wrist (rest = T-pose: select by x), cap the cut, hide everything else
        import bmesh
        sgn = {"handL": 1, "handR": -1, "hands": 0}[frame]
        cut = float(PL.arg("--cut", "0.262"))
        for o in objs[body_key]:
            if o.type != "MESH":
                continue
            if o.name.startswith("body"):
                # Mask modifier (keeps the shipped smooth normals + normal map); the cut stays at the tile edge
                P = np.array([v.co[:] for v in o.data.vertices])
                keep = (np.abs(P[:, 0]) if sgn == 0 else P[:, 0] * sgn) > cut
                vg = o.vertex_groups.new(name="_keep")
                vg.add([int(i) for i in np.nonzero(keep)[0]], 1.0, "REPLACE")
                mk = o.modifiers.new("mask", "MASK")
                mk.vertex_group = "_keep"
            else:
                o.hide_render = True
        for o in bpy.data.objects:
            if o.get("render_only"):
                o.hide_render = True
    rots = {}
    view_dir = None
    if PL.arg("--bonepose"):
        for item in PL.arg("--bonepose").split(";"):
            bn, e = item.split(":")
            rots[bn] = euler_q3(tuple(float(v) for v in e.split(",")))
        view_dir = tuple(float(v) for v in PL.arg("--view", "0,0,1").split(","))
    elif frame in ("handL", "handR"):
        side = frame[-1]
        ap, view_dir = SHOW[PL.arg("--handview", "up")][side]
        rots.update({b: euler_q3(e) for b, e in ap.items()})
        other = "R" if side == "L" else "L"
        ob = "RightArm" if other == "R" else "LeftArm"
        rots[ob] = euler_q3(RELAX[ob])
    elif PL.arg("--pose") == "stand":     # = src/pose POSE_PRESETS.stand (arms hang relaxed)
        ang = float(PL.arg("--armdown", "72"))
        rots.update({"LeftArm": euler_q3((0, 0, -ang)), "LeftForeArm": euler_q3((0, -8, -4)),
                     "RightArm": euler_q3((0, 0, ang)), "RightForeArm": euler_q3((0, 8, 4)),
                     "Spine1": euler_q3((2, 0, 0)), "Head": euler_q3((-2, 0, 0))})
    elif PL.arg("--pose", "relaxed") == "relaxed":
        rots.update({b: euler_q3(e) for b, e in RELAX.items()})
    if gest:
        G = json.load(open(os.path.join(HERE, "gestures.json")))["gestures"]
        for side, g in gest.items():
            pre = "LeftHand" if side == "L" else "RightHand"
            for b, q in G[g].items():
                if b.startswith(pre):
                    rots[b] = Quaternion((q[3], q[0], q[1], q[2]))
    for arm in arms:
        pose_bones(arm, rots)
    bpy.context.scene.view_settings.exposure = float(PL.arg("--exposure", "-0.9"))

    if PL.arg("--bg"):
        col = (*C.hex_rgb(PL.arg("--bg")), 1)
        bpy.context.scene.world.node_tree.nodes["Background"].inputs["Color"].default_value = col
        bpy.data.materials["backdrop"].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = col
    extra = []
    if PL.arg("--handle") and arms:
        # grip handle: the hands.py grip cylinder (axis across the palm), riding the hand bone
        import hands as HN
        side = PL.arg("--handle")
        sx = 1 if side == "L" else -1
        # handle = centre of the ring the curled fingers make (posed joints), axis = pinky -> index
        arm0 = arms[0]
        pre = "mixamorig" + ("LeftHand" if side == "L" else "RightHand")
        J = lambda n: np.array((arm0.matrix_world @ arm0.pose.bones[pre + n].head)[:])   # noqa: E731
        T = lambda n: np.array((arm0.matrix_world @ arm0.pose.bones[pre + n].tail)[:])   # noqa: E731
        # handle centre (grip contract): GRIP_RADIUS + finger radius below the finger roots, axis pinky -> index
        roots = np.mean([J(f + "1") for f in ("Index", "Middle", "Ring", "Pinky")], 0)
        fdir = J("Middle1") - np.array((arm0.matrix_world @ arm0.pose.bones[pre].head)[:])
        fdir /= np.linalg.norm(fdir)
        mv = J("Middle3") - J("Middle1")
        nrm = mv - (mv @ fdir) * fdir
        nrm /= np.linalg.norm(nrm)
        cen = roots + nrm * (HN.GRIP_RADIUS + 0.0072 * HN.HAND_SCALE)
        ax = J("Index1") - J("Pinky1")
        ax /= np.linalg.norm(ax)
        ring = [J(f + i) for f in ("Index", "Middle", "Ring", "Pinky") for i in ("2", "3")] + \
               [T(f + "3") for f in ("Index", "Middle", "Ring", "Pinky")]
        rel = np.array(ring) - cen
        dax = np.linalg.norm(rel - np.outer(rel @ ax, ax), axis=1)
        PL.log("grip ring: joint distance to handle axis min/median", round(float(dax.min()), 4),
               round(float(np.median(dax)), 4), "GRIP_RADIUS", round(HN.GRIP_RADIUS, 4))
        fit = float(dax.min()) - 0.0085          # largest handle the curled fingers close around (finger radius)
        PL.log("grip handle fit radius", round(fit, 4))
        bpy.ops.mesh.primitive_cylinder_add(radius=HN.GRIP_RADIUS, depth=0.12, vertices=32, location=tuple(cen))
        cyl = bpy.context.active_object
        cyl.rotation_euler = Vector(ax).to_track_quat("Z", "Y").to_euler()
        mat = bpy.data.materials.new("handle")
        mat.use_nodes = True
        mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*C.hex_rgb("#9c8a76"), 1)
        mat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.8
        cyl.data.materials.append(mat)
        bpy.ops.object.shade_smooth()
        extra.append(cyl)
    shown = [o for o in meshes if not o.hide_render]
    if view_dir is not None and "--handonly" in a:
        # auto-frame: the visible hand(s) (+ handle) fill ~80% of the tile, seen from view_dir
        dg = bpy.context.evaluated_depsgraph_get()
        pts = []
        for arm0 in arms:
            for pb in arm0.pose.bones:
                n = pb.name.replace("mixamorig", "")
                side_ok = frame == "hands" or n.startswith("Left" if frame == "handL" else "Right")
                if side_ok and "Hand" in n:
                    for q in (pb.head, pb.tail):
                        c0 = np.array((arm0.matrix_world @ q)[:])
                        for dd in np.eye(3):
                            pts += [c0 + dd * 0.014, c0 - dd * 0.014]     # finger radius margin
        for o in extra:
            ev = o.evaluated_get(dg)
            me = ev.to_mesh()
            pts += [np.array((o.matrix_world @ v.co)[:]) for v in me.vertices]
            ev.to_mesh_clear()
        Pw = np.array(pts)
        d = np.array(C.to_bl(np.array(view_dir) / np.linalg.norm(view_dir)))
        up = np.array([0, 0, 1.0]) if abs(d[2]) < 0.95 else np.array([0, 1.0, 0])
        rx = np.cross(up, d)
        rx /= np.linalg.norm(rx)
        ry = np.cross(d, rx)
        u, v = Pw @ rx, Pw @ ry
        cu, cv = (u.min() + u.max()) / 2, (v.min() + v.max()) / 2
        depth = Pw @ d
        tgt = Vector(rx * cu + ry * cv + d * (depth.min() + depth.max()) / 2)
        lens = 85.0
        fov_w = 2 * math.atan(18.0 / lens * (1.0 if w >= h else w / h))
        fov_h = 2 * math.atan(18.0 / lens * (1.0 if h >= w else h / w))
        fill = float(PL.arg("--fill", "0.8"))
        dist = max((u.max() - u.min()) / fill / 2 / math.tan(fov_w / 2),
                   (v.max() - v.min()) / fill / 2 / math.tan(fov_h / 2)) + (depth.max() - depth.min()) / 2
        sc = bpy.context.scene
        cam = sc.camera
        sc.render.resolution_x, sc.render.resolution_y = w, h
        cam.location = tgt + Vector(d) * dist
        cam.rotation_euler = (tgt - cam.location).to_track_quat("-Z", "Y").to_euler()
        if PL.arg("--roll"):
            cam.rotation_euler.rotate_axis("Z", math.radians(float(PL.arg("--roll"))))
        sc.render.filepath = prefix + ".png"
        bpy.ops.render.render(write_still=True)
        PL.log("rendered", prefix + ".png")
        return
    if view_dir is not None:
        arm = arms[0]
        pre = "mixamorigLeftHand" if frame == "handL" else "mixamorigRightHand"
        hb = arm.pose.bones[pre]
        mb = arm.pose.bones.get(pre + "Middle1") or hb
        tgt = arm.matrix_world @ ((hb.head + mb.head) / 2)
        if PL.arg("--handview", "up") == "top":
            fa = arm.pose.bones[pre.replace("Hand", "ForeArm")]
            tgt = arm.matrix_world @ ((fa.head + hb.head) / 2 * 0.4 + hb.head * 0.6)
        elif gest.get(frame[-1]) in ("open", "peace", "point"):
            tip = arm.pose.bones.get(pre + "Middle3")
            if tip is not None:
                tgt = arm.matrix_world @ ((hb.head + tip.tail) / 2)
        if PL.arg("--view"):
            view_dir = tuple(float(v) for v in PL.arg("--view").split(","))
        d = C.to_bl(np.array(view_dir) / np.linalg.norm(view_dir))
        dist = float(PL.arg("--dist", "0.55"))
        sc = bpy.context.scene
        cam = sc.camera
        sc.render.resolution_x, sc.render.resolution_y = w, h
        cam.location = tgt + d * dist
        cam.rotation_euler = (tgt - cam.location).to_track_quat("-Z", "Y").to_euler()
        sc.render.filepath = prefix + ".png"
        bpy.ops.render.render(write_still=True)
        PL.log("rendered", prefix + ".png")
        return

    if frame == "head":
        hb = arms[0].pose.bones["mixamorigHead"]
        c3 = np.array(B.HEAD_C, float)
        c = np.array([c3[0], -c3[2], c3[1]])
        size = 0.5 / zoom
        if PL.arg("--center"):          # three-space look-at point (e.g. the ear)
            tx, ty, tz = (float(v) for v in PL.arg("--center").split(","))
            c = np.array([tx, -tz, ty])
    elif frame == "torso":
        c = np.array([0.0, 0.0, 0.47])
        size = 0.55 / zoom
    else:
        lo, hi = RG.bbox(shown)
        c = (lo + hi) / 2
        size = float(max(hi - lo)) * 1.2 / zoom
    lens = 85.0
    fov = 2 * math.atan(18.0 / lens * min(w, h) / max(w, h))
    dist = (size / 2) / math.tan(fov / 2)
    if frame == "full":     # figure fills ~90% of the frame height (like the sheet), width permitting
        vf = 2 * math.atan(18.0 / lens * (1.0 if h >= w else h / w))
        hf = 2 * math.atan(18.0 / lens * (1.0 if w >= h else w / h))
        ext = hi - lo
        dist = max((ext[2] / 0.9 / zoom / 2) / math.tan(vf / 2), (max(ext[0], ext[1]) / 0.95 / 2) / math.tan(hf / 2))
    for v in views:
        az = RG.VIEW_AZ[v] + float(PL.arg("--az0", "0"))
        for arm in arms:
            arm.rotation_mode = "XYZ"
            arm.rotation_euler = (0, 0, math.radians(-az))
        bpy.context.view_layer.update()
        ca, sa = math.cos(math.radians(-az)), math.sin(math.radians(-az))
        tx, ty = ca * c[0] - sa * c[1], sa * c[0] + ca * c[1]
        RD.shot(f"{prefix}-{v}.png", 0, float(c[2]), dist, el_deg=el, res=(w, h), target_x=float(tx),
                target_z=float(-ty))
    PL.log("rendered", prefix, views)


if __name__ == "__main__":
    main()
