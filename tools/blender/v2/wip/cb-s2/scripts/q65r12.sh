# Q65 rev9 review sheets for the public set -> /tmp/cb-s2/review-q65/  (lock per Blender call)
B=/Applications/Blender.app/Contents/MacOS/Blender
cd /Users/muhammadfahmiadysusilo/Documents/Disk/Dev/Javascript/character-builder/tools/blender/v2
P=$(cd ../../../public/parts/v2 && pwd); O=/tmp/cb-s2/review-q65-r12; mkdir -p $O/t
lk() { until mkdir /tmp/cb-blender.lock 2>/dev/null; do sleep 5; done; "$@"; rc=$?; rmdir /tmp/cb-blender.lock; return $rc; }
DRESS=body/v2-chibi,top/v2-tshirt,bottom/v2-trousers,shoes/v2-sneakers,hair/v2-side-part
part=${1:-all}
if [ $part = all -o $part = hands ]; then
  ROWS=""
  for fr in m f; do R=""; M=""; [ $fr = f ] && M=frame_female=1
    for g in relaxed open fist grip point thumbs_up peace clap; do
      lk $B -b --factory-startup -P render_stage1.py -- --dir $P --parts body/v2-chibi,top/v2-tshirt --frame handR --gesture R=$g --morph "$M" --res 900x900 --samples 40 --prefix $O/t/hand-$fr-$g > $O/t/hand-$fr-$g.log 2>&1 || tail -3 $O/t/hand-$fr-$g.log
      R="$R|$(ls $O/t/hand-$fr-$g*.png | head -1)"; done
    ROWS="$ROWS --row ${R#|}"; done
  lk $B -b --factory-startup -P compose.py -- --out $O/hands-gestures.png --h 800 $ROWS > $O/t/hc.log 2>&1; echo sheet $O/hands-gestures.png
fi
shot() { N=$1; PARTS=$2; CEN=$3; Z=$4; V=$5; SH=$6
  lk $B -b --factory-startup --python-exit-code 1 -P render_glb.py -- --dir $P --parts $PARTS --views $V --shots "$SH" --prefix $O/t/$N --center $CEN --zoom $Z --res 900x900 --samples 48 > $O/t/$N.log 2>&1 || { tail -3 $O/t/$N.log; return 1; }
  ROWS=""; for t in $(echo "$SH" | tr ';' '\n' | cut -d: -f1); do R=""; for v in $(echo $V | tr , ' '); do R="$R|$O/t/$N-$t-$v.png"; done; ROWS="$ROWS --row ${R#|}"; done
  lk $B -b --factory-startup -P compose.py -- --out $O/$N.png --h 800 $ROWS > $O/t/$N-c.log 2>&1; echo sheet $O/$N.png; }
MF="m:-:-;f:-:frame_female=1"
MFM="m:-:-;f:-:frame_female=1;m-musc:-:body_muscular=1;f-musc:-:frame_female=1,body_muscular=1"
[ $part = all -o $part = collar ] && shot collar-shoulder $DRESS 0.075,0.53,0.03 6 front,3q,side,back "$MFM"
[ $part = all -o $part = pocket ] && shot pocket ${DRESS/v2-tshirt/v2-tshirt-pocket} 0.065,0.505,0.08 11 front,3q "$MF"
[ $part = all -o $part = ankle ] && shot ankle-trousers-sneakers $DRESS 0.068,0.085,0.01 7 front,side,back "m-stand:-:-;m-walk:walk@1:-;m-sit:sit@3:-;f-stand:-:frame_female=1;f-walk:walk@1:frame_female=1;f-sit:sit@3:frame_female=1"
[ $part = all -o $part = sneaker ] && shot sneaker-closeup $DRESS 0.068,0.06,0.02 5 front,3q,side,back "$MF"
[ $part = all -o $part = sit ] && shot sit-hem $DRESS 0.0,0.33,0.0 3 front,3q,side,back "m-sit:sit@3:-;f-sit:sit@3:frame_female=1"
[ $part = all -o $part = jeans ] && shot ankle-jeans-sneakers ${DRESS/v2-trousers/v2-jeans} 0.068,0.085,0.01 7 front,side,back "m-stand:-:-;m-walk:walk@1:-;f-stand:-:frame_female=1;f-walk:walk@1:frame_female=1"
if [ $part = all -o $part = turn ]; then
  lk $B -b --factory-startup --python-exit-code 1 -P render_glb.py -- --dir $P --parts $DRESS --views front,3q,side,3qb,back --shots "$MFM" --prefix $O/t/turn --res 560x860 --samples 48 > $O/t/turn.log 2>&1 || tail -3 $O/t/turn.log
  lk $B -b --factory-startup -P compose.py -- --out $O/turnaround-mf.png --h 860 --row "ref:ref-turnaround-boy.jpg:0,0,1,1" --row "$O/t/turn-m-front.png|$O/t/turn-m-3q.png|$O/t/turn-m-side.png|$O/t/turn-m-3qb.png|$O/t/turn-m-back.png" --row "ref:ref-turnaround-girl.jpg:0,0,1,1" --row "$O/t/turn-f-front.png|$O/t/turn-f-3q.png|$O/t/turn-f-side.png|$O/t/turn-f-3qb.png|$O/t/turn-f-back.png" --row "$O/t/turn-m-musc-front.png|$O/t/turn-m-musc-3q.png|$O/t/turn-m-musc-side.png|$O/t/turn-m-musc-3qb.png|$O/t/turn-m-musc-back.png" --row "$O/t/turn-f-musc-front.png|$O/t/turn-f-musc-3q.png|$O/t/turn-f-musc-side.png|$O/t/turn-f-musc-3qb.png|$O/t/turn-f-musc-back.png" > $O/t/turn-c.log 2>&1; echo sheet $O/turnaround-mf.png
fi
exit 0
