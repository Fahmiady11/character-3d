B=/Applications/Blender.app/Contents/MacOS/Blender
cd /Users/muhammadfahmiadysusilo/Documents/Disk/Dev/Javascript/character-builder/tools/blender/v2
for job in tops:v2-tshirt,v2-tshirt-pocket,v2-sweater,v2-hoodie bottoms:v2-jeans,v2-trousers,v2-pleated-skirt,v2-long-skirt,v2-cargo,v2-shorts shoes:v2-sneakers outer:-; do c=${job%%:*}; ids=${job#*:}
  until mkdir /tmp/cb-blender.lock 2>/dev/null; do sleep 5; done
  if [ "$ids" = "-" ]; then $B -b --factory-startup --python-exit-code 1 -P cat_$c.py -- --out ../../../public/parts/v2 > /tmp/cb-s2/exp12-$c.log 2>&1; rc=$?
  else $B -b --factory-startup --python-exit-code 1 -P cat_$c.py -- --out ../../../public/parts/v2 --only $ids > /tmp/cb-s2/exp12-$c.log 2>&1; rc=$?; fi
  rmdir /tmp/cb-blender.lock; echo "$c rc=$rc"; rtk proxy grep -E "exported|over budget|Error|base ready" /tmp/cb-s2/exp12-$c.log | tail -12
  sleep 8
done
grep -ho '"bodyHash": "[a-f0-9]*"' ../../../public/parts/v2/*/manifest.json | sort | uniq -c
for s in top bottom shoes; do echo "$s:"; grep -o '"id": "[a-z0-9-]*"' ../../../public/parts/v2/$s/manifest.json | tr '\n' ' '; echo; done
echo EXPORT12 DONE
