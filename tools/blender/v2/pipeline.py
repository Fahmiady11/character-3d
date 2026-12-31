"""STABLE catalog pipeline: the shared base character + exporting one category's parts.

A category script (cat_<category>.py) only provides `build(base) -> [Part, ...]` and calls `main()`:

    import pipeline as PL
    def build(base):
        objs = ...  # Blender objects modelled against base.body / base.f / base.f_head, weighted with
                    # PL.weight_like_body(o, base) (layers) or PL.rigid(o, base, "Head") (head accessories)
        return [PL.Part("top", "v2-tshirt", "T-shirt", objs, decimate={"cuff": 0.9})]
    if __name__ == "__main__":
        PL.main("tops", build)

    blender -b --factory-startup -P tools/blender/v2/cat_tops.py -- [--out public/parts/v2] [--only v2-tshirt]

Every run rebuilds the SAME deterministic base (body + 52-bone armature + heat weights + body morph keys,
~10 s), so categories run in parallel processes and never share files: each writes only
public/parts/v2/<slot>/<id>.glb + public/parts/v2/<slot>/manifest.json for the slot(s) it owns.
"""
import os
import sys
import time
from dataclasses import dataclass, field
from typing import Callable, Optional

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import numpy as np  # noqa: E402

import body as B  # noqa: E402
import common as C  # noqa: E402
import contract as K  # noqa: E402
import export_parts as X  # noqa: E402
import normalmaps as NMP  # noqa: E402
import rig as RG  # noqa: E402

T0 = time.time()


def log(*a):
    print(f"[cat {time.time() - T0:6.1f}s]", *a, flush=True)


def argv():
    return sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    a = argv()
    return a[a.index(name) + 1] if name in a else default


# --------------------------------------------------------------------------------------- materials ----
# Material NAMES are the colour contract (region = name before the first '.'); colours are only the authored
# defaults. Keep the existing names stable - new parts may add "<region>.<NNN>" materials.
def materials():
    return {
        "skin": C.material("skin", "#f6cba9", 0.5, sheen=0.25, sss=0.12, blush=True),
        "main": C.material("main", "#93bde0", 0.78, sheen=0.45),
        "detail": C.material("detail", C.COLORS["detail"], 0.7, sheen=0.3),
        "pants": C.material("main.001", "#3f6597", 0.8, sheen=0.35),   # mid-dark denim (config default)
        "pants_cuff": C.material("accent.001", "#7fa1cb", 0.8, sheen=0.35),
        "shoe": C.material("main.002", "#2f3a52", 0.6, sheen=0.3),
        "sole": C.material("detail.002", "#f4f1ea", 0.55),
        "hair": C.material("hair", "#8a5236", 0.72),     # matte clay like skin/clothes (no gloss streaks, user review)
        "hat": C.material("main.003", "#4c9a5b", 0.7, sheen=0.35),
        "hat_accent": C.material("accent.003", "#3f8a4e", 0.7, sheen=0.35),
        "glasses": C.material("main.004", "#2a2421", 0.35),
        "eye": C.material("eye", C.COLORS["eye"], 0.2),
        "white": C.material("eye_hl", C.COLORS["white"], 0.3),
        "brow": C.material("brow", "#4a3426", 0.6),   # = default face brows colour (config)
        "mouth": C.material("mouth", C.COLORS["mouth"], 0.5),
        "face": C.material("face", "#ffffff", 0.7),
    }


# --------------------------------------------------------------------------------------------- base ----
class Base:
    """The shared character every part is modelled against (deterministic: same body in every process).

    body      weighted continuous body (ears + nose joined), Armature modifier, three-space helpers below
    arm       the 52-bone armature (rest pose)
    f         body SDF (garment offsets), f_head head SDF (hair/hats/glasses), center = head centre
    labels    per-vertex body part labels (garment subsets), parts = SDF part list
    body_x    baked body with the morph keys; Pb its vertices; deltas morph displacement per body vertex
    """

    def __init__(self):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        self.mats = materials()
        body, f, parts, order = B.build_body()
        B.refine_head(body, f)
        P = C.get_verts3(body)
        labels = B.labels_for(parts, order, P)
        body.data.materials.append(self.mats["skin"])
        B.paint_blush(body, parts)
        self.f_head = B.group_sdf(parts["head"])
        self.center = B.HEAD_C
        arm = RG.build_armature()
        RG.heat_weights(body, arm)
        RG.smooth_weights(body, iters=4, lam=0.5)
        RG.smooth_thumb_root(body)          # seamless thumb base in every gesture (P0 hand tear)
        RG.order_modifiers(body)
        for o in B.ears_nose(parts, self.mats):
            C.add_subsurf(o, 1, 1)
            baked = C.evaluated_copy(o, o.name + "_b")
            bpy.data.objects.remove(o)
            RG.set_weights(baked, np.tile(np.eye(len(RG.BONES))[RG.BONES.index("Head")], (len(baked.data.vertices), 1)))
            with bpy.context.temp_override(active_object=body, selected_editable_objects=[body, baked], object=body):
                bpy.ops.object.join()
        labels += ["ear"] * (len(body.data.vertices) - len(labels))
        self.body, self.f, self.parts, self.labels, self.arm = body, f, parts, labels, arm
        RG.apply_pose(arm, None)
        # baked body + morph displacement fields (body types / head shapes), used to transfer keys to parts
        self.body_x = X.bake(body, "body_x")
        X.attach(self.body_x, arm)
        self.Pb = X.verts(self.body_x)
        W = RG.weight_matrix(self.body_x)
        self.deltas = {"body_" + t: X.body_type_delta(self.Pb, W, t) for t in K.BODY_TYPES}
        self.deltas.update({"head_" + h: X.head_shape_delta(self.Pb, W, h) for h in K.HEAD_SHAPES})
        self.deltas.update({"frame_" + fr: X.body_frame_delta(self.Pb, W, fr) for fr in K.BODY_FRAMES})
        self.kd = X.kd_of(self.Pb)
        self.hash = K.body_hash(self.Pb, self.deltas)   # mesh + morph-delta digest
        self.body_x.hide_render = True
        log("base ready:", len(self.Pb), "body verts, hash", self.hash)


def weight_like_body(o, base):
    """Layer parts (clothes, shoes): copy the body skin weights (exact for body-derived shells via src_index)."""
    RG.transfer(o, base.body, base.arm)


def rigid(o, base, bone="Head"):
    """Accessories riding one bone (hair, hats, glasses): 100 % weight on `bone`."""
    RG.rigid(o, bone, base.arm)


# --------------------------------------------------------------------------------------------- parts ----
@dataclass
class Part:
    """One catalog preset = one GLB. `objs` are source objects (any modifiers; skinned to base.arm)."""
    slot: str
    id: str
    label: str
    objs: list
    # export LOD: collapse ratio by source-object name prefix (open hems/edges: leave them out -> no decimation)
    decimate: dict = field(default_factory=dict)
    # covering slots: body skin hidden under the part (eroded mask); `cover_keep(Pb)` = body verts never hidden
    cover_keep: Optional[Callable] = None
    cover_erode: int = 2
    # hook after baking/decimation, before morph-key transfer: (baked_objs, base) -> baked_objs
    post_bake: Optional[Callable] = None
    # fine relief (Q53b): normalmaps.NM spec by source-object name prefix (first match wins; "" = every object)
    normal_maps: dict = field(default_factory=dict)
    extra: dict = field(default_factory=dict)
    # lighter copy for the runtime budget fitter (docs/TRI-BUDGET.md, cb_lod = 1): collapse ratio, None = slot default
    lod: Optional[float] = None


LOD_DEFAULT = {"top": 0.6, "bottom": 0.6, "shoes": 0.6, "outer": 0.6}


def _ratio(name, table):
    for prefix, r in table.items():
        if name.startswith(prefix):
            return r
    return None


def export_part(base, part, out_dir):
    """Bake -> decimate -> post_bake -> morph keys -> cover ids -> budget check -> GLB. Returns manifest entry."""
    RG.apply_pose(base.arm, None)
    baked = []
    for o in part.objs:
        b = X.bake(o, o.name + "_x")
        b["src_obj"] = o.name
        for k in ("cb_variant",):
            if k in o:
                b[k] = o[k]
        X.attach(b, base.arm)
        r = _ratio(o.name, part.decimate)
        if r:
            n0 = X.tris([b])
            X.decimate(b, r)
            log(f"  decimate {o.name}: {n0} -> {X.tris([b])}")
        baked.append(b)
    if part.post_bake:
        baked = part.post_bake(baked, base)
    ratio = part.lod if part.lod is not None else LOD_DEFAULT.get(part.slot)
    if ratio:
        lods = []
        for b in baked:
            c = b.copy()
            c.data = b.data.copy()
            bpy.context.scene.collection.objects.link(c)
            c.name = b.name.removesuffix("_x") + "_lod1_x"
            c["cb_lod"] = 1
            a = c.data.attributes.get("src_index")
            if a is not None:                       # collapse interpolates it: use the nearest-surface key transfer
                c.data.attributes.remove(a)
            if X.tris([c]) > 48:
                X.decimate(c, ratio)
            lods.append(c)
        baked = baked + lods
    for b in baked:
        X.transfer_keys(b, base.Pb, base.deltas, base.kd, src_index=X.src_index_of(b, len(base.Pb)))
        a = b.data.attributes.get("src_index")
        if a is not None:
            b.data.attributes.remove(a)
    maps = 0
    for b in baked:
        src = b.get("src_obj", b.name.removesuffix("_x"))
        spec = _ratio(src, part.normal_maps)
        if spec is not None:
            lodtag = "_lod1" if b.get("cb_lod") else ""           # own image: same name would replace the full map
            NMP.bake_normal_map(b, spec, name=f"{part.id}_{src}{lodtag}")
            maps += 1
        elif b.type == "MESH" and not b.data.uv_layers:
            NMP.unwrap(b)       # every shipped mesh carries UVs (UV-checker view / later maps; hem bands had none)
    entry = {"id": part.id, "label": part.label, "file": f"{part.id}.glb"}
    if part.slot in K.COVERING_SLOTS:
        keep = part.cover_keep(base.Pb) if part.cover_keep else None
        cov = X.cover_mask(base.body_x, part.objs, erode=part.cover_erode, keep=keep)
        entry["coverBody"] = K.rle(np.nonzero(cov)[0])
        entry["coverBodyCount"] = int(cov.sum())
    full = [b for b in baked if not b.get("cb_lod")]
    plain = [b for b in full if b.get("cb_variant") != "hat"]
    var = [b for b in full if b.get("cb_variant") == "hat"]
    entry["triangles"] = max(X.tris(plain), X.tris(var))
    lod = [b for b in baked if b.get("cb_lod")]
    if lod:
        entry["lod1"] = max(X.tris([b for b in lod if b.get("cb_variant") != "hat"]),
                            X.tris([b for b in lod if b.get("cb_variant") == "hat"]))
    if var:
        entry["variants"] = {"hat": X.tris(var)}
    if maps:
        entry["normalMaps"] = maps
    entry.update(part.extra)
    budget = K.BUDGET[part.slot]
    if entry["triangles"] > budget:
        log("over budget:", ", ".join(f"{b.name}={X.tris([b])}" for b in full))
        raise RuntimeError(f"{part.slot}/{part.id}: {entry['triangles']} triangles > budget {budget}")
    # clean names (source objects get a src_ prefix so the GLB nodes carry the plain names)
    for o in part.objs:
        if not o.name.startswith("src_"):
            o.name = "src_" + o.name
    import re
    for b in baked:     # plain node names (a 2nd preset's objects come out of Blender as "pants.001")
        b.name = b.data.name = re.sub(r"\.\d{3}(?=(_lod1)?$)", "", b.name.removesuffix("_x"))
        b["cb_part"] = part.slot
        if "src_obj" in b:
            del b["src_obj"]
    X.export_glb(os.path.join(out_dir, part.slot, part.id + ".glb"), baked, base.arm)
    for b in baked:     # free the plain names for the next preset of the category
        b.name = b.data.name = f"exp_{part.id}_{b.name}"
    log(f"  exported {part.slot}/{part.id}: {entry['triangles']} tris (budget {budget})")
    return entry


def main(category, build):
    """Entry point of a cat_<category>.py script: build the base, the category's parts, export + fragment(s)."""
    out_dir = os.path.abspath(arg("--out", K.PARTS_DIR))
    only = arg("--only")
    slots = K.CATEGORY_SLOTS[category]
    base = Base()
    parts = build(base)
    for p in parts:
        if p.slot not in slots:
            raise RuntimeError(f"category {category} may only write slots {slots}, not {p.slot}")
    entries = {s: [] for s in slots}
    if only:
        # keep the other presets of the fragment untouched
        import json
        for s in slots:
            fp = os.path.join(out_dir, s, "manifest.json")
            if os.path.exists(fp):
                entries[s] = [e for e in json.load(open(fp))["parts"] if e["id"] not in only.split(",")]
    for p in parts:
        if only and p.id not in only.split(","):
            continue
        log(f"{category}: {p.slot}/{p.id}")
        entries[p.slot].append(export_part(base, p, out_dir))
    order = {p.id: i for i, p in enumerate(parts)}
    for s in slots:
        entries[s].sort(key=lambda e: order.get(e["id"], 1e9))
        K.write_fragment(s, entries[s], out_dir, bodyHash=base.hash)
        log(f"wrote {s}/manifest.json ({len(entries[s])} parts)")
    blend = os.path.join("/tmp/cb-cat/blend", f"{category}.blend")   # exported objects (cb_part) for inspect_parts.py
    os.makedirs(os.path.dirname(blend), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    return base, parts
