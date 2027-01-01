#!/bin/bash
# 5-view 800px head comparison vs master ref: hairturn.sh <hair-id> <boy|girl> <tag> [extra parts]
cd /Users/muhammadfahmiadysusilo/Documents/Disk/Dev/Javascript/character-builder
hid=$1; who=$2; tag=$3; extra=${4:-}; D=${DIR:-/tmp/cb-s1/pv2}; O=/tmp/cb-s1/hairturn; mkdir -p $O
TOP=top/v2-tshirt; M=""; [ $who = girl ] && { TOP=top/v2-tshirt-pocket; M="--morph frame_female=1"; }
P="body/v2-chibi,$TOP,hair/$hid${extra:+,$extra}"
/tmp/cb-s1/bl.sh tools/blender/v2/render_stage1.py --dir $D --parts $P $M --pose stand --armdown 78 --frame head --zoom ${ZOOM:-0.82} --center 0,${CY:-0.80},-0.01 \
  --views front,3qr,sider,3qbr,back --partcolor "hair/$hid:hair=#7a4a2e,$TOP:main=#7fa6d4" --skin "#f3c9a8" --skinsheen 0.12 \
  --bg "#ecebea" --samples 32 --res 800x800 --keyleft --prefix $O/$tag | tail -1
ref=ref-turnaround-$who.jpg
R(){ echo "ref:$ref:$1,0.08,$2,0.46"; }
/tmp/cb-s1/bl.sh tools/blender/v2/compose.py --out $O/sheet-$tag.png --h 560 \
  --row "$(R 0.03 0.21)|$(R 0.22 0.40)|$(R 0.41 0.59)|$(R 0.60 0.79)|$(R 0.79 0.97)" \
  --row "$O/$tag-front.png|$O/$tag-3qr.png|$O/$tag-sider.png|$O/$tag-3qbr.png|$O/$tag-back.png" | tail -1
