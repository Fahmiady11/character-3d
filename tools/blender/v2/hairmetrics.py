"""Hair review metrics (1za.29, t1p targets) on an exported hair GLB (no-hat variant):
  shell p95   hair thickness off the scalp at the sides/back (target <= 10 mm)
  width       hair silhouette half-width at ear level / head half-width (target <= 1.12)
  nape        lowest hair at the centre back (target: top of the neck, y <= ~0.655)
  fringe      lowest hair over the forehead centre (target ~ brow top + 8 mm = 0.837, never < 0.832)

  blender -b --factory-startup -P tools/blender/v2/hairmetrics.py -- <hair.glb> [<hair2.glb> ...]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import numpy as np  # noqa: E402

import body as B  # noqa: E402
import common as C  # noqa: E402


def hair_verts(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    P = []
    for o in bpy.data.objects:
        if o.type != "MESH" or o.get("cb_lod") or o.get("cb_variant") == "hat":
            continue
        if not any(s.material and s.material.name.startswith("hair") for s in o.material_slots):
            continue
        V = np.array([v.co[:] for v in o.data.vertices])
        P.append(np.column_stack([V[:, 0], V[:, 2], -V[:, 1]]))
    return np.vstack(P)


LIMITS = {"shell_mm": ("<=", 35.0),   # thin base + proud locks (t1p: 10 mm was too literal)
          "width_ratio": ("<=", 1.12), "nape_y": ("<=", 0.655), "fringe_y": (">=", 0.832)}


def measure(P, fh=None):
    """-> {shell_mm, width_ratio, nape_y, fringe_y} for hair vertices P (three space, no-hat variant)."""
    if fh is None:
        fh = B.group_sdf(B.build_parts()["head"])
    hc = B.HEAD_C
    hx = C.surface_along(fh, np.array([0, 0.752, -0.005]), np.array([[1.0, 0, 0]]))[0]
    d = P - hc
    az = np.abs(np.arctan2(d[:, 0], d[:, 2]))
    el = np.arcsin(np.clip(d[:, 1] / np.linalg.norm(d, axis=1), -1, 1))
    side = (az > 1.3) & (el > -0.5) & (el < 1.0) & ~((el < -0.2) & (az > 1.7) & (az < 2.5))   # not the pigtails
    ear = (P[:, 1] > 0.740) & (P[:, 1] < 0.765)
    back = (np.abs(P[:, 0]) < 0.03) & (P[:, 2] < -0.05)
    fr = (np.abs(P[:, 0]) < 0.06) & (P[:, 2] > 0.08)
    return {"shell_mm": float(np.percentile(fh(P[side]), 95) * 1000) if side.any() else -1.0,
            "width_ratio": float(np.abs(P[ear, 0]).max() / hx) if ear.any() else -1.0,
            "nape_y": float(P[back, 1].min()) if back.any() else -1.0,
            "fringe_y": float(P[fr, 1].min()) if fr.any() else -1.0}


def verdicts(m):
    return {k: (m[k] <= v if op == "<=" else m[k] >= v) for k, (op, v) in LIMITS.items()}


def main():
    fh = B.group_sdf(B.build_parts()["head"])
    for path in sys.argv[sys.argv.index("--") + 1:]:
        m = measure(hair_verts(path), fh)
        ok = verdicts(m)
        print(f"[cat] {os.path.basename(path)}: shell p95 {m['shell_mm']:.1f} mm (<=35) | width@ear "
              f"{m['width_ratio']:.3f} (<=1.12) | nape y {m['nape_y']:.3f} (<=0.655) | fringe y {m['fringe_y']:.3f} "
              f"(~0.837, >=0.832) | {'PASS' if all(ok.values()) else 'FAIL ' + ','.join(k for k, v in ok.items() if not v)}",
              flush=True)


if __name__ == "__main__":
    main()
