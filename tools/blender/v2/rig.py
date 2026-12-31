"""v2 armature: Mixamo-sanitised bones at rig.json rest positions, heat weights + smoothing,
weight data transfer to layers, and posing from poses.json (three-space local quaternions)."""
import json
import os

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.kdtree import KDTree

import common as C
import hands as HN

BONES = ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head",
         "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand",
         "RightShoulder", "RightArm", "RightForeArm", "RightHand",
         "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase",
         "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase"]
BODY_BONES = list(BONES)
FINGER_REST = HN.all_bones()                      # finger bones: {name: (head, tail)} three space
BONES = BONES + list(FINGER_REST.keys())
PARENT = {b: C.RIG["bones"][b]["parent"] for b in BODY_BONES}
PARENT.update({b: HN.parent_of(b) for b in FINGER_REST})
NAME = {b: C.RIG["bones"][b]["name"] for b in BODY_BONES}
NAME.update({b: "mixamorig" + b for b in FINGER_REST})


def rest_pos(b):
    return FINGER_REST[b][0] if b in FINGER_REST else C.bone_pos(b)
CHILD = {"Hips": "Spine", "Spine": "Spine1", "Spine1": "Spine2", "Spine2": "Neck", "Neck": "Head",
         "LeftShoulder": "LeftArm", "LeftArm": "LeftForeArm", "LeftForeArm": "LeftHand",
         "RightShoulder": "RightArm", "RightArm": "RightForeArm", "RightForeArm": "RightHand",
         "LeftUpLeg": "LeftLeg", "LeftLeg": "LeftFoot", "LeftFoot": "LeftToeBase",
         "RightUpLeg": "RightLeg", "RightLeg": "RightFoot", "RightFoot": "RightToeBase"}
LEAF_TAIL = {"Head": (0, 0.95, 0), "LeftHand": (0.322, 0.5575, 0), "RightHand": (-0.322, 0.5575, 0),
             "LeftToeBase": (0.068, 0.02, 0.12), "RightToeBase": (-0.068, 0.02, 0.12)}
# three -> blender change of basis
K = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
KI = K.inverted()


def build_armature():
    ad = bpy.data.armatures.new("Armature")
    arm = C.link(bpy.data.objects.new("Armature", ad))
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    for b in BONES:
        eb = ad.edit_bones.new(NAME[b])
        if b in FINGER_REST:
            eb.head = C.to_bl(FINGER_REST[b][0])
            eb.tail = C.to_bl(FINGER_REST[b][1])
            eb.roll = 0
            continue
        eb.head = C.to_bl(C.bone_pos(b))
        tail = C.bone_pos(CHILD[b]) if b in CHILD else np.array(LEAF_TAIL[b])
        if b in ("LeftShoulder", "RightShoulder", "Hips") or np.linalg.norm(tail - C.bone_pos(b)) < 0.01:
            tail = C.bone_pos(b) + (tail - C.bone_pos(b)) / max(np.linalg.norm(tail - C.bone_pos(b)), 1e-6) * 0.05
        eb.tail = C.to_bl(tail)
        eb.roll = 0
    for b in BONES:
        if PARENT[b]:
            ad.edit_bones[NAME[b]].parent = ad.edit_bones[NAME[PARENT[b]]]
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm


def heat_weights(body, arm):
    bpy.ops.object.select_all(action="DESELECT")
    body.select_set(True)
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    missing = [NAME[b] for b in BONES if NAME[b] not in body.vertex_groups]
    return missing


def weight_matrix(obj):
    names = [NAME[b] for b in BONES]
    W = np.zeros((len(obj.data.vertices), len(names)))
    gi = {g.index: names.index(g.name) for g in obj.vertex_groups if g.name in names}
    for v in obj.data.vertices:
        for g in v.groups:
            if g.group in gi:
                W[v.index, gi[g.group]] = g.weight
    return W


def set_weights(obj, W, limit=4):
    names = [NAME[b] for b in BONES]
    for g in list(obj.vertex_groups):
        obj.vertex_groups.remove(g)
    groups = [obj.vertex_groups.new(name=n) for n in names]
    W = W.copy()
    if limit:
        idx = np.argsort(-W, axis=1)[:, limit:]
        np.put_along_axis(W, idx, 0, axis=1)
    s = W.sum(1, keepdims=True)
    W = np.where(s > 0, W / np.maximum(s, 1e-9), 0)
    for j, g in enumerate(groups):
        nz = np.nonzero(W[:, j] > 1e-4)[0]
        for i in nz:
            g.add([int(i)], float(W[i, j]), "REPLACE")


def smooth_weights(obj, iters=6, lam=0.5):
    """Laplacian smoothing of all bone weights over mesh edges, then normalise + limit 4."""
    W = weight_matrix(obj)
    E = C.edges_np(obj)
    empty = W.sum(1) == 0
    for _ in range(iters):
        avg, _ = C.neighbors_avg(W, E)
        W = W + lam * (avg - W)
    W[empty] = 0
    set_weights(obj, W)
    return W


THUMB_RAMP = 0.014   # (tried 0.026 for rev10: no visible effect, the ring was the coarse/fine mesh transition)


def smooth_thumb_root(obj, iters=3, lam=0.5):
    """Thumb root weights (P0 hand tear): heat weights let Thumb1 grab back-of-hand skin behind the thumb root,
    which then swings through the palm when the thumb curls (relaxed/fist) and opens a flap. Thumb influence is
    faded by the position along the thumb axis (0 behind the root -> full past it), the rest goes to Hand; then a
    short local smoothing pass."""
    W = weight_matrix(obj)
    E = C.edges_np(obj)
    P = C.get_verts3(obj)
    sel = np.zeros(len(P), bool)
    for side in ("Left", "Right"):
        h0 = np.asarray(FINGER_REST[side + "HandThumb1"][0], float)
        h1 = np.asarray(FINGER_REST[side + "HandThumb1"][1], float)
        d = (h1 - h0) / np.linalg.norm(h1 - h0)
        t = (P - h0) @ d
        f = np.clip((t + 0.002) / THUMB_RAMP, 0, 1)
        f = f * f * (3 - 2 * f)
        near = (np.linalg.norm(P - h0, axis=1) < 0.03 + max(THUMB_RAMP - 0.014, 0)) & (t < THUMB_RAMP - 0.002)
        ti = [BONES.index(side + "HandThumb" + k) for k in "123"]
        hi = BONES.index(side + "Hand")
        for j in ti:
            moved = W[near, j] * (1 - f[near])
            W[near, j] -= moved
            W[near, hi] += moved
        sel |= near
    set_weights(obj, W)      # no extra smoothing: blurring thumb weights shears the thumb into a box when posed
    return W


def rigid(obj, bone, arm):
    set_weights(obj, np.tile(np.eye(len(BONES))[BONES.index(bone)], (len(obj.data.vertices), 1)))
    attach(obj, arm)


def transfer(obj, src, arm, k=6):
    """Weight data transfer src(body) -> obj: inverse-distance blend of the k nearest body vertices."""
    Ws = weight_matrix(src)
    sa = obj.data.attributes.get("src_index")
    if sa is not None and len(Ws) > 0:
        idx = np.zeros(len(obj.data.vertices), dtype=np.int32)
        sa.data.foreach_get("value", idx)
        if idx.max() < len(Ws):
            set_weights(obj, Ws[idx])
            attach(obj, arm)
            return
    Ps = C.get_verts3(src)
    kd = KDTree(len(Ps))
    for i, p in enumerate(Ps):
        kd.insert(Vector(p), i)
    kd.balance()
    P = C.get_verts3(obj)
    W = np.zeros((len(P), len(BONES)))
    for i, p in enumerate(P):
        hits = kd.find_n(Vector(p), k)
        d0 = hits[0][2]
        acc = 0
        for _, j, d in hits:
            w = 1.0 / (d - d0 + 0.004) ** 2
            W[i] += w * Ws[j]
            acc += w
        W[i] /= acc
    set_weights(obj, W)
    attach(obj, arm)


def attach(obj, arm):
    obj.parent = arm
    m = obj.modifiers.get("Armature") or obj.modifiers.new("Armature", "ARMATURE")
    m.object = arm
    order_modifiers(obj)


def order_modifiers(obj):
    """Armature last: subdivision/solidify evaluate on the rest shape, then skinning (what the glTF exporter does)."""
    names = [m.name for m in obj.modifiers]
    arm = [m.name for m in obj.modifiers if m.type == "ARMATURE"]
    if arm and names[-1] != arm[0]:
        with bpy.context.temp_override(object=obj, active_object=obj):
            bpy.ops.object.modifier_move_to_index(modifier=arm[0], index=len(names) - 1)


# ----------------------------------------------------------------- poses ----

def load_poses():
    with open(os.path.join(C.HERE, "poses.json")) as f:
        return json.load(f)["poses"]


def apply_pose(arm, frame):
    """frame = {bone: {q:[x,y,z,w], p?:[x,y,z]}} in three local space (rest rotation identity)."""
    W = {}
    for b in BONES:
        d = frame.get(b, {}) if frame else {}
        q = d.get("q", [0, 0, 0, 1])
        R = Quaternion((q[3], q[0], q[1], q[2])).to_matrix().to_4x4()
        rest = Vector(rest_pos(b))
        if PARENT[b] is None:
            pos = Vector(d["p"]) if "p" in d else rest
            W[b] = Matrix.Translation(pos) @ R
        else:
            W[b] = W[PARENT[b]] @ Matrix.Translation(rest - Vector(rest_pos(PARENT[b]))) @ R
    for b in BONES:
        Dthree = W[b] @ Matrix.Translation(-Vector(rest_pos(b)))
        Dbl = K @ Dthree @ KI
        pb = arm.pose.bones[NAME[b]]
        pb.matrix = Dbl @ arm.data.bones[NAME[b]].matrix_local
        bpy.context.view_layer.update()


def euler_frame(spec):
    """{bone: (x,y,z) degrees, three.js 'XYZ' euler (R = Rx Ry Rz)} -> frame."""
    import math
    out = {}
    for b, e in spec.items():
        x, y, z = (math.radians(a) for a in e)
        R = Matrix.Rotation(x, 3, "X") @ Matrix.Rotation(y, 3, "Y") @ Matrix.Rotation(z, 3, "Z")
        q = R.to_quaternion()
        out[b] = {"q": [q.x, q.y, q.z, q.w]}
    return out
