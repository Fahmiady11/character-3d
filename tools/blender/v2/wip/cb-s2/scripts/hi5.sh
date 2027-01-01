
export CB_HI=1
bash /tmp/cb-s2/b10.sh "shoes:v2-sneakers" | tee /tmp/cb-s2/hi5-build.txt
unset CB_HI
B=/Applications/Blender.app/Contents/MacOS/Blender
cd /tmp/cb-s2/rev12/tools/blender/v2; P=/tmp/cb-s2/rev12/public/parts/v2; O=/tmp/cb-s2/review-hi12-r12; mkdir -p $O/t
lk() { until mkdir /tmp/cb-blender.lock 2>/dev/null; do sleep 5; done; "$@"; rc=$?; rmdir /tmp/cb-blender.lock; return $rc; }
for mode in std hi; do F=""; [ $mode = hi ] && F="--hi"
  lk $B -b --factory-startup --python-exit-code 1 -P render_glb.py -- --dir $P --parts body/v2-chibi,bottom/v2-trousers,shoes/v2-sneakers --views front,3q,side --shots "m:-:-" --prefix $O/t/sn-$mode --center 0.068,0.06,0.02 --zoom 5 --res 800x800 --samples 40 $F > $O/t/sn-$mode.log 2>&1 || tail -3 $O/t/sn-$mode.log
done
lk $B -b --factory-startup -P compose.py -- --out $O/sneakers.png --h 800 --row "$O/t/sn-std-m-front.png|$O/t/sn-std-m-3q.png|$O/t/sn-std-m-side.png" --row "$O/t/sn-hi-m-front.png|$O/t/sn-hi-m-3q.png|$O/t/sn-hi-m-side.png" > $O/t/c.log 2>&1
grep -h "  HI " /tmp/cb-s2/b10-shoes.log
echo HI5 DONE
