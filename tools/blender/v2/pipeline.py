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
import re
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
        "hair": C.material("hair", "#7a4a2e", 0.80),     # matte clay like skin/clothes (no gloss streaks, user review)
        "hat": C.material("main.003", "#4c9a5b", 0.7, sheen=0.35),
        "hat_accent": C.material("accent.003", "#3f8a4e", 0.7, sheen=0.35),
        "glasses": C.material("main.004", "#8fd3c1", 0.7),   # Q73 matte mint clay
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
            if not o.get("no_subsurf"):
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
    # HI tier: hook on the HI-baked objects before post_bake (e.g. re-cut colour panels on the smoothed mesh)
    hi_post: Optional[Callable] = None
    # lod1 control (Q76): source-object prefixes left OUT of lod1 (detail from the normal map), per-prefix collapse
    # ratios (override `lod`), explicit coarse lod1 source objects (baked as-is, not decimated)
    lod_drop: tuple = ()
    lod_ratio: dict = field(default_factory=dict)
    lod_objs: list = field(default_factory=list)
    # hooks: on the lod1 copies after decimation, and after the body-morph keys are transferred: (objs, base) -> None
    post_lod: Optional[Callable] = None
    post_keys: Optional[Callable] = None


LOD_DEFAULT = {"top": 0.6, "bottom": 0.6, "shoes": 0.6, "outer": 0.6}
# Q77 quality tiers: HI copies (cb_lod='hi') only with CB_HI=1 until the app reads them (STD = untagged, LITE = 1)
HI_ON = os.environ.get("CB_HI") == "1"
HI_BUDGET = {"body": 36000, "hair": 14000, "top": 14000, "bottom": 12000, "shoes": 9000, "hat": 6000, "glasses": 4000,
             "outer": 14000, "back": 5000, "handheld": 4000}   # Q77b: clothing raised so shells take full L1


def _ratio(name, table):
    for prefix, r in table.items():
        if name.startswith(prefix):
            return r
    return None


HI_NM_STRENGTH = 0.6
HI_SHELL = ("shirt", "pants", "shoe_L", "shoe_R", "skirt", "hood")
HI_SMALL = ("cuff_", "pcuff", "neck_rib", "hem_band", "rib", "lace", "sole", "string", "aglet", "collar", "hood_rim",
            "shoe_collar", "shoe_tongue", "waistband", "beltloop", "jbutton", "rivet", "button")


def _bake_at(o, level):
    """Bake o with its subdivision at `level` (viewport levels = the export level; a SUBSURF is added if missing)."""
    mods = [m for m in o.modifiers if m.type == "SUBSURF"]
    added = None
    if not mods:
        added = o.modifiers.new("hi_subsurf", "SUBSURF")
        added.levels = level
        added.render_levels = level
        RG.order_modifiers(o)
        mods = [added]
    old = [m.levels for m in mods]
    for m in mods:
        m.levels = level
    try:
        b = X.bake(o, o.name + "_hi_x")
    finally:
        for m, lv in zip(mods, old):
            m.levels = lv
        if added is not None:
            o.modifiers.remove(added)
    for poly in b.data.polygons:              # smooth shading, no auto-smooth splits on HI
        poly.use_smooth = True
    return b


def bake_hi(base, part):
    """Q77 HI tier: every source object baked one (shells) / two (small round parts: cuffs, ribs, bands, laces,
    soles, cords) Catmull-Clark levels up (STD exports the level-0 cage); src_index is carried (exact morph keys).
    Levels step down, biggest object first, until the part sits <= 90 % of its HI budget."""
    budget = HI_BUDGET.get(part.slot, 9000)
    lv = {o.name: (2 if o.name.startswith(HI_SMALL) else 1) for o in part.objs}
    cache = {}

    def get(o):
        k = (o.name, lv[o.name])
        if k not in cache:
            cache[k] = _bake_at(o, lv[o.name])
        return cache[k]
    fit = None
    target = budget / 1.22 if part.hi_post else budget    # hi_post (panel re-cut) adds ~20 % faces afterwards
    while True:
        tri = {o.name: X.tris([get(o)]) for o in part.objs}
        plain = [o for o in part.objs if o.get("cb_variant") != "hat"]
        var = [o for o in part.objs if o.get("cb_variant") == "hat"]
        total = max(sum(tri[o.name] for o in plain), sum(tri[o.name] for o in var))
        if total <= target:               # Q77b: fill the (raised) budget; step down only when over it
            break
        cand = [o for o in part.objs if lv[o.name] > 0]
        if not cand:
            break
        # the SHELLS carry the silhouette: keep them at L1 longest; trim small parts (L2 -> L1 -> L0) first
        small = [o for o in cand if not o.name.startswith(HI_SHELL)]
        if not small and total <= 1.35 * target:
            fit = target / total                        # only shells left at L1: thin them a little instead of
            break                                       # dropping a whole shell back to the raw cage
        pool = [o for o in small if lv[o.name] == 2] or small or cand
        big = max(pool, key=lambda o: tri[o.name])
        stem = re.sub(r"_[LR](?=(\.\d+)?$)", "", big.name)          # step L/R pairs together (symmetric HI)
        lvl = lv[big.name]                                             # (captured: big itself is in cand)
        for o in cand:
            if re.sub(r"_[LR](?=(\.\d+)?$)", "", o.name) == stem and lv[o.name] == lvl:
                lv[o.name] -= 1
    his = []
    for (name, level), b in list(cache.items()):
        if lv[name] != level:
            bpy.data.objects.remove(b)
            continue
        o = bpy.data.objects[name]
        b["src_obj"] = o.name
        if "cb_variant" in o:
            b["cb_variant"] = o["cb_variant"]
        b["cb_lod"] = "hi"
        X.attach(b, base.arm)
        his.append(b)
    if fit is not None:
        for b in his:
            si = X.src_index_of(b, len(base.Pb))        # carry exact morph deltas through the collapse
            if si is not None:
                for n, D in base.deltas.items():
                    a = b.data.attributes.new("cbd_" + n, "FLOAT_VECTOR", "POINT")
                    a.data.foreach_set("vector", np.asarray(D[si], dtype=np.float32).ravel())
    if fit is not None and part.hi_post:
        # panels are re-cut by hi_post anyway: thin FIRST with the colour seams flattened (seam protection blocked
        # the collapse), leaving ~8 % headroom for the faces the re-cut adds
        for b in his:
            if X.tris([b]) > 96:
                b.data.polygons.foreach_set("material_index", np.zeros(len(b.data.polygons), dtype=np.int32))
        total = sum(X.tris([b]) for b in his)
        for b in his:
            if X.tris([b]) > 96 and total > target:
                X.decimate(b, max(target / total * 0.97, 0.3))
    if part.hi_post:
        his = part.hi_post(his, base) or his
    if fit is not None:                                 # thin to fit (after hi_post: re-cut panels add faces)
        for _ in range(6):
            total = sum(X.tris([b]) for b in his)
            if total <= budget:
                break
            r = budget / total * 0.95
            for b in his:
                if X.tris([b]) > 96:
                    X.decimate(b, max(r, 0.3))
    log(f"  HI {part.id}: " + ", ".join(f"{k}=L{v}" for k, v in lv.items()) +
        f" -> {sum(X.tris([b]) for b in his)} tris (budget {budget})")
    return his


def export_part(base, part, out_dir):
    """Bake -> decimate -> post_bake -> morph keys -> cover ids -> budget check -> GLB. Returns manifest entry."""
    RG.apply_pose(base.arm, None)
    baked, his = [], []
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
    if HI_ON:
        his = bake_hi(base, part)
    if part.post_bake:
        baked = part.post_bake(baked, base)
        if his:
            his = part.post_bake(his, base)
    ratio = part.lod if part.lod is not None else LOD_DEFAULT.get(part.slot)
    if ratio or part.lod_objs:
        lods = []
        for o in part.lod_objs:                    # explicit coarse lod1 sources: bake as-is, no decimation
            b = X.bake(o, o.name + "_lod1_x")
            b["src_obj"] = o.name
            for k in ("cb_variant",):
                if k in o:
                    b[k] = o[k]
            X.attach(b, base.arm)
            b["cb_lod"] = 1
            a = b.data.attributes.get("src_index")
            if a is not None:
                b.data.attributes.remove(a)
            lods.append(b)
        for b in (baked if not part.lod_objs else []):
            src = b.get("src_obj", b.name)
            if any(src.startswith(p) for p in part.lod_drop):
                continue
            c = b.copy()
            c.data = b.data.copy()
            bpy.context.scene.collection.objects.link(c)
            c.name = b.name.removesuffix("_x") + "_lod1_x"
            c["cb_lod"] = 1
            a = c.data.attributes.get("src_index")
            if a is not None:                       # collapse interpolates it: use the nearest-surface key transfer
                c.data.attributes.remove(a)
            r = _ratio(src, part.lod_ratio) or ratio
            if X.tris([c]) > 48 and r and r < 1.0:
                X.decimate(c, r)
            lods.append(c)
        if part.post_lod and lods:
            part.post_lod(lods, base)
        baked = baked + lods
    baked = baked + his
    for b in baked:
        X.transfer_keys(b, base.Pb, base.deltas, base.kd, src_index=X.src_index_of(b, len(base.Pb)))
        a = b.data.attributes.get("src_index")
        if a is not None:
            b.data.attributes.remove(a)
    if part.post_keys:
        part.post_keys(baked, base)
    maps = 0
    for b in baked:
        src = b.get("src_obj", b.name.removesuffix("_x"))
        spec = _ratio(src, part.normal_maps)
        if spec is not None:
            lodtag = {1: "_lod1", "hi": "_hi"}.get(b.get("cb_lod"), "")   # own image (same name replaced the full map)
            if b.get("cb_lod") == "hi":      # HI: dense smooth geometry; full-strength relief re-added bumpiness
                spec = NMP.NM(spec.height, spec.size, spec.margin, spec.eps, spec.strength * HI_NM_STRENGTH,
                              spec.max_tilt)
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
    lod = [b for b in baked if b.get("cb_lod") == 1]
    hi = [b for b in baked if b.get("cb_lod") == "hi"]
    if hi:
        entry["hi"] = max(X.tris([b for b in hi if b.get("cb_variant") != "hat"]),
                          X.tris([b for b in hi if b.get("cb_variant") == "hat"]))
        hb = HI_BUDGET.get(part.slot)
        if hb and entry["hi"] > hb:
            raise RuntimeError(f"{part.slot}/{part.id}: HI {entry['hi']} triangles > HI budget {hb}")
    if lod:
        entry["lod1"] = max(X.tris([b for b in lod if b.get("cb_variant") != "hat"]),
                            X.tris([b for b in lod if b.get("cb_variant") == "hat"]))
    if var:
        entry["variants"] = {"hat": X.tris(var)}
    if maps:
        entry["normalMaps"] = maps
    entry.update(part.extra)
    budget = getattr(K, "PART_BUDGET", {}).get(part.id, K.BUDGET[part.slot])
    if entry["triangles"] > budget:
        log("over budget:", ", ".join(f"{b.name}={X.tris([b])}" for b in full))
        raise RuntimeError(f"{part.slot}/{part.id}: {entry['triangles']} triangles > budget {budget}")
    # clean names (source objects get a src_ prefix so the GLB nodes carry the plain names)
    for o in part.objs:
        if not o.name.startswith("src_"):
            o.name = "src_" + o.name
    import re
    for b in baked:     # plain node names (a 2nd preset's objects come out of Blender as "pants.001")
        b.name = b.data.name = re.sub(r"\.\d{3}(?=(_lod1|_hi)?$)", "", b.name.removesuffix("_x"))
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
