import bpy, numpy as np
bpy.ops.wm.read_factory_settings(use_empty=True)
for part in ("bottom/v2-trousers", "bottom/v2-jeans", "bottom/v2-cargo", "bottom/v2-joggers", "bottom/v2-long-skirt"):
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    try: bpy.ops.import_scene.gltf(filepath=f"/tmp/cb-s2/rev12/public/parts/v2/{part}.glb")
    except Exception as e: print(part, "missing"); continue
    P = np.concatenate([np.array([v.co[:] for v in o.data.vertices]) @ np.array(o.matrix_world)[:3,:3].T + np.array(o.matrix_world)[:3,3]
                        for o in bpy.data.objects if o.type == "MESH" and "_lod1" not in o.name and "_hi" not in o.name])
    x, y, z = P[:, 0], P[:, 2], -P[:, 1]
    m = x > 0.01
    r = np.hypot(x - 0.068, z - 0.004)
    out = []
    for y0 in (0.08, 0.09, 0.10, 0.11, 0.12, 0.13, 0.14):
        b = m & (np.abs(y - y0) < 0.004)
        out.append(f"{y0}:{r[b].min():.4f}" if b.any() else f"{y0}:-")
    print(part, " ".join(out))
