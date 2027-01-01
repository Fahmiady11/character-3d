#!/bin/bash
# side-part (boy) + low-twintails (girl, silver-grey) + boy re-check; abort on export failure
cd /Users/muhammadfahmiadysusilo/Documents/Disk/Dev/Javascript/character-builder
tag=$1; D=/tmp/cb-s1/pv5; O=/tmp/cb-s1/hairturn
for id in v2-short-textured v2-side-part v2-low-twintails; do
  out=$(CB_CLUMP=1 /tmp/cb-s1/bl.sh /tmp/cb-s1/hw/tools/blender/v2/cat_hair.py --out $D --only $id 2>&1)
  echo "$out" | grep -E "exported|Error"
  echo "$out" | grep -q "exported hair/$id" || { echo "ABORT: $id"; exit 1; }
done
DIR=$D /tmp/cb-s1/hairturn.sh v2-short-textured boy $tag-tex | tail -1
DIR=$D /tmp/cb-s1/hairturn.sh v2-side-part boy $tag-side | tail -1
/tmp/cb-s1/bl.sh tools/blender/v2/render_stage1.py --dir $D --parts body/v2-chibi,top/v2-tshirt-pocket,hair/v2-low-twintails --morph frame_female=1 --pose stand --armdown 78 --frame head --zoom 0.82 --center 0,0.80,-0.01 --views front,3qr,sider,3qbr,back --partcolor "hair/v2-low-twintails:hair=#c9c9cc,top/v2-tshirt-pocket:main=#9cc29a" --skin "#f3c9a8" --skinsheen 0.12 --bg "#ecebea" --samples 32 --res 800x800 --keyleft --prefix $O/tw-$tag | tail -1
R=""; [ -f docs/reference/ref-hair-twintails.jpg ] && R="ref:ref-hair-twintails.jpg:0.0,0.0,1.0,1.0|"
/tmp/cb-s1/bl.sh tools/blender/v2/compose.py --out $O/sheet-tw-$tag.png --h 560 --row "${R}$O/tw-$tag-front.png|$O/tw-$tag-3qr.png|$O/tw-$tag-sider.png|$O/tw-$tag-3qbr.png|$O/tw-$tag-back.png" | tail -1
