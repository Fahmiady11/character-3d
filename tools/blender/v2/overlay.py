"""Ref-silhouette overlay (1za.29 hair review): align a reference crop to a render by the two navy bead eyes
(front / 3q views), draw the reference HAIR silhouette as a red outline on the render and report
  missing = ref hair pixels not covered by render hair (%), excess = render hair outside the ref hair (%).

  blender -b --factory-startup -P tools/blender/v2/overlay.py -- --render r.png --ref ref-turnaround-boy.jpg \
      --box 0.03,0.08,0.21,0.46 --out o.png [--hair 0.48,0.29,0.18]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

import contract as K  # noqa: E402
import pipeline as PL  # noqa: E402
import render_catalog as RC  # noqa: E402


def eyes(a):
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    m = (b > r + 0.10) & (b > g + 0.04) & ((r + g + b) / 3 < 0.40)
    m[:int(a.shape[0] * 0.35)] = False          # rows are bottom-up: ignore the shirt (blue shadows) at the bottom
    ys, xs = np.nonzero(m)
    if len(xs) < 20:
        raise RuntimeError("eyes not found")
    ux = np.unique(xs)                          # split at the widest gap in x (robust to unequal eye sizes)
    gi = int(np.argmax(np.diff(ux))) if len(ux) > 1 else 0
    mid = 0.5 * (ux[gi] + ux[gi + 1]) if len(ux) > 1 else np.median(xs)
    L = (xs < mid)
    pl = np.array([xs[L].mean(), ys[L].mean()])
    pr = np.array([xs[~L].mean(), ys[~L].mean()])
    return pl, pr


def hair_mask(a):
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    lum = (r + g + b) / 3
    sat = (r - b) / np.maximum(r, 1e-3)
    return (r > g + 0.03) & (g > b + 0.01) & (sat > 0.38) & (lum < 0.52) & (a[..., 3] > 0.5)


def head_width(a, c):
    """Width of the head (skin + hair + ears, not background) along the eye row through c."""
    y = int(round(c[1]))
    row = a[max(y - 2, 0):y + 3].mean(0)
    bg = row[[0, -1]].mean(0)
    fg = np.abs(row[:, :3] - bg[:3]).sum(1) > 0.10
    x = int(round(c[0]))
    l = x
    while l > 0 and fg[l - 1]:
        l -= 1
    r = x
    while r < len(fg) - 1 and fg[r + 1]:
        r += 1
    return r - l + 1


def outline(m):
    e = m.copy()
    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        e &= np.roll(np.roll(m, dy, 0), dx, 1)
    o = m & ~e
    return o | np.roll(o, 1, 0) | np.roll(o, 1, 1)


def main():
    rend = RC.load_px(PL.arg("--render"))
    sheet = RC.load_px(os.path.join(K.ROOT, "docs", "reference", PL.arg("--ref")))
    x0, y0, x1, y1 = (float(v) for v in PL.arg("--box").split(","))
    h, w = sheet.shape[:2]
    ref = sheet[int((1 - y1) * h):int((1 - y0) * h), int(x0 * w):int(x1 * w)]
    el, er = eyes(rend)
    fl, fr = eyes(ref)
    s = head_width(ref, (fl + fr) / 2) / head_width(rend, (el + er) / 2)   # render px -> ref px
    cm, fm = (el + er) / 2, (fl + fr) / 2
    print("[cat] render eyes", el.round(), er.round(), "w", head_width(rend, cm), "size", rend.shape[:2],
          "| ref eyes", fl.round(), fr.round(), "w", head_width(ref, fm), "size", ref.shape[:2], flush=True)
    H, W = rend.shape[:2]
    yy, xx = np.mgrid[0:H, 0:W]
    rx = ((xx - cm[0]) * s + fm[0]).round().astype(int)
    ry = ((yy - cm[1]) * s + fm[1]).round().astype(int)
    ok = (rx >= 0) & (rx < ref.shape[1]) & (ry >= 0) & (ry < ref.shape[0])
    rm = np.zeros((H, W), bool)
    hm = hair_mask(ref)
    rm[ok] = hm[ry[ok], rx[ok]]
    om = hair_mask(rend)
    miss = (rm & ~om).sum() / max(rm.sum(), 1) * 100
    exc = (om & ~rm).sum() / max(om.sum(), 1) * 100
    out = rend.copy()
    out[outline(rm)] = (1.0, 0.1, 0.1, 1.0)
    out[rm & ~om] = out[rm & ~om] * 0.5 + np.array([1.0, 0.3, 0.3, 1.0]) * 0.5   # missing hair = red tint
    out[om & ~rm] = out[om & ~rm] * 0.5 + np.array([0.2, 0.4, 1.0, 1.0]) * 0.5   # excess hair = blue tint
    RC.save_px(out, PL.arg("--out"))
    print(f"[cat] overlay {PL.arg('--out')}: missing {miss:.1f}%  excess {exc:.1f}%  scale {s:.3f}", flush=True)


if __name__ == "__main__":
    main()
