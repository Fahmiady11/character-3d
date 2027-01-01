#!/bin/bash
# Q72/Q73 800px ear (+glasses) sheet: rows = no hair / hair / hair+glasses; cols = side, 3q front, back(3qb), top
cd /Users/muhammadfahmiadysusilo/Documents/Disk/Dev/Javascript/character-builder
tag=$1; D=${DIR:-/tmp/cb-s1/pv3}; O=/tmp/cb-s1/ear3; mkdir -p $O
C="--frame head --zoom 1.3 --center 0.10,0.76,-0.03 --skin #f3c9a8 --skinsheen 0.12 --bg #ecebea --samples 24 --res 800x800 --keyleft"
for v in nohair:body/v2-chibi,top/v2-tshirt hair:body/v2-chibi,top/v2-tshirt,hair/v2-short-textured glasses:body/v2-chibi,top/v2-tshirt,hair/v2-short-textured,glasses/v2-round; do
  n=${v%%:*}; P=${v#*:}
  /tmp/cb-s1/bl.sh tools/blender/v2/render_stage1.py --dir $D --parts $P $C --views side,3q,3qb --partcolor "hair/v2-short-textured:hair=#7a4a2e,glasses/v2-round:main=#8fd3c1" --prefix $O/$tag-$n | tail -1
  /tmp/cb-s1/bl.sh tools/blender/v2/render_stage1.py --dir $D --parts $P $C --views side --el 62 --partcolor "hair/v2-short-textured:hair=#7a4a2e,glasses/v2-round:main=#8fd3c1" --prefix $O/$tag-$n-top | tail -1
done
R(){ echo "$O/$tag-$1-side.png|$O/$tag-$1-3q.png|$O/$tag-$1-3qb.png|$O/$tag-$1-top-side.png"; }
/tmp/cb-s1/bl.sh tools/blender/v2/compose.py --out $O/sheet-$tag.png --h 560 --row "ref:ref-ear.jpg:0.02,0.07,0.66,0.85|ref:ref-glasses.jpg:0.02,0.03,0.58,0.83" --row "$(R nohair)" --row "$(R hair)" --row "$(R glasses)" | tail -1
