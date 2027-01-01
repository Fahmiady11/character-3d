import sys, numpy as np
sys.path.insert(0, ".")
import pipeline as PL
base = PL.Base(); f = base.f; cx = 0.068
ys = np.arange(0.16, 0.0, -0.0005)
for z in np.arange(0.00, 0.115, 0.005):
    P = np.stack([np.full_like(ys, cx), ys, np.full_like(ys, z)], 1)
    ins = np.where(f(P) < 0)[0]
    print(f"z={z:.3f} top_y={ys[ins[0]]:.4f}" if len(ins) else f"z={z:.3f} none")
# side profile: at y=0.02, half width by z
for z in (0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.10):
    xs = np.arange(cx, cx + 0.07, 0.0005)
    P = np.stack([xs, np.full_like(xs, 0.02), np.full_like(xs, z)], 1); o = np.where(f(P) >= 0)[0]
    print(f"halfw z={z} {xs[o[0]] - cx:.4f}" if len(o) else "")
