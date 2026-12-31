"""Side-by-side strip of images (scaled to a common height) for render-vs-reference comparison.
  blender -b --factory-startup -P montage.py -- out.png height img1 img2 ...
"""
import sys

import bpy
import numpy as np

argv = sys.argv[sys.argv.index("--") + 1:]
out, H, paths = argv[0], int(argv[1]), argv[2:]
tiles = []
for p in paths:
    im = bpy.data.images.load(p)
    w, h = im.size
    nw = max(1, round(w * H / h))
    im.scale(nw, H)
    a = np.array(im.pixels[:], np.float32).reshape(H, nw, im.channels)
    if im.channels == 3:
        a = np.concatenate([a, np.ones((H, nw, 1), np.float32)], 2)
    tiles.append(a)
buf = np.concatenate(tiles, axis=1)
img = bpy.data.images.new("m", buf.shape[1], H, alpha=True)
img.pixels = buf.ravel()
img.filepath_raw = out
img.file_format = "PNG"
img.save()
print("montage", out, buf.shape)
