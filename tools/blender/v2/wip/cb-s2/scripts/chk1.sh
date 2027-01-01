# usage: chk1.sh <cat> <ids> <outtag> [extra check args]
cd /tmp/cb-s2/rev12/tools/blender/v2
until mkdir /tmp/cb-blender.lock 2>/dev/null; do sleep 5; done
CB_DUMP=${CB_DUMP:-} /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python-exit-code 2 -P check_category.py -- $1 --only $2 --out /tmp/cb-s2/$3 "${@:4}" > /tmp/cb-s2/$3-$1.log 2>&1; echo rc=$?
rmdir /tmp/cb-blender.lock
rtk proxy grep -E "^##|^\| (rest|idle|walk|run|jump|wave|sit|dance) " /tmp/cb-s2/$3/$1/penetration.md
