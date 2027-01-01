# private build + closeups in the frozen rev9 tree. usage: pv.sh <cat> <id> <name> <parts> <center> <zoom> <views> [shots]
B=/Applications/Blender.app/Contents/MacOS/Blender
cd /tmp/cb-s2/rev12/tools/blender/v2; P=/tmp/cb-s2/rev12/public/parts/v2; O=/tmp/cb-s2/fix; mkdir -p $O/t
CAT=$1; ID=$2; N=$3; PARTS=$4; CEN=$5; Z=$6; V=$7; SH=${8:-"m:-:-;f:-:frame_female=1"}
until mkdir /tmp/cb-blender.lock 2>/dev/null; do sleep 5; done
if [ "$CAT" != "-" ]; then $B -b --factory-startup --python-exit-code 1 -P cat_$CAT.py -- --out $P --only $ID > $O/t/$N-build.log 2>&1 || { rmdir /tmp/cb-blender.lock; tail -5 $O/t/$N-build.log; exit 1; }; fi
CB_NO_NM=${CB_NO_NM:-} $B -b --factory-startup --python-exit-code 1 -P render_glb.py -- --dir $P --parts $PARTS --views $V --shots "$SH" --prefix $O/t/$N --center $CEN --zoom $Z --res 800x800 --samples 40 > $O/t/$N.log 2>&1 || { rmdir /tmp/cb-blender.lock; tail -5 $O/t/$N.log; exit 1; }
ROWS=""; for t in $(echo "$SH" | tr ';' '\n' | cut -d: -f1); do R=""; for v in $(echo $V | tr , ' '); do R="$R|$O/t/$N-$t-$v.png"; done; ROWS="$ROWS --row ${R#|}"; done
$B -b --factory-startup -P compose.py -- --out $O/$N.png --h 800 $ROWS > $O/t/$N-c.log 2>&1
rmdir /tmp/cb-blender.lock
grep -h "triangles\|tris" $O/t/$N-build.log 2>/dev/null | tail -2
sips -Z 1600 $O/$N.png --out $O/$N-sm.png >/dev/null; echo $O/$N.png
