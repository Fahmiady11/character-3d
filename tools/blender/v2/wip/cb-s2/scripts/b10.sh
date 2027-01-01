# private rev10 builds: b10.sh "tops:v2-tshirt,v2-tshirt-pocket bottoms:v2-trousers shoes:v2-sneakers"
B=/Applications/Blender.app/Contents/MacOS/Blender
cd /tmp/cb-s2/rev12/tools/blender/v2; P=/tmp/cb-s2/rev12/public/parts/v2
for job in $1; do c=${job%%:*}; ids=${job#*:}
  until mkdir /tmp/cb-blender.lock 2>/dev/null; do sleep 5; done
  $B -b --factory-startup --python-exit-code 1 -P cat_$c.py -- --out $P --only $ids > /tmp/cb-s2/b10-$c.log 2>&1; rc=$?
  rmdir /tmp/cb-blender.lock
  echo "$c rc=$rc"; rtk proxy grep -E "exported|over budget|Error" /tmp/cb-s2/b10-$c.log | tail -4
done
