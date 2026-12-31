"""v2 accessories proving the fit contract.

Hat (cap): crown = head SDF offset by hair.HAT_INNER (+ shell) above a tilted band, brim in front; the hair's
`hat` morph slides the strip of hair above the band down under the rim and packs the rest into the crown
(hair.add_hat_shape_key), so hair shows below the cap but never pokes through it.
Glasses: round rims in front of the eyes; temples follow the *hair envelope* (ray-cast against the actual hair
meshes) a few mm above it, back to the ear tops, then hook down behind the ears.
"""
import math

import bpy
import numpy as np
from mathutils import Vector

import common as C
import hair as H


from contract import band_y  # noqa: E402,F401  (STABLE hat band, shared with hair under-hat variants)


def build_hat(f_head, center, mats):
    """Baseball cap: snug crown (head + HAT_INNER + shell) above the band, six panel seams, top button, curved
    thick brim tucked into the crown front."""
    shell = 0.0055
    def crown_out(P):
        front = np.clip(P[:, 2] / 0.15, 0, 1) * np.clip((P[:, 1] - 0.83) / 0.07, 0, 1)
        return f_head(P) - (H.HAT_INNER + shell + 0.014 * front)

    def crown_f(P):
        d = C.smax_v(crown_out(P), band_y(P) - P[:, 1], 0.010)
        # shallow panel seams (6 grooves from the top button down)
        q = P - center
        az = np.arctan2(q[:, 0], q[:, 2])
        seam = np.abs(((az + np.pi / 6) % (np.pi / 3)) - np.pi / 6)
        groove = np.clip(1 - seam / 0.05, 0, 1) ** 2 * 0.0018 * np.clip((P[:, 1] - 0.86) / 0.04, 0, 1)
        return d + groove
    crown = C.blob("hat_crown", crown_f, center + np.array([0, 0.085, -0.01]), (0.2, 0.1, 0.2), mats["hat"], res=8,
                   relax=4)
    by = band_y(np.array([[0, 0, 0.16]]))[0]
    zf = C.surface_along(crown_out, np.array([0, by + 0.004, 0.0]), np.array([[0, 0, 1.0]]))[0]
    c = np.array([0, by - 0.002, zf + 0.040])
    tilt = math.radians(12)
    Y = np.array([0, math.cos(tilt), math.sin(tilt)])
    Z = np.array([0, -math.sin(tilt), math.cos(tilt)])
    X = np.array([1.0, 0, 0])
    plate0 = C.sd_ellipsoid((0, 0, 0), (0.100, 0.0105, 0.078))

    def plate_local(Q):
        Q = Q.copy()
        Q[:, 1] += 2.4 * Q[:, 0] ** 2      # curved brim (sides bend down)
        return plate0(Q)
    plate = C.local(plate_local, c, X, Y, Z)
    brim_f = lambda P: C.smax_v(plate(P), -(f_head(P) - 0.012), 0.004)  # noqa: E731
    brim = C.blob("hat_brim", brim_f, c, (0.125, 0.02, 0.08), mats["hat"], res=7, relax=3, R=np.stack([X, Y, Z]))
    top = center + np.array([0, 1, 0]) * (C.surface_along(crown_out, center, np.array([[0, 1.0, 0]]))[0])
    bf = C.sd_ellipsoid(top + np.array([0, 0.002, 0]), (0.011, 0.006, 0.011))
    button = C.blob("hat_button", bf, top, (0.011, 0.006, 0.011), mats["hat"], res=2, relax=1)
    objs = [crown, brim, button]
    for o in objs:
        o["socket"] = "head-top"
        o["layer"] = 4
    return objs


def build_glasses(f_head, center, eye_pts, hair_objs, mats):
    from mathutils.bvhtree import BVHTree
    dg = bpy.context.evaluated_depsgraph_get()
    verts, polys = [], []
    for o in hair_objs:
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        b = len(verts)
        verts += [o.matrix_world @ v.co for v in me.vertices]
        polys += [[b + i for i in p.vertices] for p in me.polygons]
        ev.to_mesh_clear()
    hair_bvh = BVHTree.FromPolygons(verts, polys)

    def envelope_at(origin, out_dir):
        """Outermost hair/ear/head surface along out_dir from `origin` (three)."""
        d = np.asarray(out_dir, float)
        d /= np.linalg.norm(d)
        r_head = C.surface_along(f_head, origin, d[None])[0]
        start = C.to_bl(origin + d * 0.4)
        hit = hair_bvh.ray_cast(start, -C.to_bl(d), 0.4)
        r_hair = 0.4 - hit[3] if hit[0] is not None else 0.0
        return max(r_head, r_hair)

    def envelope(p_three, out_dir):
        """Outermost hair/head surface along out_dir (three) from the head centre, through p."""
        d = np.asarray(out_dir, float)
        d /= np.linalg.norm(d)
        r_head = C.surface_along(f_head, center, d[None])[0]
        start = C.to_bl(center + d * 0.5)
        hit = hair_bvh.ray_cast(start, -C.to_bl(d), 0.5)
        r_hair = 0.5 - hit[3] if hit[0] is not None else 0.0
        return max(r_head, r_hair)

    objs = []
    R_RIM = 0.032
    rim_centres = []
    for s, (p, n) in eye_pts.items():
        c = p + n * 0.023 + np.array([0, 0.002, 0])
        rim_centres.append((s, c, n))
        o = C.torus(f"glasses_rim_{'L' if s > 0 else 'R'}", c, n, R_RIM, 0.0058, 0.0050, mats["glasses"], segs=28,
                    tsegs=6)
        objs.append(o)
    # bridge
    (sa, ca, na), (sb, cb, nb) = rim_centres
    pa = ca + np.array([-sa * R_RIM, 0.004, 0])
    pb = cb + np.array([-sb * R_RIM, 0.004, 0])
    mid = 0.5 * (pa + pb) + np.array([0, 0.006, 0.004])
    bz = [(1 - t) ** 2 * np.asarray(pa) + 2 * t * (1 - t) * (2 * np.asarray(mid) - (np.asarray(pa) + np.asarray(pb)) / 2)
          + t * t * np.asarray(pb) for t in np.linspace(0, 1, 9)]                  # quadratic through mid
    objs.append(C.tube("glasses_bridge", bz, [0.0045] * len(bz), mats["glasses"], segs=8))
    # temples: hug the HEAD SKIN (not the hair: hair hides them, and the hat morph moves hair away), straight
    # back from the hinge, rising to pass just above the ear root, then hooking down behind the ear. Built for
    # the +X side and mirrored, so both sides are exactly symmetric.
    CLEAR = 0.0045                                   # skin -> temple axis (tube radius 4 mm -> 0.5 mm gap)
    _, c_l, _ = next(rc for rc in rim_centres if rc[0] > 0)
    hinge = c_l + np.array([R_RIM, 0.002, 0])

    def skin_r(o3, d):
        return C.surface_along(f_head, o3, np.asarray(d, float)[None])[0]

    hd = hinge - center
    hinge_clear = np.linalg.norm(hd) - skin_r(center, hd / np.linalg.norm(hd))
    pts = [hinge]
    y0, y1 = hinge[1], 0.828                          # exported ear tips reach y 0.819 (front edge at az ~1.48)
    for az in np.linspace(0.95, 1.95, 24):
        t = (az - 0.95) / 1.0
        u = np.clip((az - 1.02) / (1.42 - 1.02), 0, 1)
        y = y0 + (y1 - y0) * u * u * (3 - 2 * u)      # level from the hinge, rising over the ear root
        d = H.dir_of(az, 0.0)
        o3 = np.array([center[0], y, center[2]])
        k = min(1.0, t / 0.4)
        k = k * k * (3 - 2 * k)
        clr = hinge_clear * (1 - k) + CLEAR * k
        pts.append(o3 + d * (skin_r(o3, d) + clr))
    for az, y in ((2.03, 0.812), (2.12, 0.790)):      # hook down behind the ear (ear back edge at az ~1.86)
        d = H.dir_of(az, 0.0)
        o3 = np.array([center[0], y, center[2]])
        pts.append(o3 + d * (skin_r(o3, d) + CLEAR))
    for s_ in (1, -1):
        P = [np.array([s_ * p[0], p[1], p[2]]) for p in pts]
        objs.append(C.tube(f"glasses_temple_{'L' if s_ > 0 else 'R'}", P, [0.0040] * len(P), mats["glasses"], segs=6))
    for o in objs:
        o["socket"] = "face"
        o["layer"] = 5
    return objs
