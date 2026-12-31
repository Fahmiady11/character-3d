"""Catalog category HAIR (slot `hair`). Owns public/parts/v2/hair/.

Every hair preset exports TWO mesh variants in one GLB: `hair` (cb_variant=nohat) and `hair_hat`
(cb_variant=hat, worn under any hat: must stay inside the crown above contract.band_y). The builder shows one.
Style data lives in hair.STYLES[<style>] (locks + under_hat); add a style there and a line in PRESETS.

  blender -b --factory-startup -P tools/blender/v2/cat_hair.py -- [--out public/parts/v2] [--only v2-side-part]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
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


def style(pid, label, name):
    def make(base):
        fs = scalp_sdf(base)
        objs = [H.fuse_hair(H.build_hair(base.body, fs, base.center, base.mats["hair"], style=name, broad=True), fs,
                            base.mats["hair"])]
        for o in objs:
            o["cb_variant"] = "nohat"
        under = [H.hat_variant(objs[0], fs, base.center, K.band_y)]
        for o in under:
            o["cb_variant"] = "hat"
        for o in objs + under:
            PL.rigid(o, base, "Head")
            RG.order_modifiers(o)
        return PL.Part("hair", pid, label, objs + under, decimate={}, post_bake=_post, lod=0.6,   # cb_lod copies
                       normal_maps={"": NMP.NM(lambda P, N: NMP.clay(P), size=1024, max_tilt=0.18)})   # matte clay + fingerprint relief
    return make


PRESETS = [style("v2-side-part", "Side part", "cowok02")]


def build(base):
    return [f(base) for f in PRESETS]


if __name__ == "__main__":
    PL.main("hair", build)
