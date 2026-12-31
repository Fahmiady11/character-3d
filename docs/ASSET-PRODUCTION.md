# Asset production (v2 catalog)

How catalog presets are made in Blender and get into the builder. Several workers can produce categories in
parallel: every category has its own entry script and owns its own output directory, so no two workers edit the
same file.

## Pipeline at a glance

```
tools/blender/v2/
  contract.py        STABLE  slots, budgets, hat band, morph names, colour regions, manifest/fragment writers
  pipeline.py        STABLE  shared base character (Base) + Part + export (bake, LOD, morphs, cover ids, GLB)
  export_parts.py    STABLE  bake / decimate / morph displacement fields / key transfer / cover mask / GLB writer
  catalog_scene.py   STABLE  base + default outfit + a category's presets in one scene (render/check harness)
  layercheck.py      STABLE  posed signed-distance + 12-view visibility primitives
  common.py body.py rig.py hands.py clothes.py accessories.py render.py   STABLE modelling helpers
  cat_<category>.py  OWNED   one per category: presets of that category (build(base) -> [Part])
  render_catalog.py          per-category renders + contact sheet vs the reference sheet
  check_category.py          per-category penetration check over the animation poses
  run_all.py                 runs category scripts (parallel) + writes the top-level manifest
public/parts/v2/
  manifest.json              {"slots": [...]} - static slot list (run_all.py writes it)
  <slot>/manifest.json       fragment, written ONLY by the category that owns <slot>
  <slot>/<id>.glb            one GLB per preset
```

| category | slot | entry script | owns (may edit) |
|---|---|---|---|
| body | body | cat_body.py | cat_body.py, body.py, hands.py (coordinate: affects everyone) |
| tops | top | cat_tops.py | cat_tops.py (+ new cat_tops_*.py helpers) |
| bottoms | bottom | cat_bottoms.py | cat_bottoms.py (+ cat_bottoms_*.py) |
| shoes | shoes | cat_shoes.py | cat_shoes.py (+ cat_shoes_*.py) |
| outer | outer | cat_outer.py | cat_outer.py (+ cat_outer_*.py) |
| hair | hair | cat_hair.py | cat_hair.py, hair.py (style data `STYLES`) |
| hats | hat | cat_hats.py | cat_hats.py (+ cat_hats_*.py) |
| glasses | glasses | cat_glasses.py | cat_glasses.py (+ cat_glasses_*.py) |
| back | back | cat_back.py | cat_back.py (+ cat_back_*.py) |
| handheld | handheld | cat_handheld.py | cat_handheld.py (+ cat_handheld_*.py) |

STABLE modules are imported, not edited, by category workers (ask the pipeline owner for a change). Existing
helpers such as `clothes.build_shirt` stay as they are; new geometry code goes into the category's own files.

Blender: `blender -b --factory-startup -P <script> -- <args>` (macOS:
`/Applications/Blender.app/Contents/MacOS/Blender`; `run_all.py` honours `$BLENDER`). Node commands need
`export PATH=$HOME/.nvm/versions/node/v22.17.1/bin:$PATH`.

## Adding a preset

1. In `cat_<category>.py` write a function `(base) -> PL.Part` and append it to `PRESETS`:

   ```python
   def hoodie(base):
       objs = my_hoodie_geometry(base.body, base.f, base.labels, base.mats)   # model against the base
       for o in objs:
           PL.weight_like_body(o, base)       # layers over the body: copy the skin weights
           C.add_subsurf(o, 0, 2)             # viewport level = EXPORT LOD, render level = look-dev
       return PL.Part("top", "v2-hoodie", "Hoodie", objs,
                      decimate={"pocket": 0.8},          # optional, by object-name prefix (keep open hems out)
                      cover_keep=neck_keep)               # covering slots: skin that must stay visible
   PRESETS = [tshirt, hoodie]
   ```

   `base` gives `body` (weighted, three-space helpers via `common.get_verts3`), `f` (body SDF), `f_head`
   (head SDF), `center` (head centre), `labels` (per-vertex body part), `mats`, `arm` (52 bones). Head
   accessories use `PL.rigid(o, base, "Head")`; handheld props `PL.rigid(o, base, "RightHand")` etc.
2. Export only your category: `python3 tools/blender/v2/run_all.py --categories tops` (or
   `blender ... -P tools/blender/v2/cat_tops.py -- --only v2-hoodie`). The script fails if a part exceeds its budget.
3. Register the id in the builder: add `{ slot, id, label, fallback? }` to `V2_PARTS` in
   `src/parts/glb/pilot.ts` (ids not listed there still load from the fragment, but only listed ids resolve
   before the GLBs arrive). Default/preset-character choices live in `src/config` (orchestrator).
4. Run the checks below and look at the contact sheet.

Hair styles are data: add `STYLES["<style>"]` in `hair.py` (locks + `under_hat`) and a `style(...)` line in
`cat_hair.py` `PRESETS`. Every hair preset exports two mesh variants (`hair` = no hat, `hair_hat` = worn under any
hat, must stay inside the crown above `contract.band_y`); the builder shows exactly one (`cb_variant`).

## Contracts

**Space / rig.** Three space: +Y up, faces +Z, left = +X, metres; Blender via `common.to_bl`. Rest pose = T-pose of
`tools/blender/rig.json` (dumped from `src/rig` by `npm run assets`) + finger bones (`rig_fingers.json`). Parts are
skinned to the 52 Mixamo bones by name (`mixamorigHips`, …), max 4 influences.

**Colour regions.** Material name before the first `.` is the region; the builder recolours by region:

| region | colour in the builder |
|---|---|
| `skin` | skin colour (body slot: `colors[0]` overrides) |
| `main` | `colors[0]` (authored colour if empty) |
| `accent` | `colors[1]`, else a darker shade of `colors[0]` |
| `detail` | `colors[2]`, else authored |
| `hair` | `colors[0]` |
| `eye` | authored |
| `face` | the face atlas material (body face plate only) |

Use `C.material("main.0NN", "#hex", roughness, ...)` - several materials may share a region via the suffix.

**Layers (what hides what).** The body is exported complete with a per-vertex id `_vid`. A part in a covering
slot (`top`, `bottom`, `shoes`, `outer`) lists in its fragment the body vertex ids it hides (`coverBody`,
run-length encoded), computed by `pipeline.export_part` (ray along the skin normal hits the part within 4.5 cm,
eroded 2 rings; `cover_keep` = never hidden, e.g. the neck opening). The builder drops body triangles whose 3
vertices are hidden by the equipped parts. Cover ids are tied to the body: fragments store `bodyHash`; after a
body change re-export every covering category (a builder test fails on mismatched hashes). Offsets that work:
pants ≥ 6 mm over the skin, tops ≥ 9 mm (≥ 19 mm where they overlap pants), shoes enclose the foot.

**Trousers x shoes (Q61, `clothes.py`).** Every long bottom and every shoe follow one shared contract so *any*
pair can be worn: the trouser hem is a tilted ring round each leg axis, `hem_y(theta)` = `HEM_Y_BACK` (0.072) at the
back/sides rising to `HEM_Y_FRONT` (0.100) over the instep, flared to `HEM_R` (0.063; `HEM_IN` less on the inner
side) by `trouser_hem()`; above that ring every shoe lies inside the envelope `SHOE_ENV_R` (0.052; boot shafts
`BOOT_ENV_R` 0.0545) round the leg axis - build shoe SDFs through `shoe_env_sdf()` (smooth intersection, optional
`cap` so low shoes end just above the hem and never lever out of the trouser leg) and clamp with `shoe_envelope()`.
Trouser hems ride the shin and their own leg only (`cat_bottoms.hem_to_shin`; the back strip follows the heel a
little); rolled / rib cuffs are swept round the leg axis (`leg_cuffs`) and the leg faces under them are dropped.
Check: `check_category.py -- pairs [--bottoms ids] [--shoes ids]` = every bottom x shoe x every clip x both body
frames (male basis + `frame_female`), metrics `shoe through bottom` / `bottom in shoe` (VISIBLE must be 0);
`/tmp/cb-s2/ankle.sh <bottom> <shoe>` renders the ankle close-up sheet (m/f x stand/walk/sit x front/side/back).

**Hats / hair.** Every hat's crown starts at `contract.band_y` with its inner surface ≥ head + `HAT_INNER` (20 mm)
above it. Hair under-hat variants keep everything above the band within that envelope and show hair only below it.

**Morph targets.** Body types `body_slender|muscular|chubby|toddler` and head shapes
`head_oval|chubby|square|heart|toddler` are authored on the body (`export_parts.body_type_delta` /
`head_shape_delta`) and transferred to every part automatically by `export_part` (exact source vertex for shells
with `src_index`, else nearest-surface blend). Do not add your own keys with these names.

**Export LOD.** The GLB contains the evaluated mesh at the subdivision *viewport* level (0 for already dense
shells/cages, 1 for small cages); render levels only affect look-dev renders. Optional collapse decimation per
object prefix protects open boundaries; never decimate thin open shells (hems/hairlines) or thin locks.

## Triangle budgets (per preset, enforced by the exporter and `src/parts/glb/glb.test.ts`)

| slot | budget | current |
|---|---|---|
| top | 3 000 | t-shirt 2 864, t-shirt-pocket 2 864, sweater 2 652, hoodie 2 788, button-up 2 914 |
| bottom | 3 000 (was 2 500: waistband, loops, rivets, button, contrast stitch geometry; 1za.32) | jeans ~2 900, trousers 2 198, shorts 2 334, cargo 2 512, pleated skirt 2 496, long skirt 2 688, joggers 2 164, dungarees 2 804, sweatshorts 1 996 |
| shoes | 2 400 (was 2 000: eyelets/laces/stripe/collar/tongue, 1za.32) | sneakers ~1 700, boots/loafers/sandals/rain/running/slip-ons/winter 860-1 360 |
| outer | 2 500 | - |
| hair | 5 000 (was 4 300: fused sculpted hair, 1za.32; incl. the under-hat variant: max of both) | side part 4 800 / 4 000 |
| hat | 2 200 | cap 2 048 |
| glasses | 1 500 | round 1 372 |
| back | 2 000 | - |
| handheld | 1 000 | - |
| body | 11 500 | chibi 10 818 |

The character worst case (dressed body + one heaviest preset per slot) must stay < 25 000 (builder test).
`export_part` also ships a lighter copy of every object for the runtime budget fitter (docs/TRI-BUDGET.md):
`<name>_lod1` with custom property `cb_lod = 1` (same regions / weights / morph keys, own normal map
`<id>_<obj>_lod1`), collapse ratio `Part.lod` (default 0.6 for top/bottom/shoes/outer, `pipeline.LOD_DEFAULT`);
the fragment entry gets `lod1` = its triangles. `render_glb.py` shows the full meshes unless `--lod`.

## Fine relief: baked normal maps (Q53b)

Big details are geometry (Q53); fine ones (weave, knit/rib, stitching, seams, clay pores) are a baked tangent-space
normal map per object, embedded in the GLB (WebP, `material.normalTexture`). Maps carry relief only - the colour
still comes from the region contract, so recolouring keeps working.

```python
import normalmaps as NMP
def shirt_relief(P, N):                      # three-space points/normals -> height (m), + = out of the surface
    return NMP.jersey(P) + NMP.stitch_line(P[:, 1] - 0.307, np.arctan2(P[:, 0], P[:, 2]) * 0.11)
PL.Part(..., normal_maps={"shirt": NMP.NM(shirt_relief, 1024), "cuff_": NMP.NM(cuff_relief, 512)})
```

`export_part` (after morph keys) unwraps each matching object (smart project), bakes texel position/normal with
Cycles, differentiates the height field in numpy, bakes the result to MikkTSpace tangent space and wires it into a
per-object material copy `<region>.nm_<part>_<object>`. Sizes: 1024 for large shells, 512 (or 256) for small parts.
Kit in `normalmaps.py`: `jersey`, `weave_twill`, `knit_rib`, `stitch_line`, `seam`, `pores`, `polyline` (distance +
arc length to a 3D line), `value_noise`, `clay` / `with_clay(specs)` (Q62 hand-made clay lumps + fingerprint
ridges: wrap every garment's `normal_maps` dict with `NMP.with_clay(...)`). The builder keeps `uv` + `normalMap`/`normalScale` per mesh template
(`src/parts/glb/template.ts`), `MaterialFactory` caches by map, export (`toStandard`) keeps the map.

## Checks to run before handing a category back

```bash
python3 tools/blender/v2/run_all.py --categories <category>            # export (fails over budget)
$BLENDER -b --factory-startup -P tools/blender/v2/render_catalog.py -- <category> [--hat]
#   -> /tmp/cb-cat/<category>/<id>-{front,3q,side,back}.png + contact.png (with the reference-sheet crop)
$BLENDER -b --factory-startup -P tools/blender/v2/check_category.py -- <category> [--clips idle,walk] [--strict]
#   -> /tmp/cb-cat/<category>/penetration.md (VISIBLE columns should be 0; hats/hair: hair/head through hat = 0)
export PATH=$HOME/.nvm/versions/node/v22.17.1/bin:$PATH
npx vitest run && npm run build                                         # builder tests: budgets, manifests, culling
```

Q65: every review sheet also needs in-app-scale CLOSE-UPS (>= 800 px per tile, male + female): collar /
shoulder / pocket for tops, waist + ankle for bottoms, the shoe itself + ankle with trousers for shoes -
`render_glb.py ... --center x,y,z --zoom 6..9 --res 900x900 --shots "m:-:-;f:-:frame_female=1"` (`CB_NO_NM=1` renders
without normal maps: tells geometry from baked-relief defects). Patch pockets / plackets on a skinned shell copy the
SHIRT's weights (inverse-distance blend of the nearest shell verts), never nearest-body weights (they pick up the arm
near the armpit); same-colour patch pockets are baked into the shell's own map (conformal by construction).

Then look at the part in the app (`npm run dev`, http://localhost:5173; back up and restore the
`character-builder:autosave` localStorage key when testing in a shared browser).

Shipped-asset renders: `render_glb.py -- --dir public/parts/v2 --parts body/v2-chibi,top/v2-tshirt --focus top/v2-tshirt
[--alone] --views front,3q,side,back --prefix /tmp/x` renders the exported GLBs (export LOD + normal maps + layer
culling, app colours); `compose.py -- --out sheet.png --row "ref:<sheet>:x0,y0,x1,y1|/tmp/x-front.png" ...` builds
the Q54 comparison sheets (`--shots "m:-:-;f:-:frame_female=1"` renders several poses / body frames in one run,
`--clip walk@2` an animation frame, `--morph frame_female=1` any morph; it refuses to render a covering part whose
fragment `bodyHash` differs from the body's - stale cover ids cull the wrong body triangles, e.g. holes in the
forearms); `render_head.py` = head/hair look-dev vs body-sheet + hair-sheet.

Inspection helpers: each category run saves `/tmp/cb-cat/blend/<category>.blend` (exported objects);
`inspect_parts.py` renders close-ups of it at export LOD, `preview_parts.py` the morph targets. `build.py` +
`check_penetration.py` remain the full-character look-dev scene.
