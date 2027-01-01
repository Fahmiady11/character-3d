import sys, numpy as np
sys.path.insert(0, ".")
import pipeline as PL, common as C, clothes as CL
base = PL.Base()
f = lambda P: C.smax_v(base.f(P), P[:, 1] - 0.056, 0.004)
cx = 0.068
for z in (-0.04, -0.02, 0.0, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08):
    xs = np.linspace(cx - 0.06, cx + 0.06, 241); ys = np.linspace(0.0, 0.06, 121)
    X, Y = np.meshgrid(xs, ys); P = np.stack([X.ravel(), Y.ravel(), np.full(X.size, z)], 1)
    ins = f(P) < 0
    if not ins.any(): print(z, "none"); continue
    Q = P[ins]; print(f"z={z:+.3f} x[{Q[:,0].min():.4f},{Q[:,0].max():.4f}] y[{Q[:,1].min():.4f},{Q[:,1].max():.4f}] ytop@centre={Q[np.abs(Q[:,0]-Q[:,0].mean())<0.003][:,1].max():.4f}")
for y in (0.02, 0.04, 0.06, 0.08):
    xs = np.linspace(cx - 0.06, cx + 0.06, 121); zs = np.linspace(-0.06, 0.06, 121)
    X, Z = np.meshgrid(xs, zs); P = np.stack([X.ravel(), np.full(X.size, y), Z.ravel()], 1)
    d = base.f(P); m = (d < 0) & (np.abs(P[:, 0]) > 0.02)
    Q = P[m & (P[:, 0] > 0)]; i = np.argmin(base.f(Q))
    print(f"y={y} x[{Q[:,0].min():.4f},{Q[:,0].max():.4f}] z[{Q[:,2].min():.4f},{Q[:,2].max():.4f}] deepest={Q[i]} d={base.f(Q[i:i+1])[0]:.4f}")
