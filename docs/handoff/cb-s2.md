# cb-s2 handoff: clothing + shoes (paused 2027-01-01)

Beads: `Javascript-1za.13.2` (catalog stage 2; notes carry the running log). Sources are all in
`tools/blender/v2/` (`cat_tops.py`, `cat_bottoms.py`, `cat_shoes.py` are cb-s2's; shared files edited minimally:
`pipeline.py`, `export_parts.py`, `check_category.py`, `clothes.py`, `render_glb.py`, `contract.py`).
Private build outputs, helper scripts and review sheets: `tools/blender/v2/wip/cb-s2/` (see its README).
Nothing is committed (no git commits were allowed).

## Published (public/parts/v2, rev12 `b2b43a8b4c00`, STD + LITE tiers, no HI)

| slot | part | STD tris | notes |
|---|---|---|---|
| top | v2-tshirt, v2-tshirt-pocket | 2864 | tee-pocket is the female-frame default (see colour pass) |
| top | v2-sweater | 2982 | |
| top | v2-hoodie | 3382 | hood dropped (6 failed iterations); `PART_BUDGET` 3500 (Q71) |
| bottom | v2-jeans / v2-trousers | 2884 / 2444 | |
| bottom | v2-shorts, v2-cargo, v2-pleated-skirt, v2-long-skirt | 2334 / 2566 / 2496 / 2688 | cargo rib 13.5 mm |
| shoes | v2-sneakers | 2352 | public copy still has LITE ratio 0.6 (source now 0.75) |

Rev12 checks (visible counts poke / exposed / part): all 0-2 on the male frame; muscular frames up to 4 on tops.
Q61 pairs: jeans / trousers / long-skirt 0, cargo max 1. Outer manifest restamped to rev12.

## Colour pass (done, approved)
`src/config/defaults.ts`: tee `#5290c6` (`DEFAULT_TOP_COLOR`), skin `#eeac84` (`DEFAULT_SKIN`; the Peach Light
swatch in `schema.ts` retuned to match). `FRAME_DEFAULT_TOP` + `syncFrameDefaultTop` (female frame gets the pocket
tee when the top is untouched), called from `SlotPanel.tsx` next to `syncFrameDefaultHair`. Test
`src/config/frameTop.test.ts`. `render_glb.py` accepts `CB_TINT="slot:region=#hex,..."` and `CB_SKIN`.
Open: cb-s1's Blender look-dev skin (`build.py`, `pipeline.py` material) is still `#f6cba9`.

## Private / WIP

- **HI tiers (approved, publish with rev13)**: built with `CB_HI=1` via `pipeline.bake_hi` (contract: ARCHITECTURE
  "Quality tiers"). Shells at L1, small round parts L2, L/R together; normal maps 0.6x on HI. Approved numbers:
  tee 13344 / 14000, sweater 13520, hoodie 13988, jeans 11958 / 12000, trousers 11280, sneakers 8610 / 9000
  (uppers L1, panels re-cut after subdivision by `sneaker_hi_post`). Follow-up: give the sneaker sole L1 too if
  the budget allows (outline still polygonal).
- **Joggers v3 + sweatshorts**: approved to publish with rev13 (not in `V2_PARTS` yet). Joggers still need the
  crotch-back gap and thigh faceting fixed during the rev13 pass.
- **Sandals** (`cat_shoes.sandals`): straps are ray-projected onto the foot SDF (`foot_strap`, rays capped at
  7 cm) and built as `strap_ribbon`s whose cross-section is projected too (flush across the width). The v6 layout
  passed strict 0 / pairs 0 (80 rows). t1p then asked for: ONE wide straight band across the forefoot (about 1/3
  back from the tip, slight arch) plus an instep band or a simple X; keep ankle + heel strap; thinner-edged footbed
  a little wider than the foot. The footbed is done (`sandal_bed`). The band attempt (z 0.056 / 0.030) shredded
  because the shin front comes down at z~0.055 and the toe dome only spans z 0.055..0.093 (top y 0.0675). Source
  now = v6 straps + new footbed (NOT rebuilt or checked in this combination).
  Next try: forefoot band at z0 ~0.072 (vertical plane, half width ~0.010) stays on the dome; an X whose crossing
  sits on the dome top at z ~0.061 (anchors: outer-back low z 0.044, inner-front low z 0.070, and mirrored), built
  as a 3-anchor path projected from an inside point (e.g. `(cx, 0.025, 0.060)`).
- **Rain boots v1** (`cat_shoes.rain_boots`): matte (roughness 0.75, no gloss), shaft top 0.104 inside
  `RAIN_ENV_R = 0.048` (the trouser poke is gone), thin lip, no pull tab, new `foot_sdfs(bottom, sole_k, sole_grow)`.
  Still open: (1) reads as a double sole, because the upper bulges past the sole and pinches in. Make the sole
  footprint = the upper's own outline at y~0.024 grown ~1.2 mm, and bury the upper's edge in it. (2) Fins between
  the legs in STD (also in the old build; not from `leg_ring`, which is now capped too). Probably verts near x≈0
  flipping to the other leg in `CL.shoe_envelope` / `leg_polar` (the side is chosen by the sign of x). Dump the
  shoe verts with |x| < 0.025 to confirm.
- **Remaining shoes**: running shoes, slip-ons (no side hole), winter boots (smooth fur cuff, laces on the
  surface), work boots, loafers. Same loop each: `shoe.sh` sheet, `shoechk.sh` strict + pairs, one shoe per review.
  Joggers have a tight ankle (4.35 cm inner radius at y 0.10), so boots will collide with joggers in Q61 pairs:
  needs a rule decision (exempt, or a joggers "over boot" key).
- **Button-up** (deferred until after rev13): remodel the collar from the shell's own neckline loop (extruded stand +
  folded leaf with bevel, shell weights/deltas). `PART_BUDGET` 3500 (Q71b) already in `contract.py` / `glb.test.ts`.
- **Dungarees** (Q75, after rev13): bib at tee offset + `top_thick` shape key. Tops declare `layerThickness`
  (tee 0 / sweater 0.5 / hoodie 1) and export per-vertex body-region ids. Write that GLB contract into
  `docs/ARCHITECTURE.md` BEFORE building. The old `wip/cb-s2/parts-rev12/bottom/v2-dungarees.glb` is not approved.
- **Hood**: later up/down variant (`cat_tops.hood()` still exists, unused).

## Next steps for the rev13 re-export (in order)
1. Build a frozen tree from cb-s1's rev13 snapshot (copy subfolders such as `hair_locks` and `../rig.json` too).
   Symlink the cb-s2 sources in. Point the `wip/cb-s2/scripts` paths at it.
2. Fix joggers (crotch-back gap, thigh faceting); optional sneaker sole L1.
3. ONE public export with `CB_HI=1` of: tshirt, tshirt-pocket, sweater, hoodie, jeans, trousers, sneakers (HI
   tiers), plus shorts, cargo, pleated-skirt, long-skirt, joggers, sweatshorts (STD + LITE). Restamp the outer
   manifest. Add joggers + sweatshorts to `V2_PARTS` (`src/parts/glb/pilot.ts`).
4. Checks: strict full outfit (male, female, muscular), Q61 pairs (jeans, trousers, cargo, long-skirt, joggers x
   every shipped shoe), Q65 800px closeups, m/f turnaround, LOD1 and HI-vs-STD sheets.
5. `npm test` + `npm run build`. Never run them while a Blender job is active (low RAM).
6. Then: remaining shoes, button-up, dungarees, hood variant.

## Known issues
- `check_category.py pairs` segfaulted once (rerun passed). Check the md timestamp before trusting it.
- `pgrep -f` wait loops match their own shell; use the `[x]yz` pattern trick.
- Tops on the muscular frames: up to 4 visible pokes (accepted for rev12).
- Long-skirt: 9 "exposed at openings" (real openings, reported only).
