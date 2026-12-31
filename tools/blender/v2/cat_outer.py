"""Catalog category OUTER (slot `outer`). Owns public/parts/v2/outer/. No presets yet: writes an empty fragment.

  blender -b --factory-startup -P tools/blender/v2/cat_outer.py -- [--out public/parts/v2]
Add a preset: a function (base) -> PL.Part("outer", "v2-<id>", "<Label>", objs, ...) appended to PRESETS.
See docs/ASSET-PRODUCTION.md (weights: PL.weight_like_body for layers over the body, PL.rigid(o, base, bone)
for props riding one bone; budget contract.BUDGET["outer"]).
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pipeline as PL  # noqa: E402

PRESETS = []


def build(base):
    return [f(base) for f in PRESETS]


if __name__ == "__main__":
    PL.main("outer", build)
