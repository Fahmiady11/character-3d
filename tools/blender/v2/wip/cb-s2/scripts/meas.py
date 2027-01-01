import bpy, sys, numpy as np
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath="/tmp/cb-s2/rev12/public/parts/v2/shoes/v2-sandals.glb")
for o in bpy.data.objects:
    if o.type == "MESH" and o.name.startswith(("strap_L", "buckle_L")):
        P = np.array([v.co[:] for v in o.data.vertices])
        print(o.name, len(P), "ext", np.round(P.max(0) - P.min(0), 4))
        if o.name.startswith("strap_Lh"):
            # cross-section near middle height: verts with z(blender up) within 2mm of the mid
            zm = np.median(P[:, 2]); S = P[np.abs(P[:, 2] - zm) < 0.002]
            print("  heel section ext", np.round(S.max(0) - S.min(0), 4))
