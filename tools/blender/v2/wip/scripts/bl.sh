#!/bin/bash
# usage: bl.sh <script> [args...]   (serialised Blender, Q55)
cd /Users/muhammadfahmiadysusilo/Documents/Disk/Dev/Javascript/character-builder
s=$1; shift
export CB_MORPH2=${CB_MORPH2:-}; export CB_FAT=${CB_FAT:-}; export CB_HJ=${CB_HJ:-}; export CB_THUMBLOW=${CB_THUMBLOW:-}; export CB_THK=${CB_THK:-}; export CB_TJ=${CB_TJ:-}; export CB_LATEREDUCE=${CB_LATEREDUCE:-}; export CB_TRI=${CB_TRI:-}; export CB_RX=${CB_RX:-}; export CB_PALMNODE=${CB_PALMNODE:-}; export CB_UNTANGLE=${CB_UNTANGLE:-}; export CB_HANDRELAX=${CB_HANDRELAX:-}; export CB_BRANCH=${CB_BRANCH:-}; export CB_NOBUDGET=${CB_NOBUDGET:-}
until mkdir /tmp/cb-blender.lock 2>/dev/null; do sleep 5; done
trap 'rmdir /tmp/cb-blender.lock' EXIT
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P "$s" -- "$@" 2>&1 | grep -E "^#|^- |^TOTAL|\[body|\[cat|\[nm|Error|error|Traceback|rendered|mesh |File \"" | grep -v "^Fra:" | tail -40
