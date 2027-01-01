
cd /tmp/cb-s2/rev12/tools/blender/v2
rm -rf /tmp/cb-s2/rev12/public/parts/v2; cp -R /Users/muhammadfahmiadysusilo/Documents/Disk/Dev/Javascript/character-builder/public/parts/v2 /tmp/cb-s2/rev12/public/parts/v2
B=/Applications/Blender.app/Contents/MacOS/Blender; O=/tmp/cb-s2/final12
run() { tag=$1; shift; until mkdir /tmp/cb-blender.lock 2>/dev/null; do sleep 7; done; $B -b --factory-startup --python-exit-code 2 -P check_category.py -- "$@" > $O-$tag.log 2>&1; rc=$?; rmdir /tmp/cb-blender.lock; echo "$tag rc=$rc"; sleep 8; }
run tops tops --only v2-tshirt,v2-tshirt-pocket,v2-sweater,v2-hoodie --out $O --strict
run bottoms bottoms --only v2-jeans,v2-trousers,v2-pleated-skirt,v2-long-skirt,v2-cargo,v2-shorts --out $O --strict
run shoes shoes --only v2-sneakers --out $O --strict
run pairs pairs --bottoms v2-jeans,v2-trousers,v2-cargo,v2-long-skirt --shoes v2-sneakers --out $O
run tops-musc tops --only v2-tshirt,v2-sweater,v2-hoodie --out $O-musc --strict --morph body_muscular=1
run tops-fmusc tops --only v2-tshirt,v2-sweater,v2-hoodie --out $O-fmusc --strict --morph frame_female=1,body_muscular=1
echo FINAL12 DONE
