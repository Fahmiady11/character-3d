"""Catalog category BACK (slot `back`). Owns public/parts/v2/back/. No presets yet: writes an empty fragment.

  blender -b --factory-startup -P tools/blender/v2/cat_back.py -- [--out public/parts/v2]
Add a preset: a function (base) -> PL.Part("back", "v2-<id>", "<Label>", objs, ...) appended to PRESETS.
See docs/ASSET-PRODUCTION.md (weights: PL.weight_like_body for layers over the body, PL.rigid(o, base, bone)
for props riding one bone; budget contract.BUDGET["back"]).
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pipeline as PL  # noqa: E402

PRESETS = []


def build(base):
    return [f(base) for f in PRESETS]


if __name__ == "__main__":
    PL.main("back", build)
