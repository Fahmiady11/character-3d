"""Stage-1 morph check (Q47/Q58): the default outfit (first top / bottom / shoes / hair preset + optional hat and
glasses) on every body type, head shape and body frame, posed with the animation clips, at export LOD. Counts the
same things as check_category.py (skin through covering parts, part in body, head parts in head) per morph.

  blender -b --factory-startup -P tools/blender/v2/check_morphs.py -- [--morphs body_muscular,body_chubby,...]
        [--clips idle,walk] [--hat] [--glasses] [--out /tmp/cb-cat] [--strict]

Morph keys come from base.deltas (exactly what export_part transfers), so CB_MORPH2=1 checks the stronger morphs.
Writes <out>/morphs/penetration.{md,json}. --strict: exit 1 if any VISIBLE count > 0.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

import catalog_scene as CS  # noqa: E402
import check_category as CC  # noqa: E402
import contract as K  # noqa: E402
import export_parts as X  # noqa: E402
import pipeline as PL  # noqa: E402
import rig as RG  # noqa: E402
from layercheck import Layer  # noqa: E402


def add_keys(objs, base):
    for o in objs:
        if o.type != "MESH" or (o.data.shape_keys and len(o.data.shape_keys.key_blocks) > 1):
            continue
        if len(o.data.vertices) == len(base.Pb) and o.name.startswith(("vis_body", "body")):
            for n, d in base.deltas.items():
                X.add_key(o, n, X.verts(o) + d)
            continue
        X.transfer_keys(o, base.Pb, base.deltas, base.kd, src_index=X.src_index_of(o, len(base.Pb)))


def set_morph(objs, name):
    for o in objs:
        if o.type == "MESH" and o.data.shape_keys:
            for kb in o.data.shape_keys.key_blocks[1:]:
                kb.value = 1.0 if kb.name == name else 0.0


def main():
    args = PL.argv()
    out = os.path.join(PL.arg("--out", "/tmp/cb-cat"), "morphs")
    os.makedirs(out, exist_ok=True)
    sc = CS.Scene("body", with_hat="--hat" in args)
    b = sc.base
    worn = list(sc.outfit)
    if "--glasses" in args:
        g = CS.category_module("glasses").build(b)
        worn += g[:1]
    morphs = PL.arg("--morphs", ",".join([""] + [f"body_{t}" for t in K.BODY_TYPES] +
                                         [f"head_{h}" for h in K.HEAD_SHAPES] +
                                         [f"frame_{f}" for f in K.BODY_FRAMES])).split(",")
    poses = RG.load_poses()
    clips = [c for c in PL.arg("--clips", "idle,walk").split(",") if c]
    objs = [o for p in worn for o in p.objs]
    CC.export_lod(objs)
    vis = sc.visible_body(worn)
    add_keys(objs + [vis], b)
    report = {"tol_m": CC.TOL, "worn": [p.id for p in worn], "morphs": {}}
    for m in morphs:
        set_morph(objs + [vis], m)
        rows = {}
        for p in worn:
            RG.apply_pose(b.arm, None)
            cand = []
            if p.slot in K.COVERING_SLOTS:
                shell = Layer(p.objs, solid=False)
                sd, bnd = shell.signed(CC.pts_of([vis]), 0.03)
                cand = list(np.nonzero((sd < 0) & ~bnd)[0])
            mx = CC.frame_checks(sc, p, worn, vis, cand)
            for clip in clips:
                for fr in poses[clip]:
                    RG.apply_pose(b.arm, fr["bones"])
                    r = CC.frame_checks(sc, p, worn, vis, cand)
                    mx = {k: max(mx.get(k, 0), v) for k, v in r.items()}
            rows[p.id] = mx
        RG.apply_pose(b.arm, None)
        report["morphs"][m or "basis"] = rows
        PL.log("checked morph", m or "basis")
    set_morph(objs + [vis], "")
    lines = [f"# default outfit x morphs (vertices, tol {CC.TOL * 1000:.1f} mm, max over rest + {clips})", ""]
    failing = 0
    for m, rows in report["morphs"].items():
        lines += [f"## {m}", ""]
        for pid, r in rows.items():
            vis_keys = {k: v for k, v in r.items() if k.endswith("VISIBLE") or k.endswith("hat")}
            failing += sum(vis_keys.values())
            lines.append(f"- {pid}: " + ", ".join(f"{k} {v}" for k, v in r.items()))
        lines.append("")
    lines.insert(1, f"TOTAL VISIBLE: {failing}")
    md = "\n".join(lines)
    with open(os.path.join(out, "penetration.json"), "w") as fh:
        json.dump(report, fh, indent=1)
    with open(os.path.join(out, "penetration.md"), "w") as fh:
        fh.write(md + "\n")
    print(md)
    if "--strict" in args and failing:
        sys.exit(1)


if __name__ == "__main__":
    main()
