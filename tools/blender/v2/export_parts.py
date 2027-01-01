"""STABLE export helpers shared by the catalog pipeline (pipeline.py / cat_<category>.py):
baking (modifiers applied, shape keys + weights kept), boundary-protected decimation, body morph-target
displacement fields (body types / head shapes) and their transfer to parts, layer cover masks, the face plate
and the GLB writer. Orchestration lives in pipeline.py; this module has no top-level side effects."""
import json
import os

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.kdtree import KDTree

import accessories as A
import body as B
import clothes as CL
import common as C
import hair as H
import rig as RG

from contract import BODY_TYPES, HEAD_SHAPES  # noqa: E402
MIN_DELTA = 2e-4   # keys whose max displacement is below this are not exported for that mesh

# ------------------------------------------------------------------------------------------------ baking ----


def bake(obj, name):
    """Apply every modifier except Armature, keeping shape keys + vertex groups. Returns a new object."""
    keys = obj.data.shape_keys.key_blocks[1:] if obj.data.shape_keys else []
    arms = [m for m in obj.modifiers if m.type == "ARMATURE"]
    for m in arms:
        m.show_viewport = False
    for kb in keys:
        kb.value = 0.0
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    ev = obj.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
    shapes = {}
    for kb in keys:
        kb.value = 1.0
        dg.update()
        tmp = obj.evaluated_get(dg).to_mesh()
        co = np.zeros(len(tmp.vertices) * 3)
        tmp.vertices.foreach_get("co", co)
        obj.evaluated_get(dg).to_mesh_clear()
        kb.value = 0.0
        shapes[kb.name] = co
    for m in arms:
        m.show_viewport = True
    dg.update()
    if me.shape_keys:
        pass
    new = C.link(bpy.data.objects.new(name, me))
    new.matrix_world = obj.matrix_world.copy()
    for g in obj.vertex_groups:
        new.vertex_groups.new(name=g.name)
    for k, co in shapes.items():
        if len(co) != len(me.vertices) * 3:
            raise RuntimeError(f"bake {obj.name}: key {k} topology mismatch")
        if not new.data.shape_keys:
            new.shape_key_add(name="Basis", from_mix=False)
        sk = new.shape_key_add(name=k, from_mix=False)
        sk.data.foreach_set("co", co)
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    return new


def decimate(obj, ratio):
    """Collapse-decimate a baked mesh (weights are interpolated). Drops shape keys + src_index: re-add after."""
    if obj.data.shape_keys:
        obj.shape_key_clear()
    a = obj.data.attributes.get("src_index")
    if a is not None:
        obj.data.attributes.remove(a)
    # protect open boundaries (+2 rings): collapse cost grows with the vertex-group weight
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    ring = {v.index for e in bm.edges if e.is_boundary for v in e.verts}
    bm.verts.ensure_lookup_table()
    for _ in range(2):
        ring |= {w.index for i in list(ring) for e in bm.verts[i].link_edges for w in e.verts}
    # colour-panel edges (material changes) stay put: clean straight region boundaries survive the collapse
    ring |= {v.index for e in bm.edges if len({f.material_index for f in e.link_faces}) > 1 for v in e.verts}
    bm.free()
    m = obj.modifiers.new("dec", "DECIMATE")
    m.ratio = ratio
    m.use_collapse_triangulate = False
    if ring:
        g = obj.vertex_groups.new(name="_dec_keep")
        g.add(sorted(ring), 1.0, "REPLACE")
        m.vertex_group = g.name
        m.vertex_group_factor = 1000.0
    with bpy.context.temp_override(object=obj, active_object=obj):
        bpy.ops.object.modifier_apply(modifier=m.name)
    g = obj.vertex_groups.get("_dec_keep")
    if g is not None:
        obj.vertex_groups.remove(g)


LOCK_CLEAR = 0.0015   # hair locks keep at least this much from the head surface after decimation


def smooth_boundary(obj, iters=10, lam=0.5):
    """Remove the stair-step of a face-subset edge (hair cap hairline): 1D Laplacian along open boundary loops."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    nb = {}
    for e in bm.edges:
        if e.is_boundary:
            a, b = e.verts
            nb.setdefault(a.index, []).append(b.index)
            nb.setdefault(b.index, []).append(a.index)
    bm.free()
    co = np.zeros(len(obj.data.vertices) * 3)
    obj.data.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    ids = [i for i, n in nb.items() if len(n) == 2]
    for _ in range(iters):
        new = co.copy()
        for i in ids:
            a, b = nb[i]
            new[i] = co[i] + lam * ((co[a] + co[b]) / 2 - co[i])
        co = new
    obj.data.vertices.foreach_set("co", co.ravel())
    obj.data.update()
    return len(ids)


def attach(obj, arm):
    obj.parent = arm
    obj.matrix_parent_inverse.identity()
    m = obj.modifiers.new("Armature", "ARMATURE")
    m.object = arm


def join(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs, object=objs[0]):
        bpy.ops.object.join()
    objs[0].name = name
    objs[0].data.name = name
    return objs[0]


def verts(obj):
    return C.get_verts3(obj)


def add_key(obj, name, P3):
    if not obj.data.shape_keys:
        obj.shape_key_add(name="Basis", from_mix=False)
    sk = obj.shape_key_add(name=name, from_mix=False)
    sk.value = 0.0
    sk.data.foreach_set("co", C.np_to_bl(P3).ravel())


# ------------------------------------------------------------------------------------------- shape keys ----

def bone(b):
    return np.asarray(C.bone_pos(b), float)


LIMB_SEG = {"LeftArm": "LeftForeArm", "LeftForeArm": "LeftHand", "RightArm": "RightForeArm",
            "RightForeArm": "RightHand", "LeftUpLeg": "LeftLeg", "LeftLeg": "LeftFoot",
            "RightUpLeg": "RightLeg", "RightLeg": "RightFoot", "LeftShoulder": "LeftArm",
            "RightShoulder": "RightArm"}
TORSO = ["Hips", "Spine", "Spine1", "Spine2", "Neck"]

# per type: torso (kx, kz) per bone, limb radial factor per bone (L/R mirrored), front bulges (y, sigma, amp)
TYPE_SPEC = {
    "slender": dict(torso={"Hips": (0.9, 0.88), "Spine": (0.86, 0.84), "Spine1": (0.86, 0.85),
                           "Spine2": (0.88, 0.87), "Neck": (0.92, 0.92)},
                    limb={"Shoulder": 0.9, "Arm": 0.84, "ForeArm": 0.86, "UpLeg": 0.86, "Leg": 0.88},
                    bulge=[]),
    "muscular": dict(torso={"Hips": (1.0, 1.0), "Spine": (0.98, 1.0), "Spine1": (1.06, 1.05),
                            "Spine2": (1.14, 1.1), "Neck": (1.12, 1.1)},
                     limb={"Shoulder": 1.22, "Arm": 1.24, "ForeArm": 1.13, "UpLeg": 1.08, "Leg": 1.07},
                     bulge=[(0.515, 0.035, 0.12)]),
    "chubby": dict(torso={"Hips": (1.14, 1.16), "Spine": (1.16, 1.2), "Spine1": (1.14, 1.18),
                          "Spine2": (1.08, 1.1), "Neck": (1.12, 1.12)},
                   limb={"Shoulder": 1.1, "Arm": 1.17, "ForeArm": 1.1, "UpLeg": 1.15, "Leg": 1.08},
                   bulge=[(0.40, 0.07, 0.24)]),
    "toddler": dict(torso={"Hips": (1.05, 1.1), "Spine": (1.04, 1.12), "Spine1": (1.0, 1.08),
                           "Spine2": (0.95, 1.0), "Neck": (0.95, 0.95)},
                    limb={"Shoulder": 0.96, "Arm": 1.08, "ForeArm": 1.07, "UpLeg": 1.1, "Leg": 1.06},
                    bulge=[(0.39, 0.06, 0.22)]),
}


def seg_radial(P, a, b):
    ab = b - a
    t = np.clip(((P - a) @ ab) / max(ab @ ab, 1e-12), 0, 1)
    return P - (a + t[:, None] * ab)


TYPE_SPEC2 = dict(TYPE_SPEC)
TYPE_SPEC2["muscular"] = dict(torso={"Hips": (0.95, 1.0), "Spine": (0.92, 0.98), "Spine1": (1.22, 1.10),
                                   "Spine2": (1.46, 1.20), "Neck": (1.28, 1.18)},     # stronger V taper (t1p)
                              limb={"Shoulder": 1.60, "Arm": 1.55, "ForeArm": 1.30, "UpLeg": 1.15, "Leg": 1.12},
                              bulge=[])
TYPE_SPEC2["slender"] = dict(TYPE_SPEC["slender"])
TYPE_SPEC2["chubby"] = dict(torso={"Hips": (1.16, 1.18), "Spine": (1.2, 1.28), "Spine1": (1.16, 1.22),
                                 "Spine2": (1.08, 1.12), "Neck": (1.14, 1.14)},
                            limb={"Shoulder": 1.1, "Arm": 1.2, "ForeArm": 1.12, "UpLeg": 1.18, "Leg": 1.1},
                            bulge=[(0.39, 0.075, 0.34)])


def body_type_delta(P, W, kind):
    spec = (TYPE_SPEC2 if MORPH2 else TYPE_SPEC)[kind]
    D = np.zeros_like(P)
    for b, (kx, kz) in spec["torso"].items():
        w = W[:, RG.BONES.index(b)]
        r = np.stack([P[:, 0], np.zeros(len(P)), P[:, 2]], 1)
        f = np.stack([np.full(len(P), kx - 1), np.zeros(len(P)), np.full(len(P), kz - 1)], 1)
        D += w[:, None] * f * r
    for side in ("Left", "Right"):
        for part, k in spec["limb"].items():
            b = side + part
            w = W[:, RG.BONES.index(b)]
            D += w[:, None] * (k - 1) * seg_radial(P, bone(b), bone(LIMB_SEG[b]))
    torso_w = sum(W[:, RG.BONES.index(b)] for b in ("Hips", "Spine", "Spine1", "Spine2"))
    for y0, sig, amp in spec["bulge"]:
        g = np.exp(-((P[:, 1] - y0) / sig) ** 2) * torso_w
        front = np.clip(P[:, 2] / 0.09, 0, 1) ** 1.5          # only the front half, strongest at the centre
        side_fall = np.exp(-(P[:, 0] / 0.11) ** 2)
        D[:, 2] += amp * 0.09 * g * front * side_fall
    if MORPH2 and kind == "muscular":
        # chibi muscular: shoulders pushed out (V taper to the waist) + a flat pec plane in side view
        x, y, z = P[:, 0], P[:, 1], P[:, 2]
        ax, sx = np.abs(x), np.sign(x)
        tw = sum(W[:, RG.BONES.index(bn)] for bn in ("Spine1", "Spine2", "LeftShoulder", "RightShoulder",
                                                    "LeftArm", "RightArm"))
        cap = np.exp(-((y - 0.555) / 0.05) ** 2) * np.clip((ax - 0.04) / 0.05, 0, 1)
        D[:, 0] += sx * 0.024 * cap * np.clip(tw, 0, 1)
        D[:, 1] += 0.004 * cap * np.clip((ax - 0.07) / 0.04, 0, 1) * np.clip(tw, 0, 1)
        chest = np.exp(-((y - 0.50) / 0.035) ** 4) * np.exp(-(x / 0.09) ** 4) * np.clip(z / 0.04, 0, 1)
        D[:, 2] += 0.016 * chest * np.clip(tw, 0, 1)
    return D


def _wsum(W, names):
    return sum(W[:, RG.BONES.index(b)] for b in names)


def body_frame_delta(P, W, kind):
    """Q58 body frame (basis = male: broad square shoulders, straight torso, narrow hips). `female`: narrower
    rounder shoulders, soft waist, wider hips, subtle chibi bust, slightly slimmer limbs. Same skeleton, so the
    shoulder/hip changes are surface-only (a few mm) and limbs only thin radially."""
    assert kind == "female", kind
    D = np.zeros_like(P)
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    ax = np.abs(x)
    sx = np.sign(x)
    torso = _wsum(W, ("Hips", "Spine", "Spine1", "Spine2", "Neck", "LeftShoulder", "RightShoulder"))
    arms = _wsum(W, ("LeftArm", "RightArm"))
    # shoulders: pull the shoulder cap in and round it down (fades out along the upper arm)
    cap = np.exp(-((y - 0.555) / 0.045) ** 2) * np.clip((ax - 0.035) / 0.05, 0, 1) * np.exp(-((ax - 0.10) / 0.06) ** 2)
    D[:, 0] += -sx * 0.028 * cap * np.clip(torso + arms, 0, 1)
    D[:, 1] += -0.012 * cap * np.clip((ax - 0.06) / 0.04, 0, 1)
    # waist in, hips out (torso only, x scaling by height)
    kx = -0.17 * np.exp(-((y - 0.43) / 0.040) ** 2) + 0.21 * np.exp(-((y - 0.30) / 0.048) ** 2)
    D[:, 0] += x * kx * torso
    # hips continue into the top of the thighs
    legs_top = _wsum(W, ("LeftUpLeg", "RightUpLeg")) * np.exp(-((y - 0.28) / 0.04) ** 2)
    D[:, 0] += sx * 0.018 * legs_top * np.clip((ax - 0.03) / 0.04, 0, 1)
    D[:, 2] += -0.004 * legs_top * (z < 0)       # a touch rounder seat line stays inside the shell offsets
    # subtle chibi bust: two soft bumps on the upper chest front
    for s in (1, -1):
        g = np.exp(-(((x - s * 0.050) / 0.032) ** 2 + ((y - 0.485) / 0.028) ** 2)) * np.clip(z / 0.03, 0, 1)
        D[:, 2] += 0.018 * g * torso
        D[:, 1] += -0.002 * g * torso
    # slightly slimmer limbs (radial, about the bone segments)
    for side in ("Left", "Right"):
        for part, k in (("Arm", 0.93), ("ForeArm", 0.94), ("UpLeg", 0.96), ("Leg", 0.95)):
            b = side + part
            w = W[:, RG.BONES.index(b)]
            if part == "Arm":   # the shoulder cap is handled above
                w = w * (1 - cap)
            D += w[:, None] * (k - 1) * seg_radial(P, bone(b), bone(LIMB_SEG[b]))
    # slightly slimmer neck
    neck = W[:, RG.BONES.index("Neck")]
    D[:, 0] += x * -0.06 * neck
    D[:, 2] += z * -0.04 * neck * (y < 0.66)
    return D


HEAD_R = np.array(B.HEAD_SPHERE[1])   # round chibi head radii (morphs are relative to it)


MORPH2 = True   # stronger Q47 morphs (m8 muscular, head shapes m3) - LIVE since body rev11 (t1p GO)


def head_shape_delta2(P, W, kind):
    """Stronger head shapes matching the body-sheet HEAD row (relative to the round chibi head)."""
    c = B.HEAD_C
    Q = P - c
    U = Q / HEAD_R
    ux, uy, uz = U[:, 0], U[:, 1], U[:, 2]
    D = np.zeros_like(P)
    if kind == "oval":            # clearly long egg: taller crown, longer chin, narrower
        D[:, 0] = Q[:, 0] * -0.17
        D[:, 2] = Q[:, 2] * -0.07
        D[:, 1] = Q[:, 1] * np.where(uy > 0, 0.12, 0.10) - 0.016 * np.clip(-uy, 0, 1.3) ** 2
    elif kind == "chubby":        # full low cheeks / jowls, slightly wider face
        low = np.clip(0.4 - uy, 0, 1.4)
        cheek = np.exp(-((uy + 0.35) / 0.35) ** 2) * np.clip(uz + 0.3, 0, 1)
        D[:, 0] = Q[:, 0] * (0.05 + 0.16 * low + 0.10 * cheek)
        D[:, 2] = Q[:, 2] * (0.03 + 0.08 * low) + 0.010 * cheek * (uz > 0)
        D[:, 1] = -0.008 * low
    elif kind == "square":        # soft box: push towards a rounded superellipsoid (p=4)
        n4 = (np.abs(ux) ** 4 + np.abs(uy) ** 4 + np.abs(uz) ** 4) ** 0.25
        n2 = np.sqrt(ux * ux + uy * uy + uz * uz)
        k = n2 / np.maximum(n4, 1e-6) - 1                      # 0 on the axes, ~0.32 at the corners
        D = Q * (0.85 * k)[:, None]
        D[:, 1] += Q[:, 1] * -0.04
    elif kind == "heart":         # wide temples, cheeks taper to a pointed chin
        top = np.clip(uy + 0.2, 0, 1)
        bot = np.clip(-uy + 0.05, 0, 1.3)
        D[:, 0] = Q[:, 0] * (0.12 * top - 0.45 * bot ** 1.2)
        D[:, 2] = Q[:, 2] * (-0.10 * bot ** 1.2)
        chin = np.clip(-uy - 0.35, 0, 1) * np.exp(-(ux / 0.3) ** 2) * np.clip(uz + 0.3, 0, 1)
        D[:, 1] += -0.036 * chin
        D[:, 2] += 0.012 * chin
    elif kind == "toddler":       # big round cranium + forehead, small low face with chubby cheeks
        t = np.clip((uy + 0.35) / 0.7, 0, 1)
        t = t * t * (3 - 2 * t)
        f = np.stack([t * 0.12 + (1 - t) * -0.02, t * 0.11 + (1 - t) * -0.24, t * 0.11 + (1 - t) * 0.0], 1)
        D = Q * f
        cheek = np.exp(-((uy + 0.4) / 0.25) ** 2) * np.clip(uz, 0, 1) * np.clip(np.abs(ux) * 2.0, 0, 1)
        D[:, 0] += np.sign(ux) * 0.016 * cheek
        D[:, 2] += 0.012 * cheek
    return D * W[:, RG.BONES.index("Head")][:, None]


def head_shape_delta(P, W, kind):
    if MORPH2:
        return head_shape_delta2(P, W, kind)
    c = B.HEAD_C
    Q = P - c
    U = Q / HEAD_R
    ux, uy, uz = U[:, 0], U[:, 1], U[:, 2]
    D = np.zeros_like(P)
    if kind == "oval":
        D[:, 0] = Q[:, 0] * -0.07
        D[:, 2] = Q[:, 2] * -0.03
        D[:, 1] = Q[:, 1] * 0.05 - 0.014 * np.clip(-uy, 0, 1.3) ** 2      # longer, slimmer, chin down
    elif kind == "chubby":
        low = np.clip(0.35 - uy, 0, 1.4)
        D[:, 0] = Q[:, 0] * (0.03 + 0.11 * low)
        D[:, 2] = Q[:, 2] * (0.02 + 0.05 * low)
        D[:, 1] = -0.006 * low
    elif kind == "square":
        a = 0.17
        D[:, 0] = Q[:, 0] * a * np.clip(uy * uy, 0, 1.2)
        D[:, 1] = Q[:, 1] * a * 0.8 * np.clip(ux * ux, 0, 1.2)
        D[:, 2] = Q[:, 2] * a * 0.5 * np.clip(ux * ux, 0, 1.2)
        D[:, 0] += Q[:, 0] * a * 0.5 * np.clip(uz * uz, 0, 1.2) * (uy < 0.2)
    elif kind == "heart":
        top = np.clip(uy + 0.2, 0, 1)
        bot = np.clip(-uy, 0, 1.3)
        D[:, 0] = Q[:, 0] * (0.07 * top - 0.17 * bot ** 1.5)
        D[:, 2] = Q[:, 2] * (-0.05 * bot ** 1.5)
        D[:, 1] = -0.012 * np.clip(-uy - 0.35, 0, 1) * (1 - np.clip(np.abs(ux) * 1.6, 0, 1))
    elif kind == "toddler":
        t = np.clip((uy + 0.45) / 0.65, 0, 1)
        t = t * t * (3 - 2 * t)
        f = np.stack([t * 0.05 + (1 - t) * -0.04, t * 0.05 + (1 - t) * -0.11, t * 0.04 + (1 - t) * 0.0], 1)
        D = Q * f
    return D * W[:, RG.BONES.index("Head")][:, None]


# ------------------------------------------------------------------------------------- key transfer ----

def kd_of(P):
    kd = KDTree(len(P))
    for i, p in enumerate(P):
        kd.insert(Vector(p), i)
    kd.balance()
    return kd


def transfer_keys(dst, P_body, deltas, kd, k=6, src_index=None):
    P = verts(dst)
    carried = {n: dst.data.attributes.get("cbd_" + n) for n in deltas}
    if all(a is not None and a.domain == "POINT" for a in carried.values()):
        # per-vertex deltas carried as attributes (set before a topology edit; interpolated along cut edges)
        out = {}
        for n, a in carried.items():
            D = np.zeros(len(P) * 3)
            a.data.foreach_get("vector", D)
            out[n] = D.reshape(-1, 3)
        for n in list(carried):
            dst.data.attributes.remove(dst.data.attributes["cbd_" + n])
    elif src_index is not None:
        idx = src_index
        out = {n: D[idx] for n, D in deltas.items()}
    else:
        out = {n: np.zeros_like(P) for n in deltas}
        for i, p in enumerate(P):
            hits = kd.find_n(Vector(p), k)
            d0 = hits[0][2]
            acc = 0.0
            for _, j, d in hits:
                w = 1.0 / (d - d0 + 0.004) ** 2
                for n, D in deltas.items():
                    out[n][i] += w * D[j]
                acc += w
            for n in out:
                out[n][i] /= acc
    for n, D in out.items():
        # body-frame keys are always kept: every covering layer must carry them (builder drives them per frame)
        if np.abs(D).max() >= MIN_DELTA or n.startswith("frame_"):
            add_key(dst, n, P + D)


def src_index_of(obj, n_body):
    a = obj.data.attributes.get("src_index")
    if a is None or a.domain != "POINT":
        return None
    idx = np.zeros(len(obj.data.vertices), dtype=np.int64)
    a.data.foreach_get("value", idx)
    return idx if len(idx) and idx.max() < n_body and idx.min() >= 0 else None


# ---------------------------------------------------------------------------------------------- cover ----

def cover_mask(inner, outers, erode, keep=None, max_dist=0.045):
    bvh = CL.rest_bvh(outers, solid=True)
    me = inner.data
    n = len(me.vertices)
    cov = np.zeros(n, bool)
    for v in me.vertices:
        hit = bvh.ray_cast(v.co + v.normal * 0.0005, v.normal, max_dist)
        cov[v.index] = hit[0] is not None
    if keep is not None:
        cov &= ~keep
    E = C.edges_np(inner)
    for _ in range(erode):
        bad = np.zeros(n, bool)
        np.logical_or.at(bad, E[:, 0], ~cov[E[:, 1]])
        np.logical_or.at(bad, E[:, 1], ~cov[E[:, 0]])
        cov &= ~bad
    return cov


def set_cover(obj, bits):
    a = obj.data.attributes.get("_cover") or obj.data.attributes.new("_cover", "FLOAT", "POINT")
    a.data.foreach_set("value", bits.astype(np.float32))


# ------------------------------------------------------------------------------------------ face plate ----

PLATE_SIDE, PLATE_CY = 0.33, 0.759


def face_plate(f_head, mat, side=PLATE_SIDE, cy=PLATE_CY, res=17):
    """Square face-atlas plate conforming to the head front (1.5 mm out). Eyes of the atlas land at x=+-0.066,
    y=0.762 and the mouth at y=0.688 (src/face/features.ts layout). UVs are planar (computed by the builder)."""
    xs = np.linspace(-side / 2, side / 2, res + 1)
    ys = np.linspace(cy - side / 2, cy + side / 2, res + 1)
    V, ok = [], []
    for y in ys:
        for x in xs:
            d = np.array([x, y - B.HEAD_C[1], 0.16])
            p, n = B.head_surface(f_head, d)
            V.append(p + n * 0.0015)
            ok.append(n[2] > 0.28 and 0.64 < p[1] < 0.905)
    V = np.array(V)
    F = []
    W = res + 1
    for j in range(res):
        for i in range(res):
            q = [j * W + i, j * W + i + 1, (j + 1) * W + i + 1, (j + 1) * W + i]
            if all(ok[k] for k in q):
                F.append(q)
    used = sorted({k for f in F for k in f})
    remap = {k: i for i, k in enumerate(used)}
    obj = C.mesh_obj("face", V[used], [[remap[k] for k in f] for f in F], mat)
    return obj


# ---------------------------------------------------------------------------------------------- export ----

def export_glb(path, objs, arm):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs + [arm]:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = arm
    kw = dict(filepath=path, export_format="GLB", use_selection=True, export_apply=False, export_yup=True,
              export_skins=True, export_animations=False, export_morph=True, export_morph_normal=True,
              export_extras=True, export_attributes=True, export_vertex_color="NONE",
              export_image_format="WEBP", export_image_quality=92, export_tangents=False)
    bpy.ops.export_scene.gltf(**kw)


def tris(objs):
    return sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs)
