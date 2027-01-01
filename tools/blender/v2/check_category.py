"""Per-category penetration check: every preset of a category, worn with the default outfit, posed with every
frame of poses.json (src/anim presets, via dump-poses.mjs), evaluated at export LOD (no look-dev subdivision).

  blender -b --factory-startup -P tools/blender/v2/check_category.py -- <category> [--only id1,id2]
        [--clips idle,walk] [--tol 0.0005] [--out /tmp/cb-cat] [--strict]

Counts per preset (max over the frames of each clip; VISIBLE = seen from one of 12 directions):
  covering slots (tops/bottoms/shoes/outer):
    skin through part     visible-body verts under the part at rest that end up > 0.5 mm outside it, nearest face NOT
                          an opening face (poke-through, any distance)
    skin exposed at openings   same but nearest an opening face (leg / sleeve / neck opening: real exposed skin)
    part in body          part verts inside the visible (un-culled) body
  hair:     hair in body (no-hat variant), under-hat hair through the default hat
  hats:     under-hat hair through hat, head through hat, hat in body
  glasses:  glasses in head/ears, glasses in hair (no-hat variant)
  back/handheld/body: part in body
Writes <out>/<category>/penetration.{md,json}. --strict: exit 1 if any VISIBLE count > 0.

Q61 pair mode - every bottom x every shoe, both body frames (male basis + frame_female key):
  blender -b --factory-startup -P tools/blender/v2/check_category.py -- pairs [--bottoms ids] [--shoes ids]
        [--frames male,female] [--clips ...]
    shoe through bottom   shoe verts inside the bottom's shell at rest that end up outside it
    bottom in shoe        bottom verts inside the shoe (solid)
  Writes <out>/pairs/penetration.{md,json}.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import numpy as np  # noqa: E402

import catalog_scene as CS  # noqa: E402
import common as C  # noqa: E402
import contract as K  # noqa: E402
import export_parts as X  # noqa: E402
import pipeline as PL  # noqa: E402
import rig as RG  # noqa: E402
from layercheck import Layer, evaluate, visible_mask  # noqa: E402

TOL = float(PL.arg("--tol", "0.0005"))
REST_BP = None          # debug (CB_DUMP): rest positions of the visible body
MORPH = {kv.split("=")[0]: float(kv.split("=")[1]) for kv in filter(None, PL.arg("--morph", "").split(","))}


def export_lod(objs):
    """Show subdivision at the export level (viewport levels) only."""
    for o in objs:
        for m in o.modifiers:
            if m.type == "SUBSURF":
                m.show_render = False


def pts_of(objs):
    return evaluate(objs, True)[0] if objs else []


def inside(points, layer, max_d=0.02):
    if not points or layer.bvh is None:
        return np.zeros(len(points), bool)
    sd, bnd = layer.signed(points, max_d)
    return (sd < -TOL) & ~bnd


def opening_faces(layer, reach=0.015):
    """Faces within `reach` of an open edge (leg / sleeve / neck / hem openings) of a posed shell layer."""
    from mathutils.kdtree import KDTree
    F = layer.F
    cen = np.array([np.mean([layer.V[i] for i in f], axis=0) for f in F]) if F else np.zeros((0, 3))
    bidx = np.nonzero(layer.BF)[0]
    near = np.zeros(len(F), bool)
    if len(bidx):
        kd = KDTree(len(bidx))
        for j, i in enumerate(bidx):
            kd.insert(cen[i], j)
        kd.balance()
        for i, c in enumerate(cen):
            near[i] = kd.find(c)[2] < reach
    return near


def skin_poke(layer, pts, near, max_d=0.08):
    """Per point: (outside by > TOL, nearest face is an opening face). Outside + not near an opening = poke-through
    at ANY distance; outside + near an opening = skin seen through / out of the opening (exposed, not a defect)."""
    poke = np.zeros(len(pts), bool)
    exposed = np.zeros(len(pts), bool)
    for i, p in enumerate(pts):
        hit = layer.bvh.find_nearest(p, max_d) if layer.bvh is not None else (None,)
        if hit[0] is None:
            continue
        loc, n, fi, d = hit
        if (p - loc).dot(n) > 0 and d > TOL:
            if near[fi]:
                exposed[i] = True
            else:
                poke[i] = True
    return poke, exposed


def objs_variant(part, variant):
    return [o for o in part.objs if o.get("cb_variant") in (None, variant)]


def head_rest(arm, pts):
    head_m = arm.pose.bones[RG.NAME["Head"]].matrix @ arm.data.bones[RG.NAME["Head"]].matrix_local.inverted()
    inv = head_m.inverted()
    r = np.array([list(inv @ p) for p in pts]) if len(pts) else np.zeros((0, 3))
    return np.stack([r[:, 0], r[:, 2], -r[:, 1]], 1) if len(r) else r


def frame_checks(sc, part, worn, vis_body, cand):
    b = sc.base
    res = {}
    scene_objs = [vis_body] + [o for p in worn for o in objs_variant(p, "hat" if any(q.slot == "hat" for q in worn)
                                                                       else "nohat")]
    scene = Layer(scene_objs, solid=True).bvh
    body_l = Layer([vis_body], solid=True)

    def count(name, pts, hit):
        res[name] = int(np.sum(hit))
        vm = visible_mask([p for p, h in zip(pts, hit) if h], scene)
        res[name + " VISIBLE"] = int(np.sum(vm))
        if os.environ.get("CB_DUMP") and np.any(vm):      # debug: posed positions of the visible offenders
            print("DUMP", name, [list(np.round(p, 3)) for p, m in zip([p for p, h in zip(pts, hit) if h], vm) if m])

    if part.slot in K.COVERING_SLOTS:
        shell = Layer(part.objs, solid=False)
        bp = pts_of([vis_body])
        sub = [bp[i] for i in cand]
        sd, bnd = shell.signed(sub, 0.03) if sub else (np.zeros(0), np.zeros(0, bool))
        # poke-through vs exposed (t1p rule): outside the fabric and NOT nearest an opening face = poke-through (any
        # distance, counted); nearest an opening face = skin seen through / out of the opening (reported, not a defect)
        poke, exposed = skin_poke(shell, sub, opening_faces(shell)) if sub else (np.zeros(0, bool), np.zeros(0, bool))
        count("skin through part", sub, poke)
        res["skin exposed at openings"] = int(exposed.sum())
        dump = os.environ.get("CB_DUMP")
        if dump and REST_BP is not None and (res["skin through part VISIBLE"] or (dump == "2" and res["skin through part"])):
            hi = [cand[i] for i in np.nonzero(poke)[0]]
            vm = visible_mask([bp[i] for i in hi], scene)
            print("DUMP skin rest(three)", [(list(np.round(C.np_from_bl(REST_BP[i:i + 1])[0], 3)), bool(m))
                                            for i, m in zip(hi, vm) if m or dump == "2"])
        pp = pts_of(part.objs)
        count("part in body", pp, inside(pp, body_l))
    elif part.slot == "hair":
        pp = pts_of(objs_variant(part, "nohat"))
        count("hair in body", pp, inside(pp, body_l))
    elif part.slot == "glasses":
        pp = pts_of(part.objs)
        count("glasses in head/ears", pp, inside(pp, body_l))
        hair = next((p for p in worn if p.slot == "hair"), None)
        if hair:
            hl = Layer(objs_variant(hair, "nohat"), solid=True)
            sd, bnd = hl.signed(pp, 0.005)
            count("glasses in hair", pp, (sd < -TOL) & ~bnd)
    else:
        pp = pts_of(part.objs)
        count(f"{part.slot} in body", pp, inside(pp, body_l))
    hat = next((p for p in worn if p.slot == "hat"), None)
    hair = next((p for p in worn if p.slot == "hair"), None)
    if hat and hair and part.slot in ("hat", "hair"):
        crown = Layer([o for o in hat.objs if o.name.startswith(("hat_crown", "src_hat_crown"))] or hat.objs, True)
        hp = pts_of(objs_variant(hair, "hat"))
        above = head_rest(b.arm, hp)
        above = above[:, 1] > K.band_y(above) + 0.002 if len(hp) else np.zeros(0, bool)
        sd, _ = crown.signed(hp, 0.2)
        res["hair through hat"] = int(np.sum(above & (np.nan_to_num(sd, nan=1.0) > TOL)))
        bp = pts_of([vis_body])
        rb = head_rest(b.arm, bp)
        hb = (rb[:, 1] > K.band_y(rb) + 0.002) & (rb[:, 1] > 0.70)
        sd_b, _ = crown.signed(bp, 0.2)
        res["head through hat"] = int(np.sum(hb & (np.nan_to_num(sd_b, nan=1.0) > TOL)))
        if part.slot == "hat":
            pp = pts_of(part.objs)
            count("hat in body", pp, inside(pp, body_l))
    return res


def add_frame_keys(objs, base, names=None):
    """Source objects get the body-frame shape keys (as the exporter transfers them to the baked parts); `names`:
    any other body morph keys (strict check on e.g. body_muscular: --morph body_muscular=1)."""
    D = {k: v for k, v in base.deltas.items() if (k in names if names else k.startswith("frame_"))}
    for o in objs:
        if o.type == "MESH" and o.data.shape_keys and all(n in o.data.shape_keys.key_blocks for n in D):
            continue
        if o.type != "MESH":
            continue
        if len(o.data.vertices) == len(base.Pb) and o.name.startswith(("vis_body", "body")):
            for n, d in D.items():
                X.add_key(o, n, X.verts(o) + d)
            continue
        X.transfer_keys(o, base.Pb, D, base.kd, src_index=X.src_index_of(o, len(base.Pb)))


def set_frame(objs, frame):
    for o in objs:
        if o.type == "MESH" and o.data.shape_keys:
            for kb in o.data.shape_keys.key_blocks[1:]:
                kb.value = 1.0 if kb.name == f"frame_{frame}" else 0.0


def pairs_main(args):
    out = os.path.join(PL.arg("--out", "/tmp/cb-cat"), "pairs")
    os.makedirs(out, exist_ok=True)
    base = PL.Base()
    bottoms = CS.category_module("bottoms").build(base)
    shoes = CS.category_module("shoes").build(base)
    tops = CS.category_module("tops").build(base)[:1]
    pick = lambda ps, key: [p for p in ps if not PL.arg(key) or p.id in PL.arg(key).split(",")]  # noqa: E731
    bottoms, shoes = pick(bottoms, "--bottoms"), pick(shoes, "--shoes")
    frames = PL.arg("--frames", "male,female").split(",")
    poses = RG.load_poses()
    clips = PL.arg("--clips", ",".join(poses)).split(",")
    sc = CS.Scene.__new__(CS.Scene)
    sc.base, sc.parts, sc.outfit = base, [], []
    report = {"tol_m": TOL, "pairs": {}}
    for bo in bottoms:
        for sh in shoes:
            worn = tops + [bo, sh]
            objs = [o for q in worn for o in q.objs]
            export_lod(objs)
            vis = sc.visible_body(worn)
            add_frame_keys(objs + [vis], base)
            rows = {}
            for fr_name in frames:
                set_frame(objs + [vis], fr_name)
                RG.apply_pose(base.arm, None)
                shell = Layer(bo.objs, solid=False)
                sp = pts_of(sh.objs)
                sd, bnd = shell.signed(sp, 0.03)
                cand = np.nonzero((sd < 0) & ~bnd)[0]
                bp_rest = np.array(pts_of(bo.objs))
                for clip in ["rest"] + clips:
                    frs = [None] if clip == "rest" else [f["bones"] for f in poses[clip]]
                    mx = {}
                    for fb in frs:
                        RG.apply_pose(base.arm, fb)
                        scene = Layer([vis] + objs, solid=True).bvh
                        shell = Layer(bo.objs, solid=False)
                        shoe_l = Layer(sh.objs, solid=True)
                        sp = pts_of(sh.objs)
                        sub = [sp[i] for i in cand]
                        sdc, bndc = shell.signed(sub, 0.03) if sub else (np.zeros(0), np.zeros(0, bool))
                        hit = (sdc > TOL) & ~bndc
                        bp = pts_of(bo.objs)
                        sdb, bndb = shoe_l.signed(bp, 0.008)   # shallow window: far normals mis-sign
                        hitb = (np.nan_to_num(sdb, nan=1.0) < -TOL) & ~bndb
                        r = {"shoe through bottom": int(hit.sum()),
                             "shoe through bottom VISIBLE": int(visible_mask([p for p, h in zip(sub, hit) if h],
                                                                             scene).sum()),
                             "bottom in shoe": int(hitb.sum()),
                             "bottom in shoe VISIBLE": int(visible_mask([p for p, h in zip(bp, hitb) if h],
                                                                        scene).sum())}
                        if os.environ.get("CB_DUMP") and r["bottom in shoe VISIBLE"]:
                            hp = [p for p, h in zip(bp, hitb) if h]
                            vm = visible_mask(hp, scene)
                            ri = np.nonzero(hitb)[0]
                            print("DUMP pair", bo.id, fr_name, clip, "rest(three)",
                                  [(list(np.round(C.np_from_bl(bp_rest[i:i + 1])[0], 3)), round(float(sdb[i]), 4))
                                   for i, m in zip(ri, vm) if m])
                        mx = {k: max(mx.get(k, 0), v) for k, v in r.items()}
                    rows[f"{fr_name}/{clip}"] = mx
                set_frame(objs + [vis], "none")
            RG.apply_pose(base.arm, None)
            report["pairs"][f"{bo.id}+{sh.id}"] = rows
            PL.log(f"checked {bo.id} x {sh.id}")
    lines = [f"# bottom x shoe penetration (Q61), vertices, tol {TOL * 1000:.1f} mm, max over each clip's frames", ""]
    failing = 0
    for pid, rows in report["pairs"].items():
        keys = list(next(iter(rows.values())).keys())
        lines += [f"## {pid}", "", "| frame/clip | " + " | ".join(keys) + " |", "|" + "---|" * (len(keys) + 1)]
        for k, v in rows.items():
            lines.append(f"| {k} | " + " | ".join(str(v[q]) for q in keys) + " |")
            failing += sum(v[q] for q in keys if q.endswith("VISIBLE"))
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


def main():
    args = PL.argv()
    if args and args[0] == "pairs":
        return pairs_main(args)
    if not args or args[0].startswith("--"):
        raise SystemExit("usage: check_category.py -- <category> [--only ids] [--clips a,b] [--strict]")
    cat = args[0]
    out = os.path.join(PL.arg("--out", "/tmp/cb-cat"), cat)
    os.makedirs(out, exist_ok=True)
    only = PL.arg("--only")
    # the category builders honour --only too: with it in argv the DEFAULT OUTFIT lost its other-slot parts (a
    # tee was checked with no trousers on -> lower-belly skin 'through' the tee in sit). Build with it removed.
    if only:
        i = sys.argv.index("--only")
        del sys.argv[i:i + 2]
    sc = CS.Scene(cat, with_hat=cat in ("hair", "hats"))
    b = sc.base
    poses = RG.load_poses()
    clips = PL.arg("--clips", ",".join(poses)).split(",")
    targets = sc.parts or ([] if cat != "body" else [PL.Part("body", "v2-chibi", "Chibi", [])])
    report = {"category": cat, "tol_m": TOL, "presets": {}}
    for p in targets:
        if only and p.id not in only.split(","):
            continue
        worn = sc.wearing(p) if p.objs else sc.outfit
        export_lod([o for q in worn for o in q.objs])
        vis_body = sc.visible_body(worn)
        RG.apply_pose(b.arm, None)
        cand = []
        if p.slot in K.COVERING_SLOTS:
            shell = Layer(p.objs, solid=False)
            sd, bnd = shell.signed(pts_of([vis_body]), 0.03)
            cand = list(np.nonzero((sd < 0) & ~bnd)[0])
            # only rendered skin: visible_body deletes covered faces but keeps their (loose) verts
            faced = np.zeros(len(vis_body.data.vertices), bool)
            for poly in vis_body.data.polygons:
                faced[list(poly.vertices)] = True
            cand = [i for i in cand if faced[i]]
        if MORPH:                     # strict check on a body morph (all worn source objects follow it)
            mo = [vis_body] + [o for q in worn for o in q.objs]
            add_frame_keys(mo, b, list(MORPH))
            for o in mo:
                if o.type == "MESH" and o.data.shape_keys:
                    for kb in o.data.shape_keys.key_blocks[1:]:
                        kb.value = MORPH.get(kb.name, 0.0)
            if p.slot in K.COVERING_SLOTS:
                shell = Layer(p.objs, solid=False)
                sd, bnd = shell.signed(pts_of([vis_body]), 0.03)
                cand = [i for i in np.nonzero((sd < 0) & ~bnd)[0] if faced[i]]
        global REST_BP
        REST_BP = np.array(pts_of([vis_body]))
        if os.environ.get("CB_DUMP"):
            print("DUMP vis polys", len(vis_body.data.polygons), "worn", [q.id for q in worn])
        rows = {"rest": frame_checks(sc, p, worn, vis_body, cand)} if p.objs else {}
        for clip in clips:
            for fr in poses[clip]:
                RG.apply_pose(b.arm, fr["bones"])
                if p.objs:
                    rows[f"{clip}@{fr['t']}"] = frame_checks(sc, p, worn, vis_body, cand)
        RG.apply_pose(b.arm, None)
        report["presets"][p.id] = rows
        PL.log(f"checked {cat}/{p.id}: {len(rows)} frames")
    lines = [f"# {cat}: penetration counts (vertices, tol {TOL * 1000:.1f} mm, max per clip)", ""]
    failing = 0
    for pid, rows in report["presets"].items():
        if not rows:
            continue
        keys = list(next(iter(rows.values())).keys())
        lines += [f"## {pid}", "", "| pose | " + " | ".join(keys) + " |", "|" + "---|" * (len(keys) + 1)]
        lines.append("| rest | " + " | ".join(str(rows["rest"][k]) for k in keys) + " |")
        for clip in clips:
            fr = [v for k, v in rows.items() if k.startswith(clip + "@")]
            if fr:
                mx = {k: max(v[k] for v in fr) for k in keys}
                lines.append(f"| {clip} | " + " | ".join(str(mx[k]) for k in keys) + " |")
        failing += sum(v[k] for v in rows.values() for k in keys if k.endswith("VISIBLE") or k.endswith("hat"))
        lines.append("")
    if cat == "hair":                 # 1za.29 shape targets (hairmetrics.LIMITS) on the shipped GLBs
        import hairmetrics as HM
        lines += ["## hair shape metrics (shipped GLBs, hairmetrics.LIMITS)", "",
                  "| preset | shell mm (<=35) | width@ear (<=1.12) | nape y (<=0.655) | fringe y (>=0.832) | verdict |",
                  "|---|---|---|---|---|---|"]
        parts_dir = PL.arg("--dir", K.PARTS_DIR)
        fhd = HM.B.group_sdf(HM.B.build_parts()["head"])
        for pid in report["presets"]:
            glb = os.path.join(parts_dir, "hair", pid + ".glb")
            if not os.path.exists(glb):
                continue
            m = HM.measure(HM.hair_verts(glb), fhd)
            ok = HM.verdicts(m)
            report["presets"][pid]["_shape"] = m
            bad = [k for k, v in ok.items() if not v]
            failing += len(bad)
            lines.append(f"| {pid} | {m['shell_mm']:.1f} | {m['width_ratio']:.3f} | {m['nape_y']:.3f} | "
                         f"{m['fringe_y']:.3f} | {'PASS' if not bad else 'FAIL ' + ','.join(bad)} |")
        lines.append("")
    if cat == "glasses":              # Q76: glasses vs ear / skin / tucked hair, all heads x frames x lod0+lod1
        import glassclear as GC      # (loads the shipped GLBs in a fresh scene: keep this the last scene use)
        grows, gfails = GC.check(PL.arg("--dir", K.PARTS_DIR))
        lines += ["## glasses clearance (shipped GLBs, glassclear: ear gap >= 1.5 mm, 0 in skin, 0 hidden by "
                  "glasses_tuck hair)", "", GC.table(grows), ""]
        failing += gfails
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
