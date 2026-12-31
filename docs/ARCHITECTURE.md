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
`buildCharacter(config, { triangleBudget })` (default 26.5k = `TRIANGLE_BUDGET`, SPEC Q70; `null` = off) downgrades over-budget parts to their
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

## Commands
`npm run dev` · `npm test` · `npm run build` (node via nvm: `export PATH=$HOME/.nvm/versions/node/v22.17.1/bin:$PATH`).
