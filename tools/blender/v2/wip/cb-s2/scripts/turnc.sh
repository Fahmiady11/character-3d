B=/Applications/Blender.app/Contents/MacOS/Blender
cd /Users/muhammadfahmiadysusilo/Documents/Disk/Dev/Javascript/character-builder/tools/blender/v2
P=$(cd ../../../public/parts/v2 && pwd); O=/tmp/cb-s2/review-colour; mkdir -p $O/t
lk() { until mkdir /tmp/cb-blender.lock 2>/dev/null; do sleep 5; done; "$@"; rc=$?; rmdir /tmp/cb-blender.lock; return $rc; }
export CB_HAIR="#7a4a2e" CB_TINT="top:main=#5290c6" CB_SKIN="#eeac84"
BASE=body/v2-chibi,top/v2-tshirt,bottom/v2-trousers,shoes/v2-sneakers
lk $B -b --factory-startup --python-exit-code 1 -P render_glb.py -- --dir $P --parts $BASE,hair/v2-short-textured --views front,3q,side,3qb,back --shots "m:-:-;m-musc:-:body_muscular=1" --prefix $O/t/turn2 --res 560x860 --samples 48 > $O/t/turn2m.log 2>&1 || tail -3 $O/t/turn2m.log
lk $B -b --factory-startup --python-exit-code 1 -P render_glb.py -- --dir $P --parts body/v2-chibi,top/v2-tshirt-pocket,bottom/v2-trousers,shoes/v2-sneakers,hair/v2-short-pigtails --views front,3q,side,3qb,back --shots "f:-:frame_female=1;f-musc:-:frame_female=1,body_muscular=1" --prefix $O/t/turn2 --res 560x860 --samples 48 > $O/t/turn2f.log 2>&1 || tail -3 $O/t/turn2f.log
row() { R=""; for v in front 3q side 3qb back; do R="$R|$O/t/turn2-$1-$v.png"; done; echo ${R#|}; }
lk $B -b --factory-startup -P compose.py -- --out $O/turnaround-mf.png --h 860 --row "ref:ref-turnaround-boy.jpg:0,0,1,1" --row "$(row m)" --row "$(row m-musc)" --row "ref:ref-turnaround-girl.jpg:0,0,1,1" --row "$(row f)" --row "$(row f-musc)" > $O/t/turn2-c.log 2>&1
echo sheet $O/turnaround-mf.png
