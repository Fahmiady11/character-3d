# Architecture — extension points

See `SPEC.md` for the product spec. This file describes how parallel workers plug in
**without editing shared code** (other than the single index line noted).

## Conventions (read first)
- Character space: +Y up, faces **+Z**, character's **left = +X**. 1 unit = 1 m, ~1.0 m tall.
- Rest pose = **T-pose**; every bone has **identity rest rotation** (translation only), so
  bone-local axes == character axes at rest.
- Bone names are `mixamorig<Name>` (e.g. `mixamorigHips`) — the colon form `mixamorig:Hips`
  breaks three.js `PropertyBinding` and is stripped by GLTFLoader/FBXLoader anyway.
  Use `boneName('LeftArm')` from `src/rig/bones.ts`; never hand-type names.
- Rigid skinning: every part mesh is a `SkinnedMesh` with 100% weight on one bone.

## Data flow
`CharacterConfig` (src/config) → `buildSkeleton(proportions)` (src/rig) → for each slot in
`MESH_SLOTS`, `getPreset(slot, sel.preset).build(ctx, sel)` (src/parts) → `buildCharacter`
returns `{root, skeleton, clips, rig, meshes}` (src/build) → preview (src/ui) / `exportGlb` (src/export).

## Extension points

### Part presets (clothing / accessories / extra body presets)
1. Create a file, e.g. `src/parts/clothing/top-tshirt.ts`, that calls
   `registerPreset({ id, label, slot, source: 'procedural', build(ctx, params) { ... } })` at top level.
2. Add **one line** `import './top-tshirt';` to that folder's `index.ts`
   (`parts/body/index.ts`, `parts/clothing/index.ts`, `parts/accessories/index.ts`).
- Author geometry in **bone-local space** and call `rigidBind(geom, ctx.rig.boneIndex.Spine1, ctx.rig.skeleton, material, name)`.
- Accessories: author in **socket space** (origin = socket point) and call
  `socketBind(geom, ctx.rig.sockets[params.socket], params, ctx.rig.skeleton, material)` — it applies the
  config's offset/rotation/scale. Sockets: `head-top`, `face`, `back`, `hand_L`, `hand_R`.
- Sizes: use `ctx.rig.dims` (headHeight, torsoWidth, upperArm, limbRadius, …) so parts follow sliders.
- Colours: `ctx.materials.get(params.colors[0] ?? fallback, { kind: 'cloth' })` (cached, preview mode aware).
- Primitives: `src/parts/geometry.ts` (`sphere`, `box`, `cylinder`, `capsule`, `limb`, `merge`, `SIDES`).
- Preset ids must be unique per slot; `none` is reserved (= empty slot).
- `hidden: true` marks a legacy/internal preset: still registered (old configs, GLB fallbacks) but skipped by
  `listPresets(slot)` (UI, randomizer, preset characters); use `listPresets(slot, { includeHidden: true })` to see all.
  The procedural heads (`round`, `square`, `egg`, `bean`) are hidden; the clay heads are the visible options.
- Tests in `src/parts/parts.test.ts` automatically cover every registered preset (builds, valid rigid
  binding) and the 5k-triangle budget. Keep presets cheap: ~300 tris for clothing, ~200 per accessory.

### Animation presets
Create `src/anim/presets/<id>.ts` exporting an `AnimPreset` (`id` from `ANIM_IDS`), then add it to
`ANIM_PRESETS` in `src/anim/index.ts`. Use `rotTrack` / `posTrack` from `src/anim/util.ts`
(Euler radians relative to identity rest; positions are offsets from rest). Arms-down ≈ `LeftArm z=-72°`, `RightArm z=+72°`.
The test "clips only target existing bones" covers new clips automatically.

### Triangle budget (`src/parts/budget.ts`, docs/TRI-BUDGET.md)
`buildCharacter(config, { triangleBudget })` (default 26.5k = `TRIANGLE_BUDGET`, SPEC Q70; `null` = off; HI tier: see Quality tiers) downgrades over-budget parts to their
lighter variant (GLB meshes with `cb_lod = 1`; presets expose `lighterTriangles()`), least visible slot first,
never the body, never dropping a part. Read `built.budget` (`total`, `lod1`, `over`, `missingLod`).

### Pose presets (`src/pose/`) — feet are planted on top by src/ik (see IK)
`POSE_PRESETS[id].bones` = Euler XYZ degrees per body bone (rest-relative); `fit[morph]` = corrective deltas
per body-type / frame morph, scaled by the morph weight. Always pass `fit: poseFitOf(config.body)` to
`applyPose` / `buildPoseClip` (viewport, thumbnails, export do). `src/pose/poseMesh.test.ts` measures every
pose on the real skinned v2 body + tee + trousers for all body types/frames (helpers in
`src/test/skinProbe.ts`: rest-labelled regions + star-shaped depth profiles). It fails when a body or clothing
re-export moves the arms into the body; re-fit with the tool: `POSE_FIT=1 npx vitest run src/pose/fit.test.ts`
(coordinate descent + random moves over the arm Eulers, base + fit deltas, on all 8 body variants; writes
/tmp/pose-fit.json; env POSE_FIT_ONLY, POSE_FIT_LOAD, POSE_FIT_REPORT, POSE_FIT_SHOULDERS, POSE_FIT_REG,
POSE_FIT_RANDOM), then paste the values. Limits live in `src/pose/poseLimits.ts` (rest ON clothes, ≥ 3 mm from the
bare head and for hanging arms).

### IK (`src/ik/`; Q68)
- `twoBone.ts`: analytic two-bone IK with pole vector. `solveTwoBonePositions` (pure) and `solveTwoBoneIK(chain,
  target, pole, { endWorldQuaternion })` — rotates root + mid only (bone lengths exact), clamps to the reachable
  shell, mid joint always on the pole side (twist-consistent aim frames → no flips). `chainPole` = FK bend side,
  fallback direction when straight. Chains (`chains.ts`): arms Arm→ForeArm→Hand (elbows back), legs UpLeg→Leg→Foot
  (knees forward).
- `ground.ts` foot planting: `groundInfo(meshes, rig)` (rest pose, morphs applied) collects every foot vertex
  (≥ 50 % Foot/ToeBase weight) with its skin weights; `plantFeet(rig, ground, { airborne })` per frame = hip offset
  (lowest sole to y = 0) → ankle flatten (yaw-only, blended by contact; partial contact = heel/toe pivot) → leg IK,
  refined against the exact LBS-skinned foot (secant/Illinois root find; hips drop when a planted leg can't reach).
  `AnimPreset.airborne` time ranges (jump flight) only prevent sinking. `bakeGroundedClip` bakes at 30 fps;
  `exportClips(clips, config, selected, { ground, grips })` bakes every body clip + the pose clip. Clips are sampled
  with `sampleClip` (not AnimationMixer: its PropertyMixer skips writes whose value didn't change, which breaks
  after a `skeleton.pose()` reset + IK). `src/ik/ground.test.ts` locks soles within 2 mm of the floor for every
  frame × type × leg length, stand pose + every clip.
- `pose.ts` `poseFrame(rig, input)`: rest → pose preset / clip sample → foot planting → custom effectors → grips
  (viewport, export; thumbnails plant only). Custom pose = `config.pose.ik` (v6): per effector (`hand_L/R`,
  `foot_L/R`) offset in metres from where the preset (+ planting) puts that wrist/ankle; edited with the viewport
  drag handles (`ui/PoseHandles.tsx`, Pose panel → "Drag hands & feet"); exported as an extra `pose_custom` clip.

### Grip sockets (hand-to-prop, `src/ik/grip.ts`; Q68c)
Contract for handheld / back parts (no shipped part has them yet; tested with synthetic parts):
- In Blender add an **empty** named `cb_grip`, `cb_grip_L` or `cb_grip_R` (`.001` suffixes ok), or set custom
  property `cb_grip` = true | `"L"` | `"R"` on any node. Position = the grip point, modelled at the default rig
  like the mesh. `readGrips` (template.ts) reads them into `PartTemplate.grips`; `buildFromTemplate` places them like
  the geometry (placement + proportions) and stores `mesh.userData.cbGrips: GripSocket[]` (bone = the item's socket
  bone, bone-local offset). Procedural presets may set `userData.cbGrips` themselves.
- `cb_grip` on a **handheld** item = palm point: the item is shifted so this point sits on the holding hand's
  socket (`hand_L` / `hand_R`). `cb_grip_L` / `cb_grip_R` = reach targets: that hand's palm is driven onto the point
  with arm IK (two-handed props; backpack straps). `cb_grip` on a **back** item = `cb_grip_R`. A handheld item's
  holding hand never reaches for its own item's grips. Chibi arms are short (~19 cm): place reach grips within
  arm's length of the shoulder in the stand pose, or the IK clamps (arm straight towards the grip).

### Hair bones + secondary motion (`src/rig/hairBones.ts`, `src/anim/spring.ts`; Q74)
- **GLB contract (hair parts with dangling locks):** besides the `mixamorig*` joints, a hair part's skins may use
  extra joints with these EXACT names (`HAIR_BONE_NAMES`; a Blender `.001` suffix is ignored), parented
  `Head → Hair_TailL_01 → Hair_TailL_02 → Hair_TailL_03`, `Head → Hair_TailR_01 → _02 → _03`,
  `Head → Hair_Bang_01 → Hair_Bang_02`, `Head → Hair_Pony_01 → _02 → _03` (centre ponytail, Q79) (`HAIR_BONE_PARENT`, `HAIR_CHAINS`). Any subset is fine (a missing middle
  bone re-parents its child to the nearest present ancestor). Only the joint's **bind position** (head, from the
  inverse bind matrix) is used: bone roll/orientation is ignored — builder bones have identity rest rotation like
  every rig bone. Place `_01` at the tie (root of the lock), the next joints down the lock; the tip is extrapolated
  from the last segment (keep the last two joints roughly along the lock). Model at the default rig like everything
  else. Weights: scalp + bead ties 100 % `Head`, grading smoothly onto the chain towards the tip (≤ 4 influences,
  sum 1). Any slot may carry them, but the spring expects them to hang off the head.
- **Merge:** `templateFromScene` keeps the joints (`PartTemplate.hairBones` = default-rig rest positions; template
  skin indices `HAIR_INDEX_BASE (52) + k`). `buildFromTemplate` deforms them like the Head (proportions + accessory
  placement), appends them to the character skeleton IN PLACE (`ensureHairBones`: same Skeleton object, bones after
  the 52 rig bones, inverse bind = rest, idempotent per name, so lod1 rebuilds / several parts share them) and remaps
  the mesh skin indices. `rig.hair` = `{ bones, index }`. No hair joints → skeleton/rig unchanged. Works with morphs,
  `cb_lod`, cover ids (untouched) and `skeleton.pose()` (restores hair rest too).
- **Spring:** `HairSpring.create(rig)` (null without hair bones) — per chain, Verlet particles on the joints after the
  root + the tip, pulled to their rigid-follow goals (stiffness, falloff `tipStiffness` towards the tip), damped,
  gravity relative to the upright head (a static upright head settles exactly at the authored rest), exact segment
  lengths, deviation from the rigid direction clamped to `maxAngle`; fixed 120 Hz substeps with the head interpolated
  across the frame (frame-rate independent); anchor jumps > 0.5 m reset. Writes hair-bone local rotations ONLY, so
  call `step(dt)` after `poseFrame` + hands (IK / foot planting / grips are never touched). Defaults
  `HAIR_SPRING_DEFAULTS` (tails ~1.7 Hz, ζ≈0.4, 25° clamp; bangs stiff, 10°).
- **Viewport:** on by default; View menu → Motion → "Hair physics" (`previewStore.view.hairPhysics`, persisted in
  `cb.view.v1`); off = hair stays at rest.
- **Export:** the GLB contains the hair bones (children of `mixamorigHead`) + skins. `exportClips(..., { hair:
  hairSpecOf(built.rig) })` runs `bakeHairClip` on every body clip after foot planting and on `pose_<id>` /
  `pose_custom`: sampled at 30 fps on a fresh rig carrying the same hair bones, warm-up pre-roll over whole loops
  (≥ 2 s) so the clip starts settled, last key blended onto the first (loop-continuous); static clips get one key with
  the settled pose. Adds one `Hair_*.quaternion` track per hair bone (plain keyframes, no runtime physics needed);
  hand / face clips are untouched. Tested on a synthetic GLB in `src/anim/spring.test.ts`.

### 3D face (`src/face/blendshapes.ts`, `src/face/face3d.ts`; Q67)
- Body GLB contract (cb-s1 rev10): face meshes with material regions `eye` / `brow` / `mouth` / `tongue` / `blush` and morph
  targets named with the 25 ARKit keys (`ARKIT_KEYS`); the body itself may carry `jawOpen`, `cheekPuff`,
  `cheekSquintLeft/Right`. Feature-detected (`isFace3D(meshes)` / `glbFace3D(slot, id)`): with it the `face` plate
  region is dropped; without it the 2D atlas path below stays as is.
- Colours: `eye` ← `face.eyes.color` (glossy bead: MeshPhysical clear coat, roughness 0.18), `eye_hl` (rev10
  catchlight meshes `eye_hl_L/R`) = fixed white, emissive 1.0, never recoloured (emissive kept in the export), `brow` ← `face.brows.color`,
  `mouth` ← `face.mouth.color`, `tongue` authored. `brows: none` hides brow meshes.
- Expressions = `EXPRESSION_WEIGHTS[name]` (ARKit sides are the character's); the 2D feature presets become
  `PRESET_OFFSETS` (no config change). `faceWeights(face, expression)` = offsets + expression, clamped; applied at
  build (with the body/head morphs) and per frame in the viewport (`applyFaceWeights` touches only ARKit morphs) +
  idle blink (`blinkWeight`). Expression / feature cards render the 3D head (`useFaceCardThumb`) when present.
- Export: morph names in `mesh.extras.targetNames` (GLTFExporter), a looping `face_blink` clip (play over any clip),
  root extras `faceExpressions` (full weight set per expression) + `faceExpression`; `public/face-helper.js`
  `setExpression` / `getExpression` / `startAutoBlink` use them on 3D exports, the atlas cells otherwise.
- Tested against a synthetic rev10-style GLB (`src/face/face3d.test.ts`).
- Blush (Q67b): mesh(es) with material region `blush` and UVs over a 0..1 square per cheek; coloured from
  `face.cheeks.color`, shared radial falloff as colour map (alpha → glTF BLEND), transparent, depthWrite off,
  polygonOffset; opacity = 0.7 × the expression's cheek strength; `cheeks: none` hides; hidden in debug views.

### Face (`src/face/`, 2D atlas path)
Implement `drawFaceAtlas(faceConfig)`; pass the resulting material via
`buildCharacter(config, { materials: new MaterialFactory({ mode, faceMaterial }) })`.
The `round` head preset already adds a face plate mesh named `face` when `ctx.materials.face()` is non-null;
other head presets should do the same.

### Config (`src/config/`)
`schema.ts` is the single shape; `createDefaultConfig()` in `defaults.ts`; `migrate(unknown)` in `migrate.ts`
(bump `CONFIG_VERSION` + add a step when the shape changes). `presets.ts` / `random.ts` are stubs.

### Store / UI (`src/store/`, `src/ui/`)
`editorStore.ts` and the SlotList/SlotPanel/AnimationBar/Toolbar/ExportDialog components are stubs.
`Viewport` takes `config` + `clip`; `listPresets(slot)` drives option lists; `PROPORTION_RANGE` drives sliders.

### Export (`src/export/`)
`exportGlb(root, { clips, scale })` clones (SkeletonUtils), resets to rest pose, converts every material via
`toStandard` (smooth clay MeshStandard, GGX, metalness 0, no flatShading; roughness = the region's authored value,
see Surface below) and returns a binary GLB ArrayBuffer. Every normal-mapped mesh gets TANGENT attributes
(`ensureTangents`: three's `computeTangents` on a geometry copy, degenerate-UV tangents repaired) and its
normalScale.y flipped to the glTF positive convention (GLTFLoader negates y only for tangent-less meshes).
`src/export/surface.test.ts` enforces: TANGENT wherever a normalTexture is used, roughnessFactor / normalTexture.scale
follow the config, and linear blend skinning limits (≤ 4 joints per vertex — no JOINTS_1 — weights sum 1 ± 1e-4).
`downloadBlob()` for the browser. `faceHelperSource.ts` + `public/face-helper.js` are stubs.
Node tests use the FileReader polyfill in `src/test/setup.ts`.

### Surface (GGX roughness, normal strength; Q66)
- Config v5: `PartSelection.roughness?: number[]` (index-aligned with `colors`: 0 = main/hair, 1 = accent, 2 = detail),
  `PartSelection.normalStrength?: number` (× the baked normalScale), `skin.roughness?: number` (every skin region;
  skin regions use `body.normalStrength`). Absent = default: `PartPreset.roughness[i]` if the preset declares it, else
  per kind (skin 0.6, cloth 0.8, hair/other 0.7). Read with `regionRoughness(slot, sel, i, presetDefaults)`.
- `MaterialFactory.get(color, { roughness })` (cache key includes it) also tags every material with
  `userData.cbRoughness` so toon previews export the right roughnessFactor (`exportRoughness`).
- GLB templates keep their authored UVs on every mesh (UV checker view); meshes authored without UVs show
  `NO_UV_COLOR` in that view.

### View modes / lighting (`src/ui/viewModes.ts`, `src/ui/lighting/`; Q66, Q69)
- `applyViewMode(root, mode, { bone })` → restore fn. Modes: `shaded`, `wireframe` (per-part-colour skinned overlay
  child sharing geometry/skeleton/morph influences, marked `userData.cbViewOverlay`), `uv` (checker replaces the map,
  normal map kept), `normals` (MeshNormalMaterial + normal map), `roughness` (greyscale roughnessFactor), `weights`
  (LBS heatmap of one bone via onBeforeCompile on MeshLambert; shared `cbBone` uniform). All stock materials, so
  skinning + morphs work. Used by the Viewport (after the material prune effect) and by `renderThumbnail({ view })`.
- `previewStore.view` (`ViewSettings`, persisted in localStorage `cb.view.v1`): mode, weightBone, shadows,
  shadowType (`pcf` | `pcfsoft`), shadowMapSize (1024/2048/4096), dof. UI: Toolbar → `ViewMenu`.
- Three-point rig in `cozy.ts` (`COZY.key*/fill*/rim*`, `addThreePointLights`), mirrored in `public/cozy-lighting.js`.
  three r18x removed PCFSoftShadowMap: both qualities use PCFShadowMap and differ in `shadow.radius`;
  `shadowParams` scales bias/normalBias with the texel size. DoF = postprocessing DepthOfField focused on
  `lighting/focus.ts#focusTarget` (head bone, written by the Viewport each frame); off by default.

### GLB parts (Blender pipeline, `tools/blender/`, `src/parts/glb/`)
Clay-style parts are authored by headless Blender scripts and shipped as GLBs; procedural parts stay as fallbacks.
- **Pipeline:** `npm run assets` = `tools/blender/dump-rig.mjs` (writes `rig.json`: default `computeDims`, bone
  rest positions, sockets, clay face plate) → `blender -b --factory-startup -P tools/blender/build_parts.py`
  (`parts.py` builders → `public/parts/<slot>/<id>.glb` + `public/parts/manifest.json`). `npm run assets:preview`
  renders `/tmp/cb-pilot/*.png` from the exported GLBs. Override the binary with `BLENDER=/path/to/blender`.
  Re-run after changing `computeDims`/sockets — a test fails when `manifest.json` rig dims are stale.
- **Authoring contract:** model in T-pose at the default rig dims, in three space (helpers convert to Blender
  axes; glTF export uses +Y up). One GLB per part, meshes only (no skeleton). Every mesh object has custom
  property `bone` (BoneId, e.g. `Spine1`) or `socket` (e.g. `head-top`), exported as glTF extras → `userData`.
  Material names are colour regions: `skin`, `main`, `accent`, `detail`, `hair`, `eye`, `face` (`.001` suffixes ok).
  Put limb tube ends on joints as domes centred on the joint (rotation-invariant: no humps/rings when posed).
  **Hair envelope:** every clay head stays within ±6 mm of the clay-round head wherever hair sits (only the
  jaw/cheek/chin may differ) and shares `clayFacePlate`, so any clay hair fits any clay head (tested per head × hair).
- **Binding:** `templateFromScene` keeps each mesh in default character space; per build `buildFromTemplate`
  subtracts the default bone/socket position, scales by `boneScale(bone, dims, defaultDims)` (sliders stretch
  each segment), then `rigidBind` / `socketBind` (accessory offset/rotation/scale applied).
- **Stale cover ids:** a covering part whose fragment `bodyHash` differs from the body's is loaded but its
  `coverBody` ids are ignored (no culling under it, console warning, `staleCoverParts()`), so a body re-publish
  never punches holes before the clothing is re-exported. glb.test's hash check still fails until then.
- **Colour contract:** `skin` → body slots `colors[0] ?? skin`, other slots skin; `main`/`hair` → `colors[0]`;
  `accent` → `colors[1] ?? 0.72 × colors[0]`; `detail` → `colors[2]`; `eye` → authored; `face` →
  `ctx.materials.face()` (mesh dropped when null; UVs recomputed from `clayFacePlate` so the atlas maps exactly).
- **Loading:** pilot ids (`src/parts/glb/pilot.ts`) are registered at import as `source: 'glb'` presets that
  render their procedural `fallback` until loaded, so `buildCharacter` stays synchronous and default ids always
  resolve. In the browser, `src/parts/glb/index.ts` fetches the manifest + GLBs; `main.tsx` awaits
  `glbPartsReady` before the first render; `onGlbPartsLoaded` / `glbPartsVersion()` drive Viewport rebuilds and
  thumbnail cache keys. Node tests load from disk: `loadGlbParts(fsFetch)`. Manifest entries not in the pilot
  list are registered when loaded (mass-produced presets need only a `PARTS` entry in `parts.py`).

### Quality tiers HI / STD / LITE (SPEC Q77; `src/parts/budget.ts`, `src/parts/glb/{template,build}.ts`)
- **GLB contract (Blender workers):** one GLB per part carries up to three copies of each mesh, tagged with the
  custom property (glTF node extras) `cb_lod`: **`"hi"`** (string) = HI (cage subdivided once + baked, same skin
  weights format, ≤ 4 influences, **every morph key of the STD mesh, same names**, same material/region names),
  absent or `0` = **STD**, `1` = **LITE**. `cb_variant` (`hat` / `nohat`) combines with every tier: ship a HI copy per
  variant (`hair_hi` nohat + `under_hi` hat). Hair joints (Q74) are per part, so HI copies may weight them like STD.
- **Pairing:** a HI mesh replaces the STD mesh(es) with the same key = custom property `cb_key` if set, else the
  mesh name without `.NNN`, `_x`, `_hi`, `_lod1` suffixes (+ the variant). STD meshes without a HI counterpart stay
  in HI builds (e.g. ship only `body_hi` and keep the STD `eye` / `brow` / `mouth` meshes). LITE is whole-part as
  before (`cb_lod = 1` copies replace all STD meshes of the part). Name HI objects `<name>_hi` (or set `cb_key`).
- **Body HI cover ids (`cb_src_index`):** cover culling works on STD body vertex ids (`_vid`, the id space of the
  manifest `coverBody` runs), so clothing never needs HI-specific cover lists. The HI body mesh must carry, per
  vertex, the STD body vertex id it derives from: preferred a FLOAT point attribute **`_cb_src_index`** (glTF
  `_CB_SRC_INDEX`; keep the leading underscore so the exporter writes it), alternatively an extras array
  `cb_src_index` (node / mesh / primitive extras, glTF vertex order) or the `_vid` attribute itself holding STD ids.
  Rule for subdivision: original corners → their own STD id; edge and face points → the STD corner of the quadrant
  they belong to (nearest original vertex; ties: any adjacent corner). A HI triangle is culled when all three of its
  vertices map to hidden STD ids (= culled area matches STD within half an STD edge). Negative id = never hidden.
  Length must equal the vertex count (load fails otherwise). A HI body without ids is simply not culled. Other HI
  parts need nothing. The legacy `_cover` bit path is STD-only.
- **Manifest (optional):** `hi` triangle count next to `triangles` / `lod1` (informational; the app counts itself).
- **Template / build:** `templateFromScene` keeps all tiers (`PartMeshTemplate.lod` = `'hi'` | `1` | undefined, `key`;
  HI `cb_src_index` → `_vid`; HI mouth morphs conformed to the HI body). `templateMeshes(tpl, { detail })`
  (`'hi'` | `'full'` = STD | `'lod1'`) picks the copies; `tierTriangles(tpl, ctx, tier)` = per-part triangles per
  tier (null = tier not shipped); presets expose `tierTriangles` / `tierOf`.
- **buildCharacter(config, { quality })** (`'hi'` | `'std'` default | `'lite'`): every part at that tier, falling back
  to STD per part. Budget: `triangleBudget` default `HI_BUDGET` (120k, Q77b) on HI, `TRIANGLE_BUDGET` (26.5k) otherwise;
  over it parts step down ONE tier (HI → STD, STD → LITE; LITE has nothing lighter) in `DOWNGRADE_ORDER`, body never.
  `built.budget.tier` / `slotTier` = requested / actual per slot; `tierLabel()` ("High (mixed)").
- **Viewport:** `previewStore.view.quality` (default `'hi'`, persisted in `cb.view.v1`), View menu → Quality
  High / Standard / Lite; the toolbar chip shows tier + triangles. Thumbnails build STD (speed).
- **Export:** dialog Quality High / Standard (default) / Lite via `exportBuildOptions` (`src/export/quality.ts`):
  High = HI meshes (STD per part when missing), no budget; Standard / Lite = auto budget unless "Ignore the budget".
  Morphs, skins, hair bones and face3d meshes export at every tier. Tests: `src/parts/glb/tiers.test.ts` (synthetic GLBs).

### Face bones + rig view (SPEC Q78; `src/rig/hairBones.ts`, `src/face/rigControls.ts`, `src/ui/RigView.tsx`, `src/ui/RigPanel.tsx`)
- **Face bone contract (Blender workers):** body (or any part) skins may use joints named exactly `Jaw`, `LeftEye`,
  `RightEye` (`FACE_BONE_NAMES`; `mixamorig` prefix and `.001` suffix tolerated), all parented to `mixamorigHead`.
  Only the bind position is used (identity rest rotation like every rig bone): `Jaw` at the jaw hinge (below/behind the
  ear line), eye bones at the eyeball centres (character's left = +X = `LeftEye`). Weights: lower lip/chin/lower teeth/
  tongue grade onto `Jaw`; eyeballs (+ catchlights) 100 % on their eye bone. Same machinery as hair bones
  (`EXTRA_BONE_NAMES` = hair then face; template index `HAIR_INDEX_BASE + k`, appended to the skeleton in place,
  deformed with the Head, exported as children of the Head). Never simulated or baked by the hair spring.
  The app does not yet rotate Jaw / eye bones from jawOpen / eyeLook* (the blendshapes carry the motion); a bone
  driver can follow once rev13 defines how much each does.
- **Blendshape names:** `ARKIT52_KEYS` (Apple's exact 52) + `VISEME_KEYS` (15 Oculus/RPM `viseme_*`) =
  `FACE_SHAPE_KEYS`; `applyFaceWeights` / `faceMorphMeshes` drive / detect all of them by name (other morphs untouched).
- **Config:** optional `face.weights` (key → -1..1) = saved rig offsets added on top of the expression in `faceWeights`
  (clamped 0..1; so export and thumbnails see them). `migrate` keeps known keys only.
- **Rig view** (View menu → Display → Rig, `view.mode = 'rig'`, shaded materials): `SkeletonOverlay` (lines to parent +
  joint dots, always on top, colours body / finger / hair / face, updated every frame after the pose); on-face controls
  (`FACE_CONTROLS`; anchored by `faceAnchors` to the build's eye / brow / mouth mesh centroids in rest space, socket
  fallback per missing feature, carried every frame by the Head skinning matrix, hidden when the face turns away; small
  dots that expand into a semi-transparent box on hover / click-select; knob (u, v) → blendshape pairs via
  `controlWeights`, tooltip `mouthStretch 0.6 / smile -0.2`, double-click resets, Esc / click elsewhere deselects); `RigPanel` slider panel (collapsible,
  search, grouped, Reset, disabled for keys the character lacks); IK handles (PoseHandles) shown too. Box and slider
  edits are `previewStore.rigWeights` overrides (preview-only, applied only in rig mode) until "Save to expression"
  (`saveRigWeights` → `config.face.weights`, undoable). IK handle drags write `config.pose.ik` as in pose editing.
- **Glasses tuck (Q76b):** hair meshes with a `glasses_tuck` morph get it = 1 while a glasses part is worn (every
  tier / variant), else 0 (`GLASSES_TUCK` in `src/parts/glb/build.ts`); hair without the key is unaffected.
- Tests: `src/ui/rig/rigView.test.ts` (synthetic GLB: ARKit 52 + visemes + Jaw/Eye bones), `src/parts/glb/tiers.test.ts` (tuck).

## Commands
`npm run dev` · `npm test` · `npm run build` (node via nvm: `export PATH=$HOME/.nvm/versions/node/v22.17.1/bin:$PATH`).
