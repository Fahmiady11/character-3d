#!/bin/bash
# clumped look-dev round: export each preset separately, abort the round on any export failure, then render sheets
cd /Users/muhammadfahmiadysusilo/Documents/Disk/Dev/Javascript/character-builder
tag=$1; D=/tmp/cb-s1/pv5; O=/tmp/cb-s1/hairturn
for id in v2-short-textured v2-low-ponytail; do
  out=$(CB_CLUMP=1 /tmp/cb-s1/bl.sh /tmp/cb-s1/hw/tools/blender/v2/cat_hair.py --out $D --only $id 2>&1)
  echo "$out" | grep -E "exported|Error"
  echo "$out" | grep -q "exported hair/$id" || { echo "ABORT: $id export failed"; exit 1; }
done
DIR=$D /tmp/cb-s1/hairturn.sh v2-short-textured boy $tag | tail -1
/tmp/cb-s1/bl.sh tools/blender/v2/render_stage1.py --dir $D --parts body/v2-chibi,top/v2-tshirt-pocket,hair/v2-low-ponytail --morph frame_female=1 --pose stand --armdown 78 --frame head --zoom 0.82 --center 0,0.80,-0.01 --views front,3qr,sider,3qbr,back --partcolor "hair/v2-low-ponytail:hair=#7a4a2e,top/v2-tshirt-pocket:main=#9cc29a" --skin "#f3c9a8" --skinsheen 0.12 --bg "#ecebea" --samples 32 --res 800x800 --keyleft --prefix $O/po-$tag | tail -1
/tmp/cb-s1/bl.sh tools/blender/v2/compose.py --out $O/sheet-po-$tag.png --h 560 --row "ref:ref-hair-clumped-ponytail.png:0.0,0.0,1.0,1.0|$O/po-$tag-front.png|$O/po-$tag-3qr.png|$O/po-$tag-sider.png|$O/po-$tag-3qbr.png|$O/po-$tag-back.png" | tail -1
