"""Catalog category HAIR (slot `hair`). Owns public/parts/v2/hair/.

Every hair preset exports TWO mesh variants in one GLB: `hair` (cb_variant=nohat) and `hair_hat`
(cb_variant=hat, worn under any hat: must stay inside the crown above contract.band_y). The builder shows one.
Style data lives in hair.STYLES[<style>] (locks + under_hat); add a style there and a line in PRESETS.

  blender -b --factory-startup -P tools/blender/v2/cat_hair.py -- [--out public/parts/v2] [--only v2-side-part]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

import common as C  # noqa: E402
import contract as K  # noqa: E402
import export_parts as X  # noqa: E402
import hair as H  # noqa: E402
import normalmaps as NMP  # noqa: E402
import pipeline as PL  # noqa: E402
import rig as RG  # noqa: E402


def scalp_sdf(base):
    """Head + neck exactly as blended into the body (body.body_sdf): at the nape the skin bulges ~1 cm past the
    head SDF, so hair modelled on f_head alone sinks under the skin there."""
    import body as B
    fh, fn = B.group_sdf(base.parts["head"]), B.group_sdf(base.parts["neck"])
    k = B.JOIN_K["head"]
    return lambda P: C.smin_v(fn(P), fh(P), k)


def _post(baked, base):
    """Export LOD fixes + one mesh per variant."""
    for o in baked:
        src = o["src_obj"]
        if src.startswith("lock_"):   # decimated lock undersides must not dip into the skin (hairline flecks)
            P = X.verts(o)
            fs = scalp_sdf(base)
            dist = fs(P)
            bad = dist < X.LOCK_CLEAR
            if bad.any():
                P[bad] += C.normals(fs, P[bad]) * (X.LOCK_CLEAR - dist[bad])[:, None]
                C.set_verts3(o, P)
        if o.data.shape_keys:
            o.shape_key_clear()
        if src == "hair_cap":
            X.smooth_boundary(o)
    for o in baked:
        o.data.validate(clean_customdata=False)   # remesh/decimate can leave degenerate faces
    nohat = [o for o in baked if o.get("cb_variant") == "nohat"]
    under = [o for o in baked if o.get("cb_variant") == "hat"]
    plain = X.join(nohat, "hair_x")
    plain["cb_variant"] = "nohat"
    out = [plain]
    if under:
        hh = X.join(under, "hair_hat_x")
        hh["cb_variant"] = "hat"
        out.append(hh)
    return out


LITE_TRIS = 3700          # hair lod1 target (the shared boundary-protected decimate can't collapse the fused hair)
HI_TRIS = 13400           # hair HI target (<= HI budget 14000)


def _plain_decimate(o, target):
    """Unprotected collapse to `target` triangles (keeps vertex groups)."""
    import bpy
    n = sum(len(p.vertices) - 2 for p in o.data.polygons)
    if n <= target:
        return
    m = o.modifiers.new("dec_plain", "DECIMATE")
    m.ratio = target / n
    with bpy.context.temp_override(object=o, active_object=o):
        bpy.ops.object.modifier_move_to_index(modifier=m.name, index=0)
        bpy.ops.object.modifier_apply(modifier=m.name)


def _hi_post(his, base):
    """Q77 HI for the fused clumped hair: one REAL Catmull-Clark level on the hair (weights carried); accessories
    (bead ties, flower) stay at their STD density; the hair fills what is left of the HI budget per variant."""
    import bpy

    def is_hair(o):
        return any(s_.material and s_.material.name.startswith("hair") for s_ in o.material_slots)

    def tris(o):
        return sum(len(p.vertices) - 2 for p in o.data.polygons)
    for o in his:
        if not is_hair(o):
            _plain_decimate(o, max(48, tris(o) // 4))          # undo the helper's L1 on beads / flower
    for var in ("nohat", "hat"):
        objs = [o for o in his if o.get("cb_variant", "nohat") == var]
        acc = sum(tris(o) for o in objs if not is_hair(o))
        for o in objs:
            if not is_hair(o):
                continue
            if tris(o) < (HI_TRIS - acc) * 0.6:              # still the STD cage: subdivide for real
                m = o.modifiers.new("hi_cc", "SUBSURF")
                m.levels = m.render_levels = 1
                with bpy.context.temp_override(object=o, active_object=o):
                    bpy.ops.object.modifier_move_to_index(modifier=m.name, index=0)
                    bpy.ops.object.modifier_apply(modifier=m.name)
            _plain_decimate(o, HI_TRIS - acc)
            o.data.polygons.foreach_set("use_smooth", [True] * len(o.data.polygons))
    return his


def _post_lod(lods, base):
    """lod1 decimation pulls hair verts back under the skin (nape specks on dressed characters): push out again."""
    for o in lods:
        _plain_decimate(o, LITE_TRIS)
        n = sum(len(p.vertices) - 2 for p in o.data.polygons)
        if len(o.material_slots) == 1:            # joined with bead ties (2 materials): remesh would melt the beads
            H.quad_remesh(o, n)                   # Q76: lod1 gets the same even quad flow (not collapse soup)
        H.fill_small_holes(o)                     # collapse can open the filled nape patches again
        H.clean_mesh(o)
        # QuadriFlow drops vertex groups: re-apply the rigid Head weights (else glTF adds a 'neutral_bone' joint)
        RG.set_weights(o, np.tile(np.eye(len(RG.BONES))[RG.BONES.index("Head")], (len(o.data.vertices), 1)))
        H.push_out_of_body(o, base.body_x, clear=0.0030)


def _post_keys(baked, base):
    """Head-shape / frame / body keys of the hair lag the morphed skin (square head: nape skin through the hair):
    push every key target back out of the morphed body surface (3 mm)."""
    import cat_body as CB
    import cat_glasses as CG
    tp = CG.temple_path(base)
    fs = scalp_sdf(base)
    for o in baked:
        if o.get("cb_variant") in ("nohat", "hat") and any(s.material and s.material.name.startswith("hair")
                                                         for s in o.material_slots):
            CB.conform_keys(o, base, None, 0.0030)
            P = X.verts(o)                          # Q76b: glasses_tuck (app sets it to 1 while glasses are worn)
            X.add_key(o, "glasses_tuck", P + H.glasses_tuck_delta(P, fs, tp, CG.TEMPLE_R))


def style(pid, label, name):
    def make(base):
        fs = scalp_sdf(base)
        st = H.STYLES[name]
        if st.get("clumps"):                        # Q79 clumped: fused quad mesh + full part setup (like below)
            import hair_bones as HB
            import hair_clump as HC
            h = HC.build_clumped(fs, base.center, base.mats["hair"], st)[0]
            h["cb_variant"] = "nohat"
            u = H.hat_variant(h, fs, base.center, K.band_y, shell_style=True)
            u["cb_variant"] = "hat"
            for o in (h, u):
                H.push_out_of_body(o, base.body_x, clear=0.0030)
            H.fill_small_holes(u)
            C.fix_normals(u, outward_from=base.center)
            extra = []
            if st.get("accessories"):
                import bpy
                for o, variants in st["accessories"](fs, base.center, h, ACC_MATS()):
                    for k, v in enumerate(variants):
                        c = o if k == 0 else o.copy()
                        if k:
                            c.data = o.data.copy()
                            bpy.context.scene.collection.objects.link(c)
                        c["cb_variant"] = v
                        extra.append(c)
            chains = st.get("chains", {})
            for cname, J in chains.items():
                HB.add_chain(base.arm, cname, J)
            for o in [h, u] + extra:
                PL.rigid(o, base, "Head")
                RG.order_modifiers(o)
            for o in (h, u):
                HB.skin_tails(o, chains)

            def post_lod(lods, base_, chains=chains):
                _post_lod(lods, base_)
                for o in lods:
                    if any(s_.material and s_.material.name.startswith("hair") for s_ in o.material_slots):
                        HB.skin_tails(o, chains)
            nm = NMP.NM(lambda P, N: NMP.clay(P), size=1024, max_tilt=0.18)
            return PL.Part("hair", pid, label, [h, u] + extra, decimate={}, post_bake=_post, lod=0.74,
                           post_lod=post_lod, post_keys=_post_keys, normal_maps={"": nm}, hi_post=_hi_post)
        objs = [H.fuse_hair(H.build_hair(base.body, fs, base.center, base.mats["hair"], style=name, broad=True), fs,
                            base.mats["hair"], budget=st.get("budget", H.HAIR_TRIS),
                            forehead_cut=st.get("forehead_cut", True), grooves=st.get("grooves"),
                            mass_iters=st.get("mass_iters", 4), face_clear_y=st.get("face_clear_y"),
                            ear_cut_depth=st.get("ear_cut_depth"), edge_smooth=st.get("edge_smooth", 30),
                            shell_style=bool(st.get("hairline_fn")))]
        for o in objs:
            o["cb_variant"] = "nohat"
            if st.get("hairline_fn"):
                H.push_out_of_body(o, base.body_x, clear=0.0030)   # no skin through the hair (nape / posed neck)
        under = [H.hat_variant(objs[0], fs, base.center, K.band_y, shell_style=bool(st.get("hairline_fn")))]
        if st.get("hairline_fn"):
            for o in under:
                H.push_out_of_body(o, base.body_x, clear=0.0030)   # posed neck skin poked through at the nape
                H.fill_small_holes(o)             # under-cap press-in / tidy can reopen nape pinholes
                C.fix_normals(o, outward_from=base.center)   # press-in folds flip a few faces (white specks)
        for o in under:
            o["cb_variant"] = "hat"
        extra = []
        if st.get("accessories"):                   # bead ties / flower clip (accent / detail regions)
            import bpy
            for o, variants in st["accessories"](fs, base.center, objs[0], ACC_MATS()):
                for k, v in enumerate(variants):
                    c = o if k == 0 else o.copy()
                    if k:
                        c.data = o.data.copy()
                        bpy.context.scene.collection.objects.link(c)
                    c["cb_variant"] = v
                    extra.append(c)
        for o in objs + under + extra:
            PL.rigid(o, base, "Head")
            RG.order_modifiers(o)
        nm = NMP.NM(lambda P, N: NMP.clay(P), size=1024, max_tilt=0.18)
        if st.get("hairline_fn") and H.LAST_HI is not None:      # 1za.29: high->low bake (grooves) + clay relief
            hh = H.HighHeight(H.LAST_HI)
            nm = NMP.NM(lambda P, N, hh=hh: hh(P, N) + NMP.clay(P), size=1024, max_tilt=0.25)
        return PL.Part("hair", pid, label, objs + under + extra, decimate={}, post_bake=_post, lod=0.74, post_lod=_post_lod, post_keys=_post_keys,   # cb_lod copies
                       normal_maps={"": nm})   # matte clay + fingerprint relief
    return make


def ACC_MATS():
    """Hair accessory regions (builder recolours accent / detail like any part)."""
    return {"accent": C.material("accent.010", "#f2cc3d", 0.6), "detail": C.material("detail.010", "#efe3c8", 0.6)}


PRESETS = [style("v2-short-textured", "Short textured", os.environ.get("CB_CLUMP") and "clump_textured" or "short_textured"),
           style("v2-short-pigtails", "Short pigtails", os.environ.get("CB_CLUMP") and "clump_pig" or "short_pigtails"),
           style("v2-side-part", "Side part", os.environ.get("CB_CLUMP") and "clump_side" or "cowok02"),
           style("v2-low-ponytail", "Low ponytail", "clump_pony"),
           style("v2-low-twintails", "Low twin-tails", "clump_twin")]


def build(base):
    only = PL.arg("--only")
    ids = {"v2-short-textured": PRESETS[0], "v2-short-pigtails": PRESETS[1], "v2-side-part": PRESETS[2],
           "v2-low-ponytail": PRESETS[3], "v2-low-twintails": PRESETS[4]}
    return [f(base) for k, f in ids.items() if not only or k in only.split(",")]


if __name__ == "__main__":
    PL.main("hair", build)
