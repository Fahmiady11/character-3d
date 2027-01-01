"""Catalog category HATS (slot `hat`). Owns public/parts/v2/hat/.

Contract: the crown starts at contract.band_y and its inner surface is >= head + contract.HAT_INNER above it, so
every hair style's under-hat variant fits; rigid on the Head bone.

  blender -b --factory-startup -P tools/blender/v2/cat_hats.py -- [--out public/parts/v2] [--only v2-cap]

Baseball cap (accessories-sheet): geometry for the big details (Q53) - six-panel crown (taller, structured front),
top button, six panel eyelets, curved brim attached along the crown edge; baked normal maps for the fine ones
(Q53b) - panel seams with double stitching, brim stitch rows, a soft cotton twill.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

import common as C  # noqa: E402
import contract as K  # noqa: E402
import hair as H  # noqa: E402
import normalmaps as NMP  # noqa: E402
import pipeline as PL  # noqa: E402
import rig as RG  # noqa: E402

SHELL = 0.0055
BRIM_RX, BRIM_RZ, BRIM_T = 0.122, 0.150, 0.0052
BRIM_TILT = math.radians(13)
BRIM_BEND = 2.4                   # sides bend down: y -= BEND * x^2 (brim local)
SEAM_AZ = np.arange(6) * np.pi / 3 + np.pi / 6     # 6 panels, seams off the front centre (centre panel pair)


DOME = C.sd_ellipsoid((0, 0.805, 0.004), (0.186, 0.212, 0.198))


def crown_out_fn(f_head):
    def crown_out(P):
        front = np.clip(P[:, 2] / 0.15, 0, 1) * np.clip((P[:, 1] - 0.83) / 0.07, 0, 1)
        snug = f_head(P) - (K.HAT_INNER + SHELL + 0.003 + 0.022 * front)
        return C.smin_v(snug, DOME(P), 0.03)          # snug band + a tall rounded 6-panel dome (sheet ratio)
    return crown_out


def brim_frame(crown_out, center):
    by = K.band_y(np.array([[0, 0, 0.16]]))[0]
    zf = C.surface_along(crown_out, np.array([0, by + 0.004, 0.0]), np.array([[0, 0, 1.0]]))[0]
    c = np.array([0, by + 0.017, zf - 0.020])      # brim origin = just inside the crown front edge
    Y = np.array([0, math.cos(BRIM_TILT), math.sin(BRIM_TILT)])
    Z = np.array([0, -math.sin(BRIM_TILT), math.cos(BRIM_TILT)])
    X = np.array([1.0, 0, 0])
    return c, X, Y, Z


def brim_local(P, c, X, Y, Z):
    Q = P - c
    return Q @ X, Q @ Y, Q @ Z


def brim_y(x, z):
    """Brim local height: sides bend down, the front droops a little."""
    return -(BRIM_BEND * x * x + 0.8 * np.clip(z - 0.05, 0, None) ** 2)


def brim_mesh(crown_f, f_head, frame, mat, cols=21, rows=6):
    """Curved brim as a clean closed plate: outline = half ellipse (BRIM_RX x BRIM_RZ) in front of the crown, back
    edge tucked 4 mm into the crown / head, top + bottom + rim faces (no blob projection -> no ragged edges)."""
    c, X, Y, Z = frame
    to_w = lambda x, y, z: c + X * x + Y * y + Z * z   # noqa: E731
    top, bot = [], []
    for th in np.radians(np.linspace(-80, 80, cols)):
        x, zf = BRIM_RX * math.sin(th), BRIM_RZ * math.cos(th)
        F = to_w(x, brim_y(x, zf), zf)
        # back edge ON the crown edge (band height) at this x: attached all along, no gap at the sides
        xb = x * 0.92
        yb = float(K.band_y(np.array([[xb, 0, 0.12]]))[0]) + 0.006
        zc = C.surface_along(crown_f, np.array([xb, yb, -0.02]), np.array([[0, 0, 1.0]]))[0] - 0.02
        Bk = np.array([xb, yb, zc - 0.005])
        for t in np.linspace(0, 1, rows) ** 0.85:
            q = Bk + (F - Bk) * t - Y * (0.006 * t * (1 - t))      # gentle downward arch from crown to edge
            taper = BRIM_T * (1 - 0.35 * t)
            top.append(q + Y * taper)
            bot.append(q - Y * taper)
    V = np.array(top + bot)
    n = cols * rows
    F = []
    idx = lambda j, i, b=0: b * n + j * rows + i   # noqa: E731
    for j in range(cols - 1):
        for i in range(rows - 1):
            F.append([idx(j, i), idx(j, i + 1), idx(j + 1, i + 1), idx(j + 1, i)])
            F.append([idx(j, i, 1), idx(j + 1, i, 1), idx(j + 1, i + 1, 1), idx(j, i + 1, 1)])
        for i in (0, rows - 1):                       # back + front rims
            F.append([idx(j, i), idx(j + 1, i), idx(j + 1, i, 1), idx(j, i, 1)])
    for j in (0, cols - 1):                           # side rims
        for i in range(rows - 1):
            F.append([idx(j, i), idx(j, i + 1), idx(j, i + 1, 1), idx(j, i, 1)])
    o = C.mesh_obj("hat_brim", V, F, mat)
    C.fix_normals(o)
    return o


def build_cap(base):
    f_head, center, mats = base.f_head, base.center, base.mats
    crown_out = crown_out_fn(f_head)

    def crown_f(P):
        return C.smax_v(crown_out(P), K.band_y(P) - P[:, 1], 0.008)
    crown = C.blob("hat_crown", crown_f, center + np.array([0, 0.085, -0.01]), (0.2, 0.12, 0.2), mats["hat"], res=7,
                   relax=4)
    c, X, Y, Z = brim_frame(crown_out, center)

    brim = brim_mesh(crown_f, f_head, (c, X, Y, Z), mats["hat"])
    top = center + np.array([0, 1, 0]) * C.surface_along(crown_out, center, np.array([[0, 1.0, 0]]))[0]
    bc = top + np.array([0, 0.003, 0])
    bf = C.sd_ellipsoid(bc, (0.012, 0.0065, 0.012))
    button = C.blob("hat_button", bf, bc, (0.012, 0.0065, 0.012), mats["hat"], res=2, relax=1)
    objs = [crown, brim, button]
    # RAISED panel seams (Q53): welted ridges from the band up to the button
    for i, a in enumerate(SEAM_AZ):
        pts = []
        for el in np.radians(np.linspace(0, 84, 11)):
            d = H.dir_of(a, el)
            r = C.surface_along(crown_f, center, d[None])[0]
            p = center + d * r
            if p[1] < K.band_y(p[None])[0] + 0.004:
                continue
            pts.append(p + C.normals(crown_f, p[None])[0] * 0.0008)
        if len(pts) >= 3:
            objs.append(C.tube(f"hat_seam_{i}", pts, [(0.0034, 0.0026)] * len(pts), mats["hat"], segs=4,
                               ups=[C.normals(crown_f, q[None])[0] for q in pts]))
    # eyelets: one per panel, ~2/3 up the crown
    for i, az in enumerate(SEAM_AZ - np.pi / 6):
        d = H.dir_of(az, math.radians(52))
        r = C.surface_along(crown_out, center, d[None])[0]
        p = center + d * r
        n = C.normals(crown_out, p[None])[0]
        t1 = np.cross(n, [0, 1.0, 0])
        t1 /= np.linalg.norm(t1)
        R = np.stack([t1, np.cross(t1, n), n])
        ef = C.local(C.sd_ellipsoid((0, 0, 0), (0.0048, 0.0048, 0.0026)), p, R[0], R[1], R[2])
        objs.append(C.blob(f"hat_eyelet_{i}", ef, p, (0.0048, 0.0048, 0.0026), mats["hat"], res=1, relax=0, R=R))
    for o in objs:
        o["socket"] = "head-top"
        o["layer"] = 4
    return objs, (c, X, Y, Z), center


def cap_relief(frame, center):
    c, X, Y, Z = frame

    def crown(P, N):
        q = P - center
        az = np.arctan2(q[:, 0], q[:, 2])
        rh = np.hypot(q[:, 0], q[:, 2])
        h = 0.00004 * NMP.value_noise(P, 800.0)
        above = np.clip((P[:, 1] - 0.85) / 0.02, 0, 1)
        for a in SEAM_AZ:
            dd = np.angle(np.exp(1j * (az - a))) * rh               # arc distance to the seam
            h += (NMP.seam(dd, depth=0.0006, width=0.0014)
                  + NMP.stitch_line(dd - 0.0035, P[:, 1], depth=0.00025)
                  + NMP.stitch_line(dd + 0.0035, P[:, 1], depth=0.00025)) * above
        # sweatband stitch just above the crown edge
        h += NMP.stitch_line(P[:, 1] - (K.band_y(P) + 0.006), az * 0.1, depth=0.0002)
        return h

    def brim(P, N):
        x, y, z = brim_local(P, c, X, Y, Z)
        e = np.sqrt((x / BRIM_RX) ** 2 + (np.maximum(z, 0) / BRIM_RZ) ** 2)
        dist = (1 - e) * BRIM_RZ                                    # ~distance in from the brim edge
        s = np.arctan2(x, z) * 0.08
        h = 0.00004 * NMP.value_noise(P, 800.0)
        for k in range(4):                                          # concentric stitch rows
            h += NMP.stitch_line(dist - (0.006 + 0.0045 * k), s, depth=0.00028) * (z > 0.006)
        return h
    return {"hat_crown": NMP.NM(crown, 1024), "hat_brim": NMP.NM(brim, 512)}


def cap(base):
    objs, frame, center = build_cap(base)
    for o in objs:
        PL.rigid(o, base, "Head")
        C.add_subsurf(o, 0, 2)
        RG.order_modifiers(o)
    return PL.Part("hat", "v2-cap", "Baseball cap", objs, decimate={}, lod=0.6,
                   lod_drop=("hat_seam", "hat_eyelet"),           # lod1: seams/eyelets from the normal map only
                   lod_ratio={"hat_crown": 0.85, "hat_brim": 0.85},
                   normal_maps=cap_relief(frame, center))


PRESETS = [cap]


def build(base):
    return [f(base) for f in PRESETS]


if __name__ == "__main__":
    PL.main("hats", build)
