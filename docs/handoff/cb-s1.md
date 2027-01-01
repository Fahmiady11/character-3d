# cb-s1 handoff (Blender assets: body, face, hands, hair, cap, glasses)

Paused by user request. Nothing of mine is running; the shared `/tmp/cb-blender.lock` is released.

## Published (in `public/parts/v2`, built from the repo sources)

| Part | State | Tris (STD / LITE) |
|---|---|---|
| body `v2-chibi` | **rev12**, bodyHash `b2b43a8b4c00` | 12694 (budget 12800) |
| hair `v2-short-textured` | interim (pre-clumped): QuadriFlow surface, `glasses_tuck`, nape clearance | 4684 / 4015 |
| hair `v2-short-pigtails` | interim, yellow bead ties + flower clip | 4792 / 3992 |
| hair `v2-side-part` | interim | 4393 / 3628 |
| hat `v2-cap` | lod1 without seam piping / eyelets | 2048 / 1140 |
| glasses `v2-round` | Q73 mint, round lod1 (not decimated), temple from ear extents | 1440 / 1328 |

- rev12 body: Q72 parametric ring-grid ear (`body.ear_v4`), Q67 3D face (eyes, brows, mouth, tongue, blush, 25 ARKit
  keys), mouth normals + head-shape conform (`cat_body.conform_keys`), domed fingertips. Snapshot
  `/tmp/cb-s1/revb2b43a8b4c00-src/` (may not survive a reboot: the repo is the source of truth).
- Builder defaults: boy hair `v2-short-textured`, female frame -> `v2-short-pigtails` (`src/config/defaults.ts`
  `FRAME_DEFAULT_HAIR`, `syncFrameDefaultHair`, test `frameHair.test.ts`), hair `#7a4a2e`, glasses `#8fd3c1`.
- Checks in the repo: `hairmetrics.py`, `overlay.py` / `overlay5.py` (ref silhouette overlay + hole check),
  `glassclear.py` (glasses vs ear / skin / tucked hair, all heads x frames x lod), wired into
  `check_category.py hair|glasses`.

## Private / WIP (saved in `tools/blender/v2/wip/`, see its README)

- **Q79 clumped hair** — 5 presets, all look-dev APPROVED by t1p except short-pigtails final touch:
  short-textured (boy c18/c19), side-part, low-ponytail (cream 10-bead scrunchie, Hair_Pony chain), low-twintails
  (silver-grey, cream bead rings, Hair_TailL/R), short-pigtails (last fixes in code, not yet reviewed: centre-back
  clump fills the V-wedge between the ties, rounded-pointed tail tips).
- Full part setup for clumped hair is in code: under-cap (`hair.hat_variant`), `glasses_tuck`, LITE (~3700, plain
  decimate), HI (`cat_hair._hi_post`: real CC L1 on hair, beads kept at STD, <= 13400), hair bones + tail skinning.
- Publish status at pause: see the last section ("Pause-time run").

## Exact next steps

1. **Clumped hair publish** (if not done at pause): copy `wip/{hair_clump,hair_bones,hair_styles2,hair,cat_hair}.py`
   into `tools/blender/v2/`, make clumped the default (drop the `CB_CLUMP` switch), export the 5 presets one Blender
   call each (`CB_HI=1` for HI), audit GLBs (hair joints, tiers), run `check_category.py hair` + `glasses`
   (glassclear) + `npm test`; register `v2-low-ponytail` / `v2-low-twintails` in `src/parts/glb/pilot.ts`.
2. **rev13 body** (one bundled body rev, new bodyHash; HI budget body 48000, STD target <= 12800):
   - Q78 real 3D mouth: lips in the head mesh + opening + dark cavity + clay teeth rows + tongue; full ARKit 52 +
     15 visemes (`viseme_sil PP FF TH DD kk CH SS nn RR aa E I O U`); motion lives in the blendshapes (jaw, lower
     teeth, tongue baked into jawOpen / visemes; eyeLook* move the eyes).
   - Face bones (docs/ARCHITECTURE.md 'Face bones + rig view'): `Jaw`, `LeftEye`, `RightEye` under mixamorigHead
     (Jaw at the hinge, eyes at eyeball centres, LeftEye = +X); lower lip / chin / lower teeth / tongue graded onto
     Jaw; eyeballs 100 % eye bone; <= 4 influences.
   - **Q76c ear rigid-follow**: under every head shape / frame the ear verts must follow the local skin patch at the
     ear root rigidly (today `head_shape_delta` scales ear verts by their own distance -> glasses temple vs ear
     diverge). Hard gate: `glassclear.py` 24/24 PASS (today 12/24: round + chubby pass).
   - Cage cleanup for HI: quad fingertips, ear centre quad patch, hand-seam fix (`body.reduce_hands`), then body HI =
     full Catmull-Clark L1 of the cleaned cage (<= 48000), `_cb_src_index` attribute per HI vertex (docs 'Quality tiers').
   - Queued: mouth flip + head_square conform (done in rev12 — re-check in rev13), see `wip/rev13/NEXT_BODY_REV.txt`.
   - Order agreed with t1p: look-dev first (mouth open/closed + aa E O U PP FF + jawOpen + eyeLook L/R, 800px front/3q)
     before rollout; after publish re-export hair / cap / glasses and tell cb-s2 the hash.
3. **Hair/cap/glasses HI** after rev13 (glasses/cap STD export the level-0 cage: HI must apply the subdivision for
   real, verify face counts, HI normal-map strength ~0.6x).

## Known issues

- glassclear 12/24: square (ear gap 0.68 mm, temple hidden by hair), heart (1-2 verts in the helix), oval/toddler (1
  vert hidden by side-part hair). Fix = Q76c in rev13 (three key-transfer variants were tried on the glasses side).
- Pose tests (muscular arms_crossed / sit, chubby+female hands_on_hips) failed with the rev12 body + rev11 clothing;
  expected to clear once cb-s2's clothing is re-exported against rev12 — re-run and investigate if they persist.
- Thin dark line behind the ear (hair edge vs helix) on the interim hair.
- Shared `export_parts.decimate` protects boundaries + 2 rings + material edges: it cannot reduce fused hair meshes
  (clumped hair uses `cat_hair._plain_decimate` instead); HI fit thinning in `pipeline.bake_hi` has the same limit.
- Character briefly vanishing when opening the Body type panel: not caused by `SlotPanel` (no remount / thumbs);
  likely the Viewport rebuild (`poseFitOf(body)` / `HairSpring.create`) — cb-code.

## Pause-time run (2027-01-01) — clumped set NOT published (check failed), left private

- Export of all 5 clumped presets OK (one Blender call each, `CB_CLUMP=1 CB_HI=1`, output `/tmp/cb-s1/pv6`):

  | preset | STD | LITE | HI | hair joints |
  |---|---|---|---|---|
  | v2-short-textured | 4855 | 3700 | 13400 | - |
  | v2-side-part | 4875 | 3700 | 13400 | - |
  | v2-short-pigtails | 4723 | 3700 | 13400 | Hair_TailL/R_01..03 |
  | v2-low-ponytail | 4950 | 3662 | 13398 | Hair_Pony_01..03 |
  | v2-low-twintails | 4627 | 3700 | 13400 | Hair_TailL/R_01..03 |

- **glassclear on the clumped hair: 0/24 PASS** (published interim hair: 12/24). Besides the known ear misses, the
  glasses temples are HIDDEN by the clumped hair even with `glasses_tuck`: ponytail ~72-78 verts, pigtails ~52-70,
  side-part ~12-20, textured ~6-16, twintails 0-9. Cause to fix first: `hair.glasses_tuck_delta` presses verts toward
  the scalp only within 16-28 mm of the temple and only down to the temple surface - the thicker clumped side
  volumes (side-framing clumps, swept-back sides) still cover the temple; widen the corridor / press deeper for
  clumped styles, then re-run glassclear before publishing.
- Not run (blocked by the failing check): `check_category hair`, pigtail final sheet, npm test, repo swap, publish,
  `pilot.ts` registration of the 2 new presets.
