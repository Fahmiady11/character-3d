#!/bin/bash
# 1za.29 loop: export both styles to the look-dev dir, 5-view sheets, front overlays vs ref, geometry metrics
cd /Users/muhammadfahmiadysusilo/Documents/Disk/Dev/Javascript/character-builder
tag=$1; O=/tmp/cb-s1/hairturn; D=/tmp/cb-s1/pv2
/tmp/cb-s1/bl.sh /tmp/cb-s1/hw/tools/blender/v2/cat_hair.py --out $D --only ${ONLY:-v2-short-textured,v2-short-pigtails} | grep -E "exported|Error|Trace"
for h in v2-short-textured:boy v2-short-pigtails:girl; do id=${h%%:*}; who=${h##*:}
  case ",${ONLY:-v2-short-textured,v2-short-pigtails}," in *,$id,*) ;; *) continue;; esac
  /tmp/cb-s1/hairturn.sh $id $who $tag-$who | tail -1
  # flat-lit measurement pass (the --keyleft sheet lighting breaks the colour masks)
  TOP=top/v2-tshirt; M=""; [ $who = girl ] && { TOP=top/v2-tshirt-pocket; M="--morph frame_female=1"; }
  /tmp/cb-s1/bl.sh tools/blender/v2/render_stage1.py --dir $D --parts body/v2-chibi,$TOP,hair/$id $M --pose stand --armdown 78 --frame head --zoom 0.82 --center 0,0.80,-0.01 \
    --views front,3qr,sider,3qbr,back --partcolor "hair/$id:hair=#7a4a2e,$TOP:main=#7fa6d4" --skin "#f3c9a8" --skinsheen 0.12 --bg "#ecebea" --samples 16 --res 800x800 --prefix $O/m-$tag-$who | tail -1
  /tmp/cb-s1/bl.sh tools/blender/v2/overlay5.py --prefix $O/m-$tag-$who --ref ref-turnaround-$who.jpg --rhw 422 --out $O/ov5-$tag-$who.png | grep "\[cat\]"
done
/tmp/cb-s1/bl.sh tools/blender/v2/hairmetrics.py $D/hair/v2-short-textured.glb $D/hair/v2-short-pigtails.glb | grep "\[cat\]"
