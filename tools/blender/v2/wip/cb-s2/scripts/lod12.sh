while pgrep -f "q65r12[.]sh|final12[.]sh" >/dev/null; do sleep 20; done
B=/Applications/Blender.app/Contents/MacOS/Blender
cd /Users/muhammadfahmiadysusilo/Documents/Disk/Dev/Javascript/character-builder/tools/blender/v2
P=$(cd ../../../public/parts/v2 && pwd); O=/tmp/cb-s2/review-lod-r12; mkdir -p $O/t
lk() { until mkdir /tmp/cb-blender.lock 2>/dev/null; do sleep 5; done; "$@"; rc=$?; rmdir /tmp/cb-blender.lock; return $rc; }
shot() { N=$1; PARTS=$2; CEN=$3; Z=$4; V=$5
  for mode in full lod; do F=""; [ $mode = lod ] && F="--lod"
    lk $B -b --factory-startup --python-exit-code 1 -P render_glb.py -- --dir $P --parts $PARTS --views $V --shots "m:-:-" --prefix $O/t/$N-$mode --center $CEN --zoom $Z --res 800x800 --samples 40 $F > $O/t/$N-$mode.log 2>&1 || tail -3 $O/t/$N-$mode.log
  done
  R1=""; R2=""; for v in $(echo $V | tr , ' '); do R1="$R1|$O/t/$N-full-m-$v.png"; R2="$R2|$O/t/$N-lod-m-$v.png"; done
  lk $B -b --factory-startup -P compose.py -- --out $O/$N.png --h 800 --row ${R1#|} --row ${R2#|} > $O/t/$N-c.log 2>&1; echo sheet $O/$N.png; }
H=hair/v2-side-part
shot tee body/v2-chibi,top/v2-tshirt,bottom/v2-trousers,$H 0.075,0.50,0.03 4 front,3q,back
shot sweater body/v2-chibi,top/v2-sweater,bottom/v2-trousers,$H 0.075,0.50,0.03 4 front,3q,back
shot hoodie body/v2-chibi,top/v2-hoodie,bottom/v2-trousers,$H 0.075,0.50,0.03 4 front,3q,back
shot jeans body/v2-chibi,top/v2-tshirt,bottom/v2-jeans,shoes/v2-sneakers 0.068,0.18,0.02 3.5 front,3q,back
shot trousers body/v2-chibi,top/v2-tshirt,bottom/v2-trousers,shoes/v2-sneakers 0.068,0.18,0.02 3.5 front,3q,back
shot sneakers body/v2-chibi,bottom/v2-trousers,shoes/v2-sneakers 0.068,0.06,0.02 5 front,3q,side
echo LOD12 DONE
