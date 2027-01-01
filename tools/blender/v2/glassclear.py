"""Q76 glasses clearance check on the SHIPPED GLBs: for every head shape x body frame (morph keys applied to body,
glasses and hair alike) measure each glasses vertex against the body skin (ears included) and against every hair
preset (no-hat variant). Glasses ride the Head bone like the ears and the hair, so animation clips do not change these
distances (the neck bends below them); the rest pose covers every clip.

  clip:    glasses vertices inside the skin / hair (signed distance < 0)
  ear gap: minimum clearance glasses -> ear surface (target >= 1.5 mm)

  blender -b --factory-startup -P tools/blender/v2/glassclear.py -- [--dir public/parts/v2]
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402

import contract as K  # noqa: E402

EAR_MIN = 0.0015


def _load(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before and o.type == "MESH"]


def _verts(o, keys):
    """World-space (Blender) verts of o with the named shape keys mixed in (value 1)."""
    me = o.data
    co = np.zeros(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    P = co.reshape(-1, 3).copy()
    kb = me.shape_keys.key_blocks if me.shape_keys else {}
    for k in keys:
        if k in kb:
            kc = np.zeros(len(me.vertices) * 3)
            kb[k].data.foreach_get("co", kc)
            P += kc.reshape(-1, 3) - co.reshape(-1, 3)
    M = np.array(o.matrix_world)
    return (np.c_[P, np.ones(len(P))] @ M.T)[:, :3]


def _bvh(objs, keys):
    V, F, off = [], [], 0
    for o in objs:
        P = _verts(o, keys)
        V += [tuple(p) for p in P]
        F += [[i + off for i in p.vertices] for p in o.data.polygons]
        off += len(P)
    return BVHTree.FromPolygons(V, F)


def _signed(bvh, P):
    out = np.full(len(P), 9.0)
    for i, p in enumerate(P):
        loc, nrm, _, d = bvh.find_nearest(Vector(p), 0.05)
        if loc is not None:
            out[i] = (Vector(p) - loc).dot(nrm)
    return out


HEAD_C_BL = Vector((0.0, 0.005, 0.785))     # head centre (Blender axes)


def _covered(bvh, P, reach=0.06):
    """Glasses verts hidden UNDER the hair: a ray from the vertex straight out from the head centre hits hair.
    (Signed distances are meaningless for the thin open hair shell.)"""
    n = 0
    for p in P:
        v = Vector(p)
        d = (v - HEAD_C_BL).normalized()
        hit = bvh.ray_cast(v + d * 0.0004, d, reach)
        if hit[0] is not None:
            n += 1
    return n


def check(parts_dir=K.PARTS_DIR):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    body = [o for o in _load(os.path.join(parts_dir, "body", "v2-chibi.glb")) if o.name.startswith("body")]
    gl = [o for o in _load(os.path.join(parts_dir, "glasses", "v2-round.glb")) if not o.get("cb_lod")]
    gl_lod = [o for o in bpy.data.objects if o.type == "MESH" and o.get("cb_lod") and o.name.startswith("glasses")]
    hairs = {}
    for e in json.load(open(os.path.join(parts_dir, "hair", "manifest.json")))["parts"]:
        hairs[e["id"]] = [o for o in _load(os.path.join(parts_dir, "hair", e["file"]))
                          if not o.get("cb_lod") and o.get("cb_variant") != "hat"
                          and any(s.material and s.material.name.startswith("hair") for s in o.material_slots)]
    rows, fails = [], 0
    for frame in [None] + ["frame_" + f for f in K.BODY_FRAMES]:
        for shape in [None] + ["head_" + h for h in K.HEAD_SHAPES]:
            keys = [k for k in (frame, shape) if k]
            bb = _bvh(body, keys)
            for tag, gobjs in (("lod0", gl), ("lod1", gl_lod)):
                G = np.vstack([_verts(o, keys) for o in gobjs])
                ear_zone = np.abs(G[:, 0]) > 0.11                      # temples / hooks by the ears
                d = _signed(bb, G)
                clip = int((d < 0).sum())
                gap = float(d[ear_zone].min()) if ear_zone.any() else 9.0
                hc = {}
                for hid, hobjs in hairs.items():
                    hc[hid] = _covered(_bvh(hobjs, keys + ["glasses_tuck"]), G)   # Q76b: tucked hair never covers them
                bad = clip > 0 or gap < EAR_MIN or any(v > 0 for v in hc.values())
                fails += bad
                rows.append(dict(frame=frame or "male", shape=shape or "round", lod=tag, clip=clip,
                                 ear_gap_mm=round(gap * 1000, 2), hair_clip=hc, ok=not bad))
    return rows, fails


def table(rows):
    hids = list(rows[0]["hair_clip"]) if rows else []
    L = ["| frame | head | lod | glasses in skin | ear gap mm (>=1.5) | " + " | ".join(f"hidden by tucked {h}" for h in hids) + " | ok |",
         "|" + "---|" * (5 + len(hids) + 1)]
    for r in rows:
        L.append(f"| {r['frame']} | {r['shape']} | {r['lod']} | {r['clip']} | {r['ear_gap_mm']} | "
                 + " | ".join(str(r["hair_clip"][h]) for h in hids) + f" | {'PASS' if r['ok'] else 'FAIL'} |")
    return "\n".join(L)


if __name__ == "__main__":
    a = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    d = a[a.index("--dir") + 1] if "--dir" in a else K.PARTS_DIR
    rows, fails = check(d)
    for line in table(rows).split("\n"):
        print("[cat] " + line, flush=True)
    print(f"[cat] glassclear: {len(rows) - fails}/{len(rows)} PASS", flush=True)
