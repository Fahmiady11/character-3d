"""Comparison-sheet composer (SPEC Q54): rows of tiles (reference-sheet crops and renders) at a common height.

  blender -b --factory-startup -P tools/blender/v2/compose.py -- --out /tmp/cb-std/x-compare.png --h 360 \
      --row "ref:clothing-sheet.jpg:0.05,0.2,0.15,0.36|/tmp/a-front.png|/tmp/a-3q.png" --row "..."

A tile is a PNG path or `ref:<sheet in docs/reference>:x0,y0,x1,y1` (fractions, from the top-left). Rows are
stacked top to bottom, separated by a thin rule; reference tiles get a warm frame so they read as the target.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

import contract as K  # noqa: E402
import pipeline as PL  # noqa: E402
import render_catalog as RC  # noqa: E402

REF = os.path.join(K.ROOT, "docs", "reference")


def tile(spec, H):
    if spec.startswith("ref:"):
        _, sheet, box = spec.split(":")
        x0, y0, x1, y1 = (float(v) for v in box.split(","))
        a = RC.load_px(os.path.join(REF, sheet))
        h, w = a.shape[:2]
        a = a[int((1 - y1) * h):int((1 - y0) * h), int(x0 * w):int(x1 * w)]
        a = RC.resize(a, H - 8)
        fr = np.ones((H, a.shape[1] + 8, 4), np.float32)
        fr[..., :3] = (0.85, 0.55, 0.25)
        fr[4:-4, 4:-4] = a
        return fr
    return RC.resize(RC.load_px(spec), H)


def main():
    a = PL.argv()
    out = PL.arg("--out")
    H = int(PL.arg("--h", "360"))
    rows = [a[i + 1] for i, x in enumerate(a) if x == "--row"]
    lines = []
    for r in rows:
        ts = [tile(t, H) for t in r.split("|") if t]
        gap = np.ones((H, 6, 4), np.float32)
        parts = []
        for t in ts:
            parts += [t, gap]
        lines.append(np.concatenate(parts[:-1], 1))
    W = max(x.shape[1] for x in lines)
    rule = np.ones((6, W, 4), np.float32)
    rule[2:4, :, :3] = 0.6
    stack = []
    for x in lines:
        stack += [np.concatenate([x, np.ones((H, W - x.shape[1], 4), np.float32)], 1), rule]
    RC.save_px(np.concatenate(stack[:-1][::-1], 0), out)
    PL.log("wrote", out)


if __name__ == "__main__":
    main()
