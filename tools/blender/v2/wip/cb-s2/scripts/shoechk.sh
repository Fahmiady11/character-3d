# usage: shoechk.sh <id>  -> strict full outfit (m+f default frames via checker) + Q61 pairs with every long bottom
ID=$1
cd /tmp/cb-s2/rev12/tools/blender/v2
B=/Applications/Blender.app/Contents/MacOS/Blender; O=/tmp/cb-s2/chk-$ID
run() { tag=$1; shift; until mkdir /tmp/cb-blender.lock 2>/dev/null; do sleep 7; done; $B -b --factory-startup --python-exit-code 2 -P check_category.py -- "$@" > $O-$tag.log 2>&1; rc=$?; rmdir /tmp/cb-blender.lock; echo "$tag rc=$rc"; }
run shoes shoes --only $ID --out $O --strict
run pairs pairs --bottoms v2-jeans,v2-trousers,v2-cargo,v2-long-skirt,v2-joggers --shoes $ID --out $O
rtk proxy grep -E "^##|^\| (rest|idle|walk|run|jump|wave|sit|dance) " $O/shoes/penetration.md | head -30
echo --- pairs; rtk proxy grep -E "^##|total|max" $O/pairs/penetration.md | head -20
