#!/bin/bash
# export all 5 clumped presets (HI on) to pv6, stop on failure; GLB joint + tier audit
cd /Users/muhammadfahmiadysusilo/Documents/Disk/Dev/Javascript/character-builder
D=/tmp/cb-s1/pv6; rm -rf $D; cp -R public/parts/v2 $D
for id in v2-short-textured v2-short-pigtails v2-side-part v2-low-ponytail v2-low-twintails; do
  out=$(CB_CLUMP=1 CB_HI=1 /tmp/cb-s1/bl.sh /tmp/cb-s1/hw/tools/blender/v2/cat_hair.py --out $D --only $id 2>&1)
  echo "$out" | grep -E "exported|Error|Trace|File"
  echo "$out" | grep -q "exported hair/$id" || { echo "ABORT: $id"; exit 1; }
done
python3 - <<'P'
import json, struct
D="/tmp/cb-s1/pv6/hair"
m=json.load(open(D+"/manifest.json"))
for e in m["parts"]:
    b=open(f"{D}/{e['file']}","rb").read(); l=struct.unpack('<I',b[12:16])[0]; j=json.loads(b[20:20+l])
    hair=[n["name"] for n in j["nodes"] if n.get("name","").startswith("Hair_")]
    meshes=[mm["name"] for mm in j["meshes"]]
    print(e["id"], "tris", e["triangles"], "lod1", e.get("lod1"), "hi", e.get("hi"), "| hair joints", sorted(set(hair)), "| meshes", len(meshes))
P
