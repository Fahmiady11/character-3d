"""Build every pilot part and export public/parts/<slot>/<id>.glb + public/parts/manifest.json.

Usage (headless):
  blender -b --factory-startup -P tools/blender/build_parts.py -- [--out public/parts] [--only slot/id,...]
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import clay  # noqa: E402
import parts  # noqa: E402

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
root = os.path.abspath(os.path.join(clay.HERE, "..", ".."))
out = os.path.join(root, "public", "parts")
only = None
for i, a in enumerate(argv):
    if a == "--out":
        out = os.path.abspath(argv[i + 1])
    if a == "--only":
        only = set(argv[i + 1].split(","))

entries = []
total = 0
for slot, pid, label, builder, fallback in parts.PARTS:
    rel = f"{slot}/{pid}.glb"
    entry = {"slot": slot, "id": pid, "label": label, "file": rel}
    if fallback:
        entry["fallback"] = fallback
    if only and f"{slot}/{pid}" not in only:
        entries.append(entry)
        continue
    clay.reset_scene()
    objs = builder()
    tris = clay.tri_count(objs)
    total += tris
    entry["triangles"] = tris
    clay.export_glb(os.path.join(out, rel), objs)
    print(f"[assets] {rel}: {len(objs)} meshes, {tris} tris")
    entries.append(entry)

manifest_path = os.path.join(out, "manifest.json")
if only and os.path.exists(manifest_path):
    with open(manifest_path) as f:
        old = {f"{e['slot']}/{e['id']}": e for e in json.load(f)["parts"]}
    for e in entries:
        if "triangles" not in e and f"{e['slot']}/{e['id']}" in old:
            e["triangles"] = old[f"{e['slot']}/{e['id']}"].get("triangles")
manifest = {"version": 1, "rig": clay.RIG["dims"], "parts": entries}
with open(manifest_path, "w") as f:
    json.dump(manifest, f, indent=2)
    f.write("\n")
print(f"[assets] wrote {manifest_path} ({len(entries)} parts, {total} tris built)")
