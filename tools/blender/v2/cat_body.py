"""Catalog category BODY: the continuous v2 body (head, hands, feet) + face plate, with the body-type / head-shape
morph targets and the `_vid` vertex ids the layer contract refers to. Writes public/parts/v2/body/.

  blender -b --factory-startup -P tools/blender/v2/cat_body.py -- [--out public/parts/v2]
Changing the body changes base.hash: every covering category (tops/bottoms/shoes/outer) must then be re-exported
(their coverBody ids are tied to it; a builder test checks the hashes match).
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

import contract as K  # noqa: E402
import common as C  # noqa: E402
import export_parts as X  # noqa: E402
import hands as HN  # noqa: E402
import normalmaps as NMP  # noqa: E402
import pipeline as PL  # noqa: E402
import rig as RG  # noqa: E402

PRESET = ("v2-chibi", "Chibi")


def build_body(base):
    """Body + face plate objects ready to export (keys on the body, plate weighted to Head)."""
    body = base.body_x
    for n, D in base.deltas.items():
        X.add_key(body, n, base.Pb + D)
    a = body.data.attributes.get("_vid") or body.data.attributes.new("_vid", "FLOAT", "POINT")
    a.data.foreach_set("value", np.arange(len(body.data.vertices), dtype=np.float32))   # layer contract ids
    if not os.environ.get("CB_FACE2D"):        # Q67 (rev10): 3D face meshes replace the atlas plate (CB_FACE2D = old)
        return body, face3d_objs(base, body)
    plate = face_overlay(base, body)
    X.attach(plate, base.arm)
    X.transfer_keys(plate, base.Pb, base.deltas, base.kd, src_index=X.src_index_of(plate, len(base.Pb)))
    a = plate.data.attributes.get("src_index")
    if a is not None:
        plate.data.attributes.remove(a)
    return body, plate


def conform_keys(o, base, N, lift):
    """Re-project each body-morph key of a skin decal onto the morphed skin SURFACE (+lift, along the morphed
    surface normal); only moves a vertex if it is behind/too close to the skin (never pulls it inwards)."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    ks = o.data.shape_keys
    if not ks:
        return
    F = [list(p.vertices) for p in base.body_x.data.polygons]
    nb = len(base.Pb)
    for kb in ks.key_blocks[1:]:
        if kb.name not in base.deltas:
            continue
        Pm = base.Pb + base.deltas[kb.name]
        Vb = [tuple(C.np_to_bl(p[None])[0]) for p in Pm[:nb]]
        bvh = BVHTree.FromPolygons(Vb, [f for f in F if max(f) < nb])
        co = np.zeros(len(kb.data) * 3)
        kb.data.foreach_get("co", co)
        Q = co.reshape(-1, 3)
        for i, q in enumerate(Q):
            loc, nrm, _, dist = bvh.find_nearest(Vector(q), 0.03)
            if loc is None:
                continue
            d = (Vector(q) - loc).dot(nrm)
            if d < lift:
                Q[i] = np.array(loc + nrm * lift)
        kb.data.foreach_set("co", Q.ravel())


def face3d_objs(base, body):
    """Q67: bead eyes, pill brows, mouth sheet + tongue (rigid on Head) with the body's keys transferred
    (head shapes / frames / types) + the ARKit keys; the body mesh gets jawOpen / cheekPuff / cheekSquint."""
    import body as B
    import face3d as F3
    f_head = B.group_sdf(base.parts["head"])
    mats = {}
    for reg, col, rough, coat in (("eye", "#1b2350", 0.08, 0.8), ("eye_hl", "#ffffff", 0.3, 0.0),
                                  ("blush", "#ee9a8e", 0.8, 0.0),
                                  ("brow", "#5a3a28", 0.62, 0.0),
                                  ("mouth", "#4a2026", 0.55, 0.0), ("tongue", "#e0838a", 0.5, 0.0)):
        m = C.material(reg, col, rough, coat=coat)          # may return an existing (stand-in) material: re-author
        bs = m.node_tree.nodes["Principled BSDF"]
        bs.inputs["Base Color"].default_value = (*C.hex_rgb(col), 1)
        bs.inputs["Roughness"].default_value = rough
        bs.inputs["Coat Weight"].default_value = coat
        if reg == "eye_hl":                                   # crisp catchlight: lit-independent white
            bs.inputs["Emission Color"].default_value = (1, 1, 1, 1)
            bs.inputs["Emission Strength"].default_value = 1.0
        mats[reg] = m
    me = body.data
    N = np.zeros(len(me.vertices) * 3)
    me.vertices.foreach_get("normal", N)
    N = C.np_from_bl(N.reshape(-1, 3))
    fd = F3.body_face_deltas(base.Pb, N, base.labels)
    for n, D in fd.items():
        X.add_key(body, n, base.Pb + D)
    objs = []
    for o, keys in F3.build_face(f_head, mats):
        RG.rigid(o, "Head", base.arm)
        X.transfer_keys(o, base.Pb, base.deltas, base.kd)
        if o.name == "mouth":                     # rev12: mouth sheet conforms to every morphed head (head_square lag)
            conform_keys(o, base, N, F3.MOUTH_LIFT)
        for n in F3.ARKIT:
            if n in keys:
                X.add_key(o, n, keys[n])
        objs.append(o)
    for sd, nm in ((1, "L"), (-1, "R")):          # Q67b blush: follows head/frame morphs + cheekPuff / cheekSquint
        V, Fc, UV = F3.build_blush(f_head, sd)
        o = C.mesh_obj("blush_" + nm, V, Fc, mats["blush"])
        uvl = o.data.uv_layers.new(name="UVMap")
        loops = np.zeros(len(o.data.loops), dtype=np.int64)
        o.data.loops.foreach_get("vertex_index", loops)
        uvl.data.foreach_set("uv", UV[loops].astype(np.float32).ravel())
        RG.rigid(o, "Head", base.arm)
        X.transfer_keys(o, base.Pb, {**base.deltas, **fd}, base.kd)
        objs.append(o)
    return objs


FACE_OFFSET = 0.0012   # overlay above the skin (m)


def face_overlay(base, body):
    """Face-atlas layer = the body's own curved head faces in the face region, lifted FACE_OFFSET along the skin
    normal (no flat plate): the atlas is projected front-planar onto the curved surface by the builder
    (facePlate side/centre), so eyes, brows and mouth sit ON the sphere. Ears/nose are left out (3D geometry).
    Same topology as the skin -> exact weights + morph keys via src_index."""
    import clothes as CL
    P = base.Pb
    me = body.data
    N = np.zeros(len(me.vertices) * 3)
    me.vertices.foreach_get("normal", N)
    N = C.np_from_bl(N.reshape(-1, 3))
    half = X.PLATE_SIDE / 2
    lab = np.array([lb.split("_")[0] for lb in base.labels])
    ok = (lab == "head") & (N[:, 2] > 0.35) & (P[:, 1] > X.PLATE_CY - half) & (P[:, 1] < 0.905) & \
        (np.abs(P[:, 0]) < half) & (P[:, 2] > 0.0)
    plate = CL.subset(body, ok, "face", base.mats["face"])
    idx = X.src_index_of(plate, len(P))
    C.set_verts3(plate, P[idx] + N[idx] * FACE_OFFSET)
    RG.set_weights(plate, RG.weight_matrix(body)[idx])
    return plate


def main():
    out_dir = os.path.abspath(PL.arg("--out", K.PARTS_DIR))
    base = PL.Base()
    body, plate = build_body(base)
    base.body.name = "src_body"
    body.name = body.data.name = "body"
    extra = plate if isinstance(plate, list) else [plate]
    for o in [body] + extra:
        o["cb_part"] = "body"
    # clay base (Q53b): fine pores / fingerprint smudges, very low strength, relief only
    NMP.bake_normal_map(body, NMP.NM(lambda P, N: NMP.pores(P), size=1024, max_tilt=0.18), name="v2-chibi_body")
    tris = X.tris([body] + extra)
    if tris > K.BUDGET["body"] and not os.environ.get("CB_NOBUDGET"):      # CB_NOBUDGET: look-dev exports only
        raise RuntimeError(f"body: {tris} > budget {K.BUDGET['body']}")
    X.export_glb(os.path.join(out_dir, "body", PRESET[0] + ".glb"), [body] + extra, base.arm)
    entry = {"id": PRESET[0], "label": PRESET[1], "file": PRESET[0] + ".glb", "triangles": tris,
             "facePlate": {"side": X.PLATE_SIDE, "center": [0.0, X.PLATE_CY]}}
    K.write_fragment("body", [entry], out_dir, bodyHash=base.hash, morphs={"body": K.BODY_TYPES, "head": K.HEAD_SHAPES,
                                                                              "frame": K.BODY_FRAMES})
    HN.write_gestures()     # finger data the builder mirrors (src/hands/gestures.data.ts, src/rig/fingers.ts)
    HN.write_rig()
    PL.log("body exported:", tris, "tris, hash", base.hash)
    os.makedirs("/tmp/cb-cat/blend", exist_ok=True)
    import bpy
    bpy.ops.wm.save_as_mainfile(filepath="/tmp/cb-cat/blend/body.blend")


if __name__ == "__main__":
    main()
