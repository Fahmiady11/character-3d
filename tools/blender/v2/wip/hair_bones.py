"""Q74/Q79 hair bones (docs/ARCHITECTURE.md 'Hair bones'): extra joints Hair_TailL/R_01..03, Hair_Pony_01..03 parented
to mixamorigHead in the hair export's armature, and tail skinning (scalp + ties 100 % Head, grading onto the chain
towards the tip, <= 4 influences, sum 1).
"""
import bpy
import numpy as np

import common as C
import rig as RG

HEAD = RG.NAME["Head"]


def add_chain(arm, name, joints):
    """joints: 3 points (three space) from the tie down the lock -> bones name_01.._03 (Head -> _01 -> _02 -> _03)."""
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    ad = arm.data
    parent = ad.edit_bones[HEAD]
    J = [np.asarray(j, float) for j in joints]
    tip = J[-1] + (J[-1] - J[-2])
    for k in range(len(J)):
        bn = f"{name}_{k + 1:02d}"
        eb = ad.edit_bones.get(bn) or ad.edit_bones.new(bn)
        eb.head = C.to_bl(J[k])
        eb.tail = C.to_bl(J[k + 1] if k + 1 < len(J) else tip)
        eb.roll = 0
        eb.parent = parent
        eb.use_connect = False
        parent = eb
    bpy.ops.object.mode_set(mode="OBJECT")


def chain_joints(path):
    """3 joints along a tail clump path (tie, 45 %, 85 % of its length)."""
    P = np.asarray(path, float)
    seg = np.linalg.norm(np.diff(P, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    L = s[-1]
    return [np.array([np.interp(f * L, s, P[:, i]) for i in range(3)]) for f in (0.0, 0.45, 0.85)]


def skin_tails(o, chains, radius=0.075):
    """Regrade the verts of o that lie along a chain (beyond the tie) from Head onto the chain bones."""
    P = C.get_verts3(o)
    n = len(P)
    head_g = o.vertex_groups.get(HEAD)
    if head_g is None:
        return
    Wh = np.zeros(n)
    for v in o.data.vertices:
        for g in v.groups:
            if g.group == head_g.index:
                Wh[v.index] = g.weight
    for name, J in chains.items():
        J = np.asarray(J, float)
        tip = J[-1] + (J[-1] - J[-2])
        pts = np.vstack([J, tip])
        seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
        cum = np.concatenate([[0], np.cumsum(seg)])
        best_d = np.full(n, 9.0)
        best_s = np.zeros(n)
        for a in range(len(pts) - 1):
            A, B = pts[a], pts[a + 1]
            ab = B - A
            t = np.clip(((P - A) @ ab) / max(ab @ ab, 1e-12), 0, 1)
            d = np.linalg.norm(P - (A + t[:, None] * ab), axis=1)
            m = d < best_d
            best_d[m] = d[m]
            best_s[m] = cum[a] + t[m] * seg[a]
        on = (best_d < radius) & (best_s > 0.004)
        if not on.any():
            continue
        s = best_s / cum[3]                              # 0 at the tie .. 1 at the tip
        js = cum[:3] / cum[3]                            # joint params (0, ~0.45, ~0.85)
        # weights over the 3 joints: piecewise linear in s (hat functions), Head fades out over the first 12 %
        w = np.zeros((n, 3))
        for k in range(3):
            lo = js[k - 1] if k > 0 else -1.0
            hi = js[k + 1] if k < 2 else 2.0
            up = np.clip((s - lo) / max(js[k] - lo, 1e-6), 0, 1)
            dn = np.clip((hi - s) / max(hi - js[k], 1e-6), 0, 1)
            w[:, k] = np.minimum(up, dn)
        w /= np.maximum(w.sum(1, keepdims=True), 1e-9)
        fade = np.clip(s / 0.12, 0, 1)
        fade = fade * fade * (3 - 2 * fade)
        groups = [o.vertex_groups.get(f"{name}_{k + 1:02d}") or o.vertex_groups.new(name=f"{name}_{k + 1:02d}")
                  for k in range(3)]
        idx = np.nonzero(on)[0]
        for i in idx:
            f = fade[i]
            head_g.add([int(i)], float(1 - f), "REPLACE")
            for k in range(3):
                if w[i, k] * f > 1e-4:
                    groups[k].add([int(i)], float(w[i, k] * f), "REPLACE")
