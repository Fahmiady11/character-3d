"""Baked tangent-space NORMAL MAPS for catalog parts (SPEC Q53b): fine relief (weave, knit, rib, stitching, clay
pores) carried by a normal texture in the GLB, never by colour, so region recolouring keeps working.

High-detail version = an analytic height field h(P, N) in three space (metres, + = out of the surface) evaluated
on the export-LOD mesh. Per object:
  1. UV unwrap (smart project; `follow_seams` objects keep the cylindrical unwrap of their seams);
  2. bake texel positions + smooth normals (object space) with Cycles EMIT;
  3. numpy: surface gradient of h by central differences -> perturbed object-space normal per texel;
  4. Cycles NORMAL bake (tangent space, MikkTSpace = what glTF/three expect) of that object-space map through a
     Normal Map node -> the shipped tangent-space map (8 bit, dilated margin);
  5. the object's materials become per-object copies `<region>.nm_<obj>` with Image -> Normal Map -> BSDF Normal,
     which the glTF exporter writes as material.normalTexture (embedded, WebP).

Height helpers (`stitch_line`, `weave`, `pores`, ...) live here so every category shares the same look.
"""
import math

import bpy
import numpy as np

import common as C

# --------------------------------------------------------------------------------------------- spec ----


class NM:
    """Normal-map request for objects whose source name starts with a prefix (Part.normal_maps)."""

    def __init__(self, height, size=1024, margin=8, eps=0.00025, strength=1.0, max_tilt=0.45):
        self.height = height      # (P3 (n,3), N3 (n,3)) -> (n,) metres
        self.size = size
        self.margin = margin
        self.eps = eps
        self.strength = strength
        self.max_tilt = max_tilt  # clamp |xy| of the tangent normal (kills island-edge / degenerate-uv outliers)


# ------------------------------------------------------------------------------------------- bakes ----

def _cycles():
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        sc.cycles.device = "GPU"
    except Exception:  # noqa: BLE001  CPU fallback
        pass
    sc.cycles.samples = 1
    sc.cycles.use_denoising = False
    return sc


def unwrap(obj, island_margin=0.006):
    """Smart-project UVs (angle limit 66 deg) packed into one tile; replaces any existing UV map."""
    me = obj.data
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    me.uv_layers.new(name="UVMap")
    bpy.ops.object.select_all(action="DESELECT")
    obj.hide_set(False)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=island_margin, area_weight=0.0,
                             correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")


def _image(name, size, float_buffer, color=(0, 0, 0, 0)):
    old = bpy.data.images.get(name)
    if old is not None:
        bpy.data.images.remove(old)
    img = bpy.data.images.new(name, size, size, alpha=True, float_buffer=float_buffer)
    img.colorspace_settings.name = "Non-Color"
    img.generated_color = color
    px = np.tile(np.array(color, np.float32), size * size)
    img.pixels.foreach_set(px)
    return img


def _bake_mat(name, build):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    build(nt, out)
    return m


def _with_material(obj, mat, fn):
    """Run fn() with every material slot of obj temporarily set to mat (armature deform off)."""
    saved = [s.material for s in obj.material_slots]
    if not saved:
        obj.data.materials.append(mat)
    for s in obj.material_slots:
        s.material = mat
    arms = [m for m in obj.modifiers if m.type == "ARMATURE"]
    for m in arms:
        m.show_viewport = m.show_render = False
    keys = obj.data.shape_keys
    if keys:
        for kb in keys.key_blocks:
            kb.value = 0.0
    try:
        fn()
    finally:
        for m in arms:
            m.show_viewport = m.show_render = True
        if saved:
            for s, m in zip(obj.material_slots, saved):
                s.material = m
        else:
            obj.data.materials.clear()


def _bake(obj, kind, margin, normal_space="TANGENT"):
    hr = obj.hide_render
    obj.hide_render = False
    try:
        _bake1(obj, kind, margin, normal_space)
    finally:
        obj.hide_render = hr


def _bake1(obj, kind, margin, normal_space):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    sc = bpy.context.scene
    sc.render.bake.margin = margin
    sc.render.bake.margin_type = "EXTEND"
    sc.render.bake.use_clear = False
    sc.render.bake.target = "IMAGE_TEXTURES"
    if kind == "NORMAL":
        sc.render.bake.normal_space = normal_space
        sc.render.bake.normal_r, sc.render.bake.normal_g, sc.render.bake.normal_b = "POS_X", "POS_Y", "POS_Z"
    bpy.ops.object.bake(type=kind, margin=margin, use_clear=False)


def _emit_mat(name, img, which):
    """Emission = object-space position (+OFS) or normal (*0.5+0.5), written into img."""
    def build(nt, out):
        tc = nt.nodes.new("ShaderNodeTexCoord")
        em = nt.nodes.new("ShaderNodeEmission")
        if which == "P":
            add = nt.nodes.new("ShaderNodeVectorMath")
            add.operation = "ADD"
            add.inputs[1].default_value = (POS_OFS, POS_OFS, POS_OFS)
            nt.links.new(tc.outputs["Object"], add.inputs[0])
            nt.links.new(add.outputs[0], em.inputs["Color"])
        else:
            ma = nt.nodes.new("ShaderNodeVectorMath")
            ma.operation = "MULTIPLY_ADD"
            ma.inputs[1].default_value = (0.5, 0.5, 0.5)
            ma.inputs[2].default_value = (0.5, 0.5, 0.5)
            nt.links.new(tc.outputs["Normal"], ma.inputs[0])
            nt.links.new(ma.outputs[0], em.inputs["Color"])
        nt.links.new(em.outputs[0], out.inputs["Surface"])
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = img
        nt.nodes.active = tex
    return _bake_mat(name, build)


POS_OFS = 4.0


def _px(img):
    a = np.zeros(img.size[0] * img.size[1] * 4, np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(img.size[1], img.size[0], 4)


def _dilate(V, mask, iters):
    """Fill uncovered texels from covered neighbours (keeps seams from bleeding the background)."""
    V = V.copy()
    m = mask.copy()
    for _ in range(iters):
        acc = np.zeros_like(V)
        cnt = np.zeros(m.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, -1), (1, -1), (-1, 1)):
            mm = np.roll(np.roll(m, dy, 0), dx, 1)
            acc += np.roll(np.roll(V, dy, 0), dx, 1) * mm[..., None]
            cnt += mm
        grow = (~m) & (cnt > 0)
        V[grow] = acc[grow] / cnt[grow][:, None]
        m = m | grow
        if m.all():
            break
    return V


def bake_normal_map(obj, spec, name=None):
    """Unwrap obj and give it a baked tangent-space normal map from spec.height. Returns the image."""
    name = name or obj.name
    _cycles()
    if not obj.data.uv_layers or obj.get("cb_keep_uv") is None:
        unwrap(obj)
    S = spec.size
    img_p = _image(f"_nm_P_{name}", S, True)
    img_n = _image(f"_nm_N_{name}", S, True)
    for img, which in ((img_p, "P"), (img_n, "N")):
        m = _emit_mat(f"_nm_emit_{which}_{name}", img, which)
        _with_material(obj, m, lambda: _bake(obj, "EMIT", 0))
        bpy.data.materials.remove(m)
    A = _px(img_p)
    Nn = _px(img_n)
    mask = A[..., 3] > 0.5
    Pb = A[..., :3][mask] - POS_OFS                      # Blender object space
    Nb = Nn[..., :3][mask] * 2 - 1
    Nb /= np.maximum(np.linalg.norm(Nb, axis=1, keepdims=True), 1e-9)
    P3, N3 = C.np_from_bl(Pb), C.np_from_bl(Nb)
    e = spec.eps
    g = np.zeros_like(P3)
    for k in range(3):
        d = np.zeros(3)
        d[k] = e
        g[:, k] = (spec.height(P3 + d, N3) - spec.height(P3 - d, N3)) / (2 * e)
    g *= spec.strength
    gs = g - (g * N3).sum(1, keepdims=True) * N3          # surface gradient
    n2 = N3 - gs
    n2 /= np.maximum(np.linalg.norm(n2, axis=1, keepdims=True), 1e-9)
    nb = C.np_to_bl(n2)
    OBJ = np.zeros((S, S, 3), np.float32)
    OBJ[mask] = nb
    full = np.zeros((S, S, 3), np.float32)
    full[mask] = Nb
    OBJ = _dilate(OBJ, mask, 6)
    full = _dilate(full, mask, 6)
    filled = np.linalg.norm(OBJ, axis=2) > 0.5
    OBJ[~filled] = full[~filled] if filled.any() else 0
    enc = np.concatenate([OBJ * 0.5 + 0.5, np.ones((S, S, 1), np.float32)], 2)
    img_o = _image(f"_nm_O_{name}", S, True)
    img_o.pixels.foreach_set(enc.ravel())
    bpy.data.images.remove(img_p)
    bpy.data.images.remove(img_n)
    # object-space map -> tangent space (MikkTSpace) via Cycles
    out = _image(f"nm_{name}", S, False, color=(0.5, 0.5, 1.0, 1.0))

    def build(nt, o):
        tx = nt.nodes.new("ShaderNodeTexImage")
        tx.image = img_o
        tx.interpolation = "Closest"
        nmn = nt.nodes.new("ShaderNodeNormalMap")
        nmn.space = "OBJECT"
        bs = nt.nodes.new("ShaderNodeBsdfDiffuse")
        nt.links.new(tx.outputs["Color"], nmn.inputs["Color"])
        nt.links.new(nmn.outputs["Normal"], bs.inputs["Normal"])
        nt.links.new(bs.outputs[0], o.inputs["Surface"])
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = out
        nt.nodes.active = t
    m = _bake_mat(f"_nm_tan_{name}", build)
    _with_material(obj, m, lambda: _bake(obj, "NORMAL", spec.margin))
    bpy.data.materials.remove(m)
    bpy.data.images.remove(img_o)
    T = _px(out)
    v = T[..., :3] * 2 - 1
    xy = np.linalg.norm(v[..., :2], axis=2)
    k = np.minimum(1.0, spec.max_tilt / np.maximum(xy, 1e-9))
    v[..., :2] *= k[..., None]
    v[..., 2] = np.sqrt(np.clip(1 - (v[..., :2] ** 2).sum(2), 0, 1))
    T[..., :3] = v * 0.5 + 0.5
    T[..., 3] = 1.0
    out.pixels.foreach_set(T.ravel())
    print(f"[nm] {name}: {S}px, covered {mask.mean():.0%}, tilt p50 {np.median(xy[mask]):.4f} "
          f"p99 {np.percentile(xy[mask], 99):.4f}, clamped {(k < 1).sum()}", flush=True)
    out.pack()
    attach_normal_map(obj, out, name)
    return out


def attach_normal_map(obj, img, tag):
    """Per-object material copies (same region prefix) with the normal texture wired for the glTF exporter."""
    for slot in obj.material_slots:
        src = slot.material
        if src is None:
            continue
        region = src.name.split(".")[0]
        m = src.copy()
        m.name = f"{region}.nm_{tag}"[:60]
        nt = m.node_tree
        bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
        tx = nt.nodes.new("ShaderNodeTexImage")
        tx.image = img
        nmn = nt.nodes.new("ShaderNodeNormalMap")
        nmn.space = "TANGENT"
        nmn.uv_map = "UVMap"
        nt.links.new(tx.outputs["Color"], nmn.inputs["Color"])
        nt.links.new(nmn.outputs["Normal"], bsdf.inputs["Normal"])
        slot.material = m


# ------------------------------------------------------------------------------------- height kit ----
# All take three-space points P (n,3) and return heights in metres. Combine by adding.

def hash3(I):
    """Deterministic pseudo-random [0,1) per integer lattice point (n,3 int)."""
    I = I.astype(np.int64)
    h = (I[:, 0] * 73856093) ^ (I[:, 1] * 19349663) ^ (I[:, 2] * 83492791)
    h = (h ^ (h >> 13)) * 1274126177
    return ((h ^ (h >> 16)) & 0xFFFF) / 65536.0


def value_noise(P, scale):
    """Smooth 3D value noise in [-1, 1] with feature size ~1/scale metres."""
    Q = P * scale
    I = np.floor(Q)
    F = Q - I
    W = F * F * (3 - 2 * F)
    acc = 0.0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (W[:, 0] if dx else 1 - W[:, 0]) * (W[:, 1] if dy else 1 - W[:, 1]) * \
                    (W[:, 2] if dz else 1 - W[:, 2])
                acc = acc + w * hash3(I + np.array([dx, dy, dz]))
    return acc * 2 - 1


def pores(P, k=1.0):
    """Clay skin (body-sheet heads): soft hand-pressed unevenness (~1.5 cm + ~4 mm), sparse fine pores and
    faint fingerprint ridges in patches. Low slopes (~0.03-0.06 rad): a clay sheen, never bumpy."""
    smudge = 3.5e-4 * value_noise(P + 5.3, 70.0) + 4.0e-5 * value_noise(P + 3.1, 260.0)
    pits = -1.4e-5 * np.clip((value_noise(P, 1400.0) - 0.35) / 0.65, 0, 1)
    patch = np.clip(value_noise(P + 1.3, 45.0) * 1.6, 0, 1)
    ridge = 0.9e-5 * np.sin(value_noise(P + 7.7, 90.0) * 40.0) * patch
    return k * (smudge + pits + ridge)


def clay(P, k=1.0):
    """Q62 hand-made clay finish for garments / hair: soft hand-pressed lumps (~1.5 cm + ~5 mm) and faint
    fingerprint ridges in patches. Add to any relief height function (relief only, region colours unaffected)."""
    lumps = 3.0e-4 * value_noise(P + 2.1, 60.0) + 6.0e-5 * value_noise(P + 4.4, 200.0)
    patch = np.clip(value_noise(P + 9.1, 40.0) * 1.8 - 0.2, 0, 1)
    ridge = 1.6e-5 * np.sin(value_noise(P + 7.7, 90.0) * 45.0) * patch
    return k * (lumps + ridge)


def with_clay(specs, k=1.0):
    """Wrap every NM spec of a Part.normal_maps dict so its height also carries the clay finish."""
    out = {}
    for key, sp in specs.items():
        h = sp.height
        out[key] = NM(lambda P, N, h=h: h(P, N) + clay(P, k), sp.size, sp.margin, sp.eps, sp.strength, sp.max_tilt)
    return out


def band(d, w, soft=0.5):
    """Smooth 1 inside |d| < w, 0 outside (soft edge as fraction of w)."""
    a = np.abs(d)
    t = np.clip((w - a) / max(w * soft, 1e-9), 0, 1)
    return t * t * (3 - 2 * t)


STITCH_GAIN = 2.0


def stitch_line(d, s, depth=0.00035, width=0.0011, pitch=0.0042, dash=0.62):
    """Running stitch along a curve: d = signed distance to the line (m), s = arc-length coordinate (m).
    A shallow groove + raised dashes (thread) every `pitch`."""
    depth, width = depth * STITCH_GAIN, width * 1.3     # read at chibi scale (renders + app distance)
    groove = -0.45 * depth * band(d, width * 1.4)
    ph = (s / pitch) % 1.0
    on = band(ph - 0.5, dash / 2, 0.35)
    thread = depth * band(d, width * 0.55, 0.9) * on
    return groove + thread


def weave_twill(u, v, amp=0.00012, pitch=0.0016):
    """Denim twill: diagonal ribs + fine cross threads in a local (u, v) surface frame (m)."""
    diag = np.sin(2 * np.pi * (u + v) / (pitch * 1.6))
    cross = np.sin(2 * np.pi * u / pitch) * np.sin(2 * np.pi * v / pitch)
    return amp * (0.75 * diag + 0.25 * cross)


def knit_rib(along, amp=0.00025, pitch=0.0030):
    """Rib knit: rounded parallel ridges (along = coordinate across the ribs, m)."""
    return amp * (np.abs(np.sin(np.pi * along / pitch)) * 2 - 1)


def jersey(P, amp=0.00004):
    """Cotton jersey: very fine soft noise (t-shirt body)."""
    return amp * (value_noise(P, 900.0) * 0.6 + value_noise(P + 2.0, 2200.0) * 0.4)


def polyline(P, L, closed=True, chunk=200000):
    """Distance from points P (n,3) to the polyline L (m,3) and the arc-length coordinate of the closest point.
    Returns (d (n,), s (n,))."""
    L = np.asarray(L, float)
    A = L if closed else L[:-1]
    B = np.roll(L, -1, 0) if closed else L[1:]
    AB = B - A
    seg = np.linalg.norm(AB, axis=1)
    s0 = np.concatenate([[0], np.cumsum(seg)[:-1]])
    dmin = np.full(len(P), np.inf)
    smin = np.zeros(len(P))
    for i in range(0, len(P), chunk):
        Q = P[i:i + chunk]
        AP = Q[:, None, :] - A[None]
        t = np.clip((AP * AB[None]).sum(2) / np.maximum(seg ** 2, 1e-12)[None], 0, 1)
        D = np.linalg.norm(AP - t[..., None] * AB[None], axis=2)
        k = D.argmin(1)
        r = np.arange(len(Q))
        dmin[i:i + chunk] = D[r, k]
        smin[i:i + chunk] = s0[k] + t[r, k] * seg[k]
    return dmin, smin


def seam(d, depth=0.0005, width=0.0012):
    """Sewn seam: a soft groove (fabric pulled in) with slightly puffed sides."""
    depth = depth * 1.5
    return -depth * band(d, width, 0.9) + 0.35 * depth * (band(d, width * 2.6, 0.9) - band(d, width * 1.2, 0.9))
