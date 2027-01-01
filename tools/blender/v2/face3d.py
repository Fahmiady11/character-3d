"""Q67 3D face (replaces the 2D atlas plate): glossy bead eyes, clay pill brows, a sculpted mouth sheet with a
tongue, all driven by ARKit-named morph targets.

Every feature is PARAMETRIC: `build_*(params)` returns vertex positions for one fixed topology, so a morph
target = build(params of that pose) - build(neutral). Features are projected onto the head SDF, ride the Head
bone (rigid) and receive the body's head_* / frame_* / body_* keys by nearest-surface transfer (like any part).
Body-mesh keys (jawOpen chin drop, cheekPuff, cheekSquint) are returned separately by `body_face_deltas`.

ARKit side convention: <name>Left = the character's own left = +x (the character faces +z).
"""
import math

import numpy as np

import common as C

HEAD_C = np.array([0.0, 0.785, -0.005])    # = body.HEAD_C (kept local: no bpy-heavy import at module load)

ARKIT = ["eyeBlinkLeft", "eyeBlinkRight", "eyeWideLeft", "eyeWideRight", "eyeSquintLeft", "eyeSquintRight",
         "browDownLeft", "browDownRight", "browInnerUp", "browOuterUpLeft", "browOuterUpRight",
         "jawOpen", "mouthClose", "mouthSmileLeft", "mouthSmileRight", "mouthFrownLeft", "mouthFrownRight",
         "mouthPucker", "mouthFunnel", "mouthLeft", "mouthRight", "cheekPuff", "cheekSquintLeft",
         "cheekSquintRight", "tongueOut"]

# ---------------------------------------------------------------------------------------- layout (Q62) ----
EYE_X, EYE_Y = 0.074, 0.754
EYE_R = np.array([0.0220, 0.0295, 0.0090])     # bead half-axes (side, up, out); ~2 mm sunk into the skin
EYE_SINK = 0.0025
BROW_X, BROW_Y, BROW_HALF = 0.074, 0.818, 0.025
BROW_R = [0.0083, 0.0106, 0.0113, 0.0106, 0.0083]   # Q67 review: +15 %    # thick short clay pill
BROW_LIFT = 0.0030                                   # centre line above the skin
MOUTH_Y, MOUTH_W, MOUTH_SMILE = 0.688, 0.031, 0.007
MOUTH_LIFT, TONGUE_LIFT = 0.0007, 0.0011
MOUTH_NC, MOUTH_NR = 21, 7                           # sheet grid (columns across, rows lip-to-lip)


def _frame(n):
    up = np.array([0, 1.0, 0])
    side = np.cross(up, n)
    side /= np.linalg.norm(side)
    up2 = np.cross(n, side)
    return side, up2


def surf(f_head, xy, z=0.16):
    """Head surface points/normals for face-plane coordinates xy (n,2) (projected along rays from HEAD_C)."""
    xy = np.atleast_2d(xy)
    D = np.column_stack([xy[:, 0], xy[:, 1] - HEAD_C[1], np.full(len(xy), z)])
    D /= np.linalg.norm(D, axis=1, keepdims=True)
    r = C.surface_along(f_head, HEAD_C, D)
    P = HEAD_C + D * r[:, None]
    return P, C.normals(f_head, P)


# ------------------------------------------------------------------------------------------------ eyes ----
class Eye:
    def __init__(self, f_head, s, res=4):
        self.s = s
        U, self.F = C.cube_sphere(res)
        self.U = U
        p, n = surf(f_head, [[s * EYE_X, EYE_Y]], z=0.155)
        self.p, self.n = p[0], n[0]
        self.side, self.up = _frame(self.n)
        self.HU, self.HF = C.cube_sphere(1)

    def build(self, blink=0.0, wide=0.0, squint=0.0):
        rx, ry, rz = EYE_R
        L = self.U * EYE_R
        x, y, z = L[:, 0].copy(), L[:, 1].copy(), L[:, 2].copy()
        q = (x / rx) ** 2
        k = 1 + 0.15 * wide
        x, y = x * k, y * k
        # happy squint: lower lid rises -> the bead becomes an arch (flat bottom, round top)
        y = y * (1 - 0.62 * squint) + squint * ry * (0.30 * (1 - q) - 0.22)
        # blink: lid closes to a thin downward-curved arc (clay "sleeping" eye line), slightly flatter
        y = y * (1 - 0.74 * blink) + blink * ry * (-0.30 + 0.34 * q)   # ~2x thicker soft clay arc
        z = z * (1 - 0.25 * blink)
        c = self.p - self.n * EYE_SINK
        return c + np.outer(x, self.side) + np.outer(y, self.up) + np.outer(z, self.n)

    HL_UV, HL_R = (0.36, 0.40), np.array([0.0042, 0.0048, 0.0016])   # catchlight: upper corner (same side both eyes)

    def build_hl(self, blink=0.0, wide=0.0, squint=0.0):
        """Tiny white catchlight dot on the bead surface; follows wide/squint, collapses into the bead on blink."""
        rx, ry, rz = EYE_R
        k = 1 + 0.15 * wide
        u, v = self.HL_UV[0] * rx, self.HL_UV[1] * ry
        zc = rz * math.sqrt(max(1 - (u / rx) ** 2 - (v / ry) ** 2, 0.0)) + 0.0002
        sc = k * (1 - blink) * (1 - 0.35 * squint)
        v = v * k * (1 - 0.62 * squint) + squint * ry * (0.30 * (1 - (u / rx) ** 2) - 0.22)
        u = u * k
        zc = zc * (1 - blink) + (-0.004) * blink
        L = self.HU * self.HL_R * max(sc, 1e-3)
        c = self.p - self.n * EYE_SINK + self.side * u + self.up * v + self.n * zc
        return c + np.outer(L[:, 0], self.side) + np.outer(L[:, 1], self.up) + np.outer(L[:, 2], self.n)


# ----------------------------------------------------------------------------------------------- brows ----
class Brow:
    """Clay pill: centre line of 5 surface points, rounded (hemispherical) end caps."""
    SEGS, CAP = 8, 2

    def __init__(self, f_head, s):
        self.s, self.f = s, f_head
        n = 5 + 2 * self.CAP
        F = []
        S = self.SEGS
        for i in range(n - 1):
            for j in range(S):
                F.append([i * S + j, i * S + (j + 1) % S, (i + 1) * S + (j + 1) % S, (i + 1) * S + j])
        a, b = n * S, n * S + 1
        for j in range(S):
            F.append([a, (j + 1) % S, j])
            F.append([b, (n - 1) * S + j, (n - 1) * S + (j + 1) % S])
        self.F = F

    def build(self, down=0.0, inner_up=0.0, outer_up=0.0):
        s = self.s
        t = np.linspace(-1, 1, 5)                      # -1 = inner (towards the nose), +1 = outer
        x = s * (BROW_X + t * BROW_HALF)
        y = BROW_Y + 0.005 * (1 - t * t)
        wi, wo = np.clip(-t, 0, 1), np.clip(t, 0, 1)
        y = y - down * (0.0070 + 0.0050 * wi) + inner_up * 0.0110 * (0.35 + 0.65 * wi) + \
            outer_up * 0.0100 * (0.30 + 0.70 * wo)
        x = x - down * s * 0.0030 * wi                 # frown pulls the inner ends together
        y = y + inner_up * 0.0 * t
        P, N = surf(self.f, np.column_stack([x, y]), z=0.15)
        P = P + N * BROW_LIFT
        R = np.array(BROW_R) * (1 + 0.0 * down)
        # tangent frames
        V = []
        S = self.SEGS
        T = np.gradient(P, axis=0)
        T /= np.linalg.norm(T, axis=1, keepdims=True)
        ring_c, ring_r, ring_f = [], [], []
        for k in range(self.CAP, 0, -1):               # inner cap rings
            a = k / (self.CAP + 1) * math.pi / 2
            ring_c.append(P[0] - T[0] * R[0] * math.sin(a))
            ring_r.append(R[0] * math.cos(a))
            ring_f.append(0)
        for i in range(5):
            ring_c.append(P[i])
            ring_r.append(R[i])
            ring_f.append(i)
        for k in range(1, self.CAP + 1):
            a = k / (self.CAP + 1) * math.pi / 2
            ring_c.append(P[4] + T[4] * R[4] * math.sin(a))
            ring_r.append(R[4] * math.cos(a))
            ring_f.append(4)
        for c, r, i in zip(ring_c, ring_r, ring_f):
            t3, nn = T[i], N[i]
            b = np.cross(t3, nn)
            b /= np.linalg.norm(b)
            u = np.cross(b, t3)
            for j in range(S):
                a = 2 * math.pi * j / S
                V.append(c + b * r * math.cos(a) + u * r * 0.62 * math.sin(a))   # flattened against the skin
        V.append(P[0] - T[0] * R[0])
        V.append(P[4] + T[4] * R[4])
        V = np.array(V)
        if s < 0:
            pass
        return V


# ----------------------------------------------------------------------------------------------- mouth ----
class Mouth:
    """Dark sheet between an upper and a lower lip curve, conforming to the face (+ tongue blob)."""

    def __init__(self, f_head, res_tongue=2):
        self.f = f_head
        nc, nr = MOUTH_NC, MOUTH_NR
        F = []
        for i in range(nr - 1):
            for j in range(nc - 1):
                a = i * nc + j
                F.append([a, a + 1, a + nc + 1, a + nc])
        self.F = F
        U, self.TF = C.cube_sphere(res_tongue)
        self.TU = U

    def curves(self, open_=0.0, close=0.0, smile=(0.0, 0.0), frown=(0.0, 0.0), pucker=0.0, funnel=0.0, shift=0.0):
        t = np.linspace(-1, 1, MOUTH_NC)
        w = MOUTH_W * (1 - 0.50 * pucker - 0.45 * funnel) * (1 + 0.16 * (smile[0] + smile[1]) / 2)
        x = shift * 0.010 + w * t
        bow = np.sqrt(np.clip(1 - t * t, 0, 1))
        yc = MOUTH_Y - MOUTH_SMILE * (1 - t * t) * (1 - 0.8 * pucker - 0.8 * funnel)
        cl, cr = np.clip(t, 0, 1) ** 2, np.clip(-t, 0, 1) ** 2       # +x = character's left
        yc = yc + 0.0110 * (smile[0] * cl + smile[1] * cr) - 0.0090 * (frown[0] * cl + frown[1] * cr)
        h = 0.0026 * bow + 0.0006
        h = h * (1 + 0.6 * pucker)
        op = (open_ - close)
        up = yc + h + (0.0022 * op + 0.0010 * pucker + 0.0060 * funnel) * bow ** 0.8
        lo = yc - h - (0.0220 * op + 0.0010 * pucker + 0.0090 * funnel) * bow ** 0.8
        return x, up, lo, yc

    def build(self, **kw):
        tongue = kw.pop("tongue", 0.0)
        x, up, lo, yc = self.curves(**kw)
        v = np.linspace(0, 1, MOUTH_NR)
        X = np.tile(x, MOUTH_NR)
        Y = (up[None, :] * (1 - v[:, None]) + lo[None, :] * v[:, None]).ravel()
        P, N = surf(self.f, np.column_stack([X, Y]))
        sheet = P + N * MOUTH_LIFT
        # tongue: hidden (collapsed under the sheet) unless the mouth opens or tongueOut
        op = kw.get("open_", 0.0) - kw.get("close", 0.0)
        mid = MOUTH_NC // 2
        depth = up[mid] - lo[mid]
        ty = lo[mid] + 0.30 * depth * max(op, 0) / max(op, 1e-6) if op > 0 else lo[mid]
        tw = 0.0115 * min(max(op, 0), 1) + 0.0105 * tongue
        th = 0.0055 * min(max(op, 0), 1) + 0.0105 * tongue
        cy = (ty if op > 0 else yc[mid]) - 0.0070 * tongue
        cx = x[mid]
        pc, nc = surf(self.f, [[cx, cy]])
        pc, nc = pc[0], nc[0]
        side, upv = _frame(nc)
        lift = MOUTH_LIFT * 0.5 + (TONGUE_LIFT - MOUTH_LIFT * 0.5) * min(1.0, max(op, 0) * 4 + tongue * 4)
        L = self.TU * np.array([max(tw, 1e-5), max(th, 1e-5), 0.0012 + 0.0016 * tongue])
        T = pc + nc * lift + np.outer(L[:, 0], side) + np.outer(L[:, 1], upv) + np.outer(L[:, 2] * 0.6, nc)
        return sheet, T


# --------------------------------------------------------------------------------------------- objects ----
POSES = {   # key -> {feature: kwargs}
    "eyeBlinkLeft": {"eyeL": {"blink": 1}}, "eyeBlinkRight": {"eyeR": {"blink": 1}},
    "eyeWideLeft": {"eyeL": {"wide": 1}}, "eyeWideRight": {"eyeR": {"wide": 1}},
    "eyeSquintLeft": {"eyeL": {"squint": 1}}, "eyeSquintRight": {"eyeR": {"squint": 1}},
    "browDownLeft": {"browL": {"down": 1}}, "browDownRight": {"browR": {"down": 1}},
    "browInnerUp": {"browL": {"inner_up": 1}, "browR": {"inner_up": 1}},
    "browOuterUpLeft": {"browL": {"outer_up": 1}}, "browOuterUpRight": {"browR": {"outer_up": 1}},
    "jawOpen": {"mouth": {"open_": 1}}, "mouthClose": {"mouth": {"close": 1}},
    "mouthSmileLeft": {"mouth": {"smile": (1, 0)}}, "mouthSmileRight": {"mouth": {"smile": (0, 1)}},
    "mouthFrownLeft": {"mouth": {"frown": (1, 0)}}, "mouthFrownRight": {"mouth": {"frown": (0, 1)}},
    "mouthPucker": {"mouth": {"pucker": 1}}, "mouthFunnel": {"mouth": {"funnel": 1}},
    "mouthLeft": {"mouth": {"shift": 1}}, "mouthRight": {"mouth": {"shift": -1}},
    "tongueOut": {"mouth": {"tongue": 1}},
}


def build_face(f_head, mats):
    """-> list of (obj, {key: P3 target}) for eyeL, eyeR, browL, browR, mouth, tongue."""
    eyes = {"eyeL": Eye(f_head, 1), "eyeR": Eye(f_head, -1)}
    brows = {"browL": Brow(f_head, 1), "browR": Brow(f_head, -1)}
    mouth = Mouth(f_head)
    out = []
    for nm, e in eyes.items():
        o = C.mesh_obj("eye_" + nm[-1], e.build(), e.F, mats["eye"])
        if e.s < 0:
            C.fix_normals(o)
        keys = {k: e.build(**v[nm]) for k, v in POSES.items() if nm in v}
        out.append((o, keys))
        h = C.mesh_obj("eye_hl_" + nm[-1], e.build_hl(), e.HF, mats["eye_hl"])
        C.fix_normals(h)
        out.append((h, {k: e.build_hl(**v[nm]) for k, v in POSES.items() if nm in v}))
    for nm, b in brows.items():
        o = C.mesh_obj("brow_" + nm[-1], b.build(), b.F, mats["brow"])
        C.fix_normals(o)
        keys = {k: b.build(**v[nm]) for k, v in POSES.items() if nm in v}
        out.append((o, keys))
    s0, t0 = mouth.build()
    om = C.mesh_obj("mouth", s0, mouth.F, mats["mouth"])
    ot = C.mesh_obj("tongue", t0, mouth.TF, mats["tongue"])
    C.fix_normals(ot)
    km, kt = {}, {}
    for k, v in POSES.items():
        if "mouth" in v:
            s1, t1 = mouth.build(**v["mouth"])
            km[k], kt[k] = s1, t1
    out += [(om, km), (ot, kt)]
    # sheet normals face out of the head
    me = om.data
    me.update()
    nb = np.array(me.polygons[len(me.polygons) // 2].normal)           # Blender space -> three (x, z, -y)
    if np.dot(np.array([nb[0], nb[2], -nb[1]]), surf(f_head, [[0, MOUTH_Y]])[1][0]) < 0:   # rev12: was mixed spaces
        me.flip_normals()
    return out


def body_face_deltas(P, N, labels):
    """Body-mesh ARKit keys: jawOpen (chin drops), cheekPuff, cheekSquint L/R. P,N = body rest verts/normals."""
    head = np.array([lb.split("_")[0] == "head" for lb in labels])
    front = head & (P[:, 2] > 0.04)
    out = {}

    def g(cx, cy, r):
        return np.exp(-(((P[:, 0] - cx) ** 2 + (P[:, 1] - cy) ** 2) / (r * r)))

    D = np.zeros_like(P)
    chin = front & (P[:, 1] < MOUTH_Y)
    w = np.clip((MOUTH_Y - P[:, 1]) / 0.03, 0, 1) * np.exp(-(P[:, 0] / 0.07) ** 2)
    D[chin, 1] -= 0.0060 * w[chin]
    out["jawOpen"] = D
    D = np.zeros_like(P)
    for s in (1, -1):
        w = g(s * 0.085, 0.700, 0.030) * front
        D += N * (0.0070 * w)[:, None]
    out["cheekPuff"] = D
    for s, nm in ((1, "cheekSquintLeft"), (-1, "cheekSquintRight")):
        w = g(s * 0.085, 0.722, 0.022) * front
        D = N * (0.0022 * w)[:, None]
        D[:, 1] += 0.0040 * w
        out[nm] = D
    return out


# ----------------------------------------------------------------------------------------------- blush ----
BLUSH_C, BLUSH_Y, BLUSH_R = 0.098, 0.712, (0.024, 0.017)   # cheek disc centre / half-size (UV square)
BLUSH_LIFT, BLUSH_N = 0.0005, (8, 6)


def build_blush(f_head, s):
    """Q67b: one blush grid per cheek, conformed to the skin (+0.5 mm); UVs span 0..1 with the centre = densest
    blush (the builder applies the shared radial alpha map). Returns V, F, UV (per vertex)."""
    nx, ny = BLUSH_N
    u = np.linspace(0, 1, nx + 1)
    v = np.linspace(0, 1, ny + 1)
    U, Vv = np.meshgrid(u, v)
    U, Vv = U.ravel(), Vv.ravel()
    x = s * BLUSH_C + (U - 0.5) * 2 * BLUSH_R[0] * s     # u runs outward on both cheeks (mirror-symmetric UVs)
    y = BLUSH_Y + (Vv - 0.5) * 2 * BLUSH_R[1]
    P, N = surf(f_head, np.column_stack([x, y]), z=0.13)
    P = P + N * BLUSH_LIFT
    F = []
    for j in range(ny):
        for i in range(nx):
            a = j * (nx + 1) + i
            F.append([a, a + 1, a + nx + 2, a + nx + 1] if s > 0 else [a, a + nx + 1, a + nx + 2, a + 1])
    return P, F, np.column_stack([U, Vv])
