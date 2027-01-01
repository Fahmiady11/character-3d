# usage: shoe.sh <id> <tag> [nobuild]   -> /tmp/cb-s2/review-shoes/<tag>.png
ID=$1; N=$2
B=/Applications/Blender.app/Contents/MacOS/Blender
if [ "$3" != nobuild ]; then CB_HI=1 bash /tmp/cb-s2/b10.sh "shoes:$ID"; grep -h "  HI \|$ID.*tris" /tmp/cb-s2/b10-shoes.log | tail -3; fi
cd /tmp/cb-s2/rev12/tools/blender/v2; P=/tmp/cb-s2/rev12/public/parts/v2; O=/tmp/cb-s2/review-shoes; mkdir -p $O/t
lk() { until mkdir /tmp/cb-blender.lock 2>/dev/null; do sleep 5; done; "$@"; rc=$?; rmdir /tmp/cb-blender.lock; return $rc; }
V=3q,side,back,front
r() { lk $B -b --factory-startup --python-exit-code 1 -P render_glb.py -- --dir $P --parts $1 --views $V --shots "m:-:-" --prefix $O/t/$N-$2 --center 0.068,0.06,0.02 --zoom 5 --res 800x800 --samples 40 $3 > $O/t/$N-$2.log 2>&1 || tail -3 $O/t/$N-$2.log; }
r body/v2-chibi,shoes/$ID std
r body/v2-chibi,bottom/v2-trousers,shoes/$ID tr
r body/v2-chibi,shoes/$ID hi --hi
row() { R=""; for v in $(echo $V | tr , ' '); do R="$R|$O/t/$N-$1-m-$v.png"; done; echo ${R#|}; }
lk $B -b --factory-startup -P compose.py -- --out $O/$N.png --h 800 --row "$(row std)" --row "$(row tr)" --row "$(row hi)" > $O/t/$N-c.log 2>&1
sips -Z 1800 $O/$N.png --out $O/$N-sm.png >/dev/null; echo $O/$N-sm.png
