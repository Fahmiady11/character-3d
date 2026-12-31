"""Run catalog category scripts in Blender (plain python3, no bpy) and write the static top-level manifest.

  python3 tools/blender/v2/run_all.py [--categories tops,hair] [--jobs 4] [--out public/parts/v2]
  BLENDER=/path/to/blender  (default: /Applications/Blender.app/Contents/MacOS/Blender or `blender` on PATH)
Each category writes only its own slot directory, so jobs run in parallel safely. Logs: /tmp/cb-cat/logs/.
"""
import argparse
import os
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import contract as K  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))


def blender():
    b = os.environ.get("BLENDER")
    if b:
        return b
    mac = "/Applications/Blender.app/Contents/MacOS/Blender"
    return mac if os.path.exists(mac) else (shutil.which("blender") or "blender")


def run(cat, out, logs):
    log = os.path.join(logs, f"{cat}.log")
    cmd = [blender(), "-b", "--factory-startup", "--python-exit-code", "1", "-P", os.path.join(HERE, f"cat_{cat}.py"),
           "--", "--out", out]
    with open(log, "w") as fh:
        rc = subprocess.call(cmd, stdout=fh, stderr=subprocess.STDOUT)
    return cat, rc, log


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--categories", default=",".join(K.CATEGORY_SLOTS))
    ap.add_argument("--jobs", type=int, default=1)
    ap.add_argument("--out", default=K.PARTS_DIR)
    a = ap.parse_args()
    out = os.path.abspath(a.out)
    logs = "/tmp/cb-cat/logs"
    os.makedirs(logs, exist_ok=True)
    os.makedirs(out, exist_ok=True)
    cats = a.categories.split(",")
    bad = [c for c in cats if c not in K.CATEGORY_SLOTS]
    if bad:
        sys.exit(f"unknown categories {bad}; known: {list(K.CATEGORY_SLOTS)}")
    fails = []
    with ThreadPoolExecutor(max_workers=max(1, a.jobs)) as ex:
        for cat, rc, log in ex.map(lambda c: run(c, out, logs), cats):
            print(f"{'ok  ' if rc == 0 else 'FAIL'} {cat:9s} {log}", flush=True)
            if rc:
                fails.append(cat)
    K.write_top_manifest(out)
    print("top manifest:", os.path.join(out, "manifest.json"))
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
