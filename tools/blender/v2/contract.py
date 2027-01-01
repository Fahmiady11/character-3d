"""STABLE asset contract shared by every catalog category script (no bpy import: usable from plain python).

Change this file only with the orchestrator's OK - every category worker depends on it. See
docs/ASSET-PRODUCTION.md for the full contract (regions/colours, layers, budgets, checks).
"""
import hashlib
import json
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
PARTS_DIR = os.path.join(ROOT, "public", "parts", "v2")
FRAGMENT_VERSION = 3

# category (one entry script tools/blender/v2/cat_<category>.py each) -> slot(s) it owns exclusively
CATEGORY_SLOTS = {
    "body": ["body"], "tops": ["top"], "bottoms": ["bottom"], "shoes": ["shoes"], "outer": ["outer"],
    "hair": ["hair"], "hats": ["hat"], "glasses": ["glasses"], "back": ["back"], "handheld": ["handheld"],
}
SLOTS = [s for v in CATEGORY_SLOTS.values() for s in v]

# export triangle budgets per part (hair: the heavier of its no-hat / under-hat variants). Character worst case
# (body after culling + one of each) must stay < 25k: src/parts/glb/glb.test.ts checks it in the builder.
BUDGET = {"body": 12800, "top": 3000, "bottom": 3000, "shoes": 2400, "outer": 2500, "hair": 5000, "hat": 2200,
          "glasses": 1500, "back": 2000, "handheld": 1000}
# per-preset overrides (user-approved): SPEC Q71 hoodie = outer-ish top (hood + pocket + strings)
PART_BUDGET = {"v2-hoodie": 3500, "v2-button-up": 3500}   # Q71 hoodie, Q71b button-up

# layer contract: parts of these slots hide the body skin they cover (list of body vertex ids, see coverBody)
COVERING_SLOTS = ("top", "bottom", "shoes", "outer")
# colour regions = material base names (Blender "main.003" -> region "main"); the builder recolours by region
REGIONS = ("skin", "main", "accent", "detail", "hair", "eye", "face")
# morph targets on the body, transferred to every part (names in the GLB: body_<t>, head_<s>)
BODY_TYPES = ["slender", "muscular", "chubby", "toddler"]        # neutral = basis
HEAD_SHAPES = ["oval", "chubby", "square", "heart", "toddler"]   # round = basis
BODY_FRAMES = ["female"]                                         # male = basis (Q58); GLB name frame_<f>

# hats: every hat's crown starts at this band; hair styles provide an under-hat variant that stays below it
HAT_INNER = 0.020      # hat crown inner surface = head surface + this; hair inside the crown stays thinner


def band_y(P):
    """Hat band height (three space, m) at points P: low at the back, at the upper forehead in front."""
    P = np.asarray(P, float)
    return 0.832 + 0.030 * np.clip(P[:, 2] / 0.16, -1, 1)


# ---------------------------------------------------------------------------------------- manifests ----
def rle(ids):
    """Sorted int ids -> run-length list [start, length, start, length, ...] (compact JSON)."""
    ids = sorted(int(i) for i in ids)
    out = []
    for i in ids:
        if out and i == out[-2] + out[-1]:
            out[-1] += 1
        else:
            out += [i, 1]
    return out


def body_hash(P, deltas=None):
    """Fingerprint of the exported body: vertex positions (cover ids are only valid for the same body) + a digest of
    the body morph deltas (frame_/body_/head_ keys every part receives), so parts built against other morph data
    are detected as stale even when the mesh is unchanged."""
    h = hashlib.sha1(np.round(np.asarray(P, float), 5).tobytes())
    for k in sorted(deltas or {}):
        h.update(k.encode())
        h.update(np.round(np.asarray(deltas[k], float), 5).tobytes())
    return h.hexdigest()[:12]


def write_fragment(slot, entries, out_dir=PARTS_DIR, **extra):
    """public/parts/v2/<slot>/manifest.json - written ONLY by the category that owns the slot."""
    d = os.path.join(out_dir, slot)
    os.makedirs(d, exist_ok=True)
    frag = {"version": FRAGMENT_VERSION, "slot": slot, **extra, "parts": entries}
    txt = json.dumps(frag, indent=1)
    import re   # keep number arrays (coverBody runs, centres) on one line
    txt = re.sub(r"\[\s*([-0-9.,\s]+?)\s*\]", lambda m: "[" + ",".join(x.strip() for x in m.group(1).split(",")) + "]", txt)
    with open(os.path.join(d, "manifest.json"), "w") as fh:
        fh.write(txt + "\n")
    return frag


def write_top_manifest(out_dir=PARTS_DIR):
    """Top-level manifest = the slot list (static; the loader fetches <slot>/manifest.json for each)."""
    m = {"version": FRAGMENT_VERSION, "slots": SLOTS, "coverBodyField": "_vid",
         "morphs": {"body": BODY_TYPES, "head": HEAD_SHAPES, "frame": BODY_FRAMES}}
    with open(os.path.join(out_dir, "manifest.json"), "w") as fh:
        json.dump(m, fh, indent=2)
        fh.write("\n")
    return m
