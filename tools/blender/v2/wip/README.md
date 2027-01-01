# tools/blender/v2/wip — cb-s1 work in progress (NOT used by the live pipeline)

Nothing here is imported by the repo scripts. These are the private-tree sources (`/tmp/cb-s1/hw`) saved at pause time.

## Clumped hair (Q79) — `hair_clump.py`, `hair_bones.py`, `hair_styles2.py`, `hair.py`, `cat_hair.py`
Drop-in replacements for the repo files of the same names (`hair.py`, `hair_styles2.py`, `cat_hair.py` supersede the
repo versions; `hair_clump.py`, `hair_bones.py` are new). To build the clumped set:

    cp tools/blender/v2/wip/{hair_clump,hair_bones,hair_styles2,hair,cat_hair}.py /tmp/x/ ... (or into v2/ once approved)
    CB_CLUMP=1 CB_HI=1 blender -b --factory-startup -P tools/blender/v2/cat_hair.py -- --only v2-short-textured

- `CB_CLUMP=1` switches short-textured / short-pigtails / side-part to the clumped styles; low-ponytail and
  low-twintails are clumped-only presets. `CB_HI=1` adds the HI tier (pipeline.bake_hi + cat_hair._hi_post).
- `hair_clump.py`: clump tubes (head-space or world-space paths), fused per style (voxel union + QuadriFlow to budget),
  shingle steps on the upper back tier, crown smoothing.
- `hair_bones.py`: Hair_TailL/R_01..03, Hair_Pony_01..03 added to the hair export armature + tail skinning
  (docs/ARCHITECTURE.md 'Hair bones').
- `hair_locks/*.json`: hand-authored lock layouts of the pre-clumped (interim, published) short-textured / pigtails.

## scripts/
Look-dev helpers copied from /tmp/cb-s1 (they use absolute /tmp paths: adjust before use). `bl.sh` = serialised
Blender wrapper (shared `/tmp/cb-blender.lock`). `clumpall.sh` = export all 5 clumped presets one Blender call each +
GLB audit. `hairturn.sh` = 5-view 800px sheet vs the master refs.

## rev13/
`NEXT_BODY_REV.txt`: body items queued for the next body rev. No rev13 code exists yet (see docs/handoff/cb-s1.md).
