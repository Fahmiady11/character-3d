"""5-view ref-silhouette overlay + hole check (1za.29 acceptance: missing <= 20 %, excess <= 20 % on every view, zero
holes = no scalp visible inside the hair outline).

All views share one camera scale (renders: same zoom; ref turnaround: same sheet scale). Scale + vertical offset come
from the FRONT view (eye midpoint + head width at the eye row, overlay.py); each view is then aligned horizontally by
the head-silhouette centre above the eye row.

  blender -b --factory-startup -P tools/blender/v2/overlay5.py -- --prefix /tmp/x/tag --ref ref-turnaround-boy.jpg \
      --out /tmp/x/ov5-tag.png [--views front,3qr,sider,3qbr,back]
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

import contract as K  # noqa: E402
import overlay as OV  # noqa: E402
import pipeline as PL  # noqa: E402
import render_catalog as RC  # noqa: E402

REF_X = {"front": (0.03, 0.21), "3qr": (0.22, 0.40), "sider": (0.41, 0.59), "3qbr": (0.60, 0.79), "back": (0.79, 0.97)}
REF_Y = (0.08, 0.46)


def fg_mask(a):
    bg = np.concatenate([a[:, :3, :3].reshape(-1, 3), a[:, -3:, :3].reshape(-1, 3)]).mean(0)
    return np.abs(a[..., :3] - bg).sum(-1) > 0.10


def skin_mask(a):
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    lum = (r + g + b) / 3
    return (r > g) & (g > b) & (lum > 0.55) & ((r - b) / np.maximum(r, 1e-3) < 0.40)


def enclosed(hair):
    """Non-hair pixels not reachable from the image border through non-hair = holes inside the hair outline."""
    free = ~hair
    reach = np.zeros_like(hair)
    reach[0, :], reach[-1, :], reach[:, 0], reach[:, -1] = free[0, :], free[-1, :], free[:, 0], free[:, -1]
    for _ in range(2000):
        n = reach | np.roll(reach, 1, 0) | np.roll(reach, -1, 0) | np.roll(reach, 1, 1) | np.roll(reach, -1, 1)
        n &= free
        if (n == reach).all():
            break
        reach = n
    return free & ~reach


def _shift_or(m, k):
    o = m.copy()
    for dy in range(-k, k + 1):
        for dx in range(-k, k + 1):
            if dy * dy + dx * dx <= k * k:
                o |= np.roll(np.roll(m, dy, 0), dx, 1)
    return o


def close(m, k=3):
    """Morphological closing (dilate then erode): clay highlights / grooves inside the hair stay hair."""
    return ~_shift_or(~_shift_or(m, k), k)


def hair_strict(a):
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    lum = (r + g + b) / 3
    sat = (r - b) / np.maximum(r, 1e-3)
    return (r > g + 0.03) & (g > b + 0.01) & (sat > 0.42) & (lum < 0.60) & (a[..., 3] > 0.5)


def hair_render(a):
    """Our clay hair is brighter than the ref's: any saturated warm brown (skin sat ~0.3, hair ~0.6)."""
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    sat = (r - b) / np.maximum(r, 1e-3)
    return (r > g + 0.03) & (g > b + 0.01) & (sat > 0.42) & (a[..., 3] > 0.5)


def top_component(m):
    """Keep the hair region connected to the topmost hair pixels (drops neck / cheek shadow blobs)."""
    ys, xs = np.nonzero(m)
    if not len(ys):
        return m
    top = ys.max()                                  # rows are bottom-up
    reach = np.zeros_like(m)
    sel = ys >= top - 0.4 * (top - ys.min())          # seed: the upper 40 % of the hair (crown mass)
    reach[ys[sel], xs[sel]] = True
    for _ in range(3000):
        n = reach | np.roll(reach, 1, 0) | np.roll(reach, -1, 0) | np.roll(reach, 1, 1) | np.roll(reach, -1, 1)
        n &= m
        if (n == reach).all():
            break
        reach = n
    return reach


def face_width(a, c):
    """Face (skin) width along the eye row, ears excluded: walk out from the centre until the luminance drops
    below 88 % of the cheek level (the ear crease) or the pixel is no longer skin."""
    y = int(round(c[1]))
    row = a[max(y - 2, 0):y + 3].mean(0)
    lum = row[:, :3].mean(1)
    sk = skin_mask(row[None])[0]
    x = int(round(c[0]))
    ref = np.median(lum[max(x - 40, 0):x + 40][sk[max(x - 40, 0):x + 40]]) if sk[max(x - 40, 0):x + 40].any() else lum[x]
    def walk(step):
        k, seen_skin = x, False
        while 0 < k < len(lum) - 1:
            k += step
            if sk[k]:
                seen_skin = True
            if seen_skin and (not sk[k] or lum[k] < 0.88 * ref):
                break
        return k
    return walk(1) - walk(-1)


def cheek_width(a, l, r):
    """Head silhouette width at mouth level (0.9 eye distances below the eye line): below the ears, above the
    neck -> independent of hair and ear styling."""
    c = (l + r) / 2
    y = int(round(c[1] - 0.9 * np.linalg.norm(r - l)))     # rows bottom-up: below = smaller row index
    fg = fg_mask(a)[max(y - 2, 0):y + 3].any(0)
    x = int(round(c[0]))
    lft = x
    while lft > 0 and fg[lft - 1]:
        lft -= 1
    rgt = x
    while rgt < len(fg) - 1 and fg[rgt + 1]:
        rgt += 1
    return rgt - lft + 1


def centre_x(m, y_top_rows):
    ys, xs = np.nonzero(m[y_top_rows])
    return 0.5 * (xs.min() + xs.max()) if len(xs) else m.shape[1] / 2


def main():
    pre, refname = PL.arg("--prefix"), PL.arg("--ref")
    views = PL.arg("--views", "front,3qr,sider,3qbr,back").split(",")
    sheet = RC.load_px(os.path.join(K.ROOT, "docs", "reference", refname))
    h, w = sheet.shape[:2]

    def ref_crop(v):
        x0, x1 = REF_X[v]
        return sheet[int((1 - REF_Y[1]) * h):int((1 - REF_Y[0]) * h), int(x0 * w):int(x1 * w)]

    front = RC.load_px(f"{pre}-front.png")
    rf = ref_crop("front")
    el, er = OV.eyes(front)
    fl, fr = OV.eyes(rf)
    cm, fm = (el + er) / 2, (fl + fr) / 2
    rhw = float(PL.arg("--rhw", "0")) or OV.head_width(front, cm)   # same head + camera for every style: pass it
    s = OV.head_width(rf, fm) / rhw                          # head scale = head silhouette width at the eye row
    print("[cat] head width ref", OV.head_width(rf, fm), "render", rhw, "scale", round(float(s), 3),
          flush=True)
    tiles, res = [], {}
    for v in views:
        rend = RC.load_px(f"{pre}-{v}.png")
        ref = ref_crop(v)
        H, W = rend.shape[:2]
        top_r = slice(int(cm[1]), H)                   # rows above the eye line (bottom-up rows)
        top_f = slice(int(fm[1]), ref.shape[0])
        cx_r = centre_x(fg_mask(rend), top_r)
        cx_f = centre_x(fg_mask(ref), top_f)
        yy, xx = np.mgrid[0:H, 0:W]
        rx = ((xx - cx_r) * s + cx_f).round().astype(int)
        ry = ((yy - cm[1]) * s + fm[1]).round().astype(int)
        ok = (rx >= 0) & (rx < ref.shape[1]) & (ry >= 0) & (ry < ref.shape[0])
        rm = np.zeros((H, W), bool)
        hm = top_component(close(hair_strict(ref), 5))
        hm |= enclosed(hm)                              # ref hair has no holes: highlight gaps are hair
        rm[ok] = hm[ry[ok], rx[ok]]
        om = close(hair_render(rend), 2)
        holes = enclosed(om) & skin_mask(rend)
        miss = (rm & ~om).sum() / max(rm.sum(), 1) * 100
        exc = (om & ~rm).sum() / max(om.sum(), 1) * 100
        nh = int(holes.sum())
        res[v] = {"missing": round(miss, 1), "excess": round(exc, 1), "hole_px": nh}
        out = rend.copy()
        out[rm & ~om] = out[rm & ~om] * 0.5 + np.array([1.0, 0.3, 0.3, 1.0]) * 0.5
        out[om & ~rm] = out[om & ~rm] * 0.5 + np.array([0.2, 0.4, 1.0, 1.0]) * 0.5
        out[OV.outline(rm)] = (1.0, 0.1, 0.1, 1.0)
        out[holes] = (1.0, 0.0, 1.0, 1.0)                                  # holes = magenta
        tiles.append(RC.resize(out, 400))
        print(f"[cat] {v}: missing {miss:.1f}%  excess {exc:.1f}%  holes {nh}px", flush=True)
    sheet_out = np.concatenate(tiles, 1)
    RC.save_px(sheet_out, PL.arg("--out"))
    ok = all(r["missing"] <= 20 and r["excess"] <= 20 and r["hole_px"] == 0 for r in res.values())
    with open(PL.arg("--out").replace(".png", ".json"), "w") as f:
        json.dump({"views": res, "pass": ok}, f, indent=1)
    print(f"[cat] overlay5 {'PASS' if ok else 'FAIL'} -> {PL.arg('--out')}", flush=True)


if __name__ == "__main__":
    main()
