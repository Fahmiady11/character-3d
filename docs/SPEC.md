# Character Builder — MVP Spec

Web app to assemble chibi low-poly 3D characters and export them as `.glb`
(mesh + skeleton + animation clips) for use in other three.js projects.
Style reference: cozy chibi low-poly look (big head, small body, flat colors).
All geometry is original and procedural — do NOT copy any third-party asset pack.

## Stack
- Vite + React + TypeScript (strict) + three + @react-three/fiber + @react-three/drei + zustand
- Vitest for tests. No backend. Desktop-only. UI language: English.

## Decisions (settled)
1. Output: `.glb` via three `GLTFExporter` (binary), embedded textures.
2. Parts: procedural low-poly geometry now; architecture keeps a slot for importing GLB parts later (`source: 'procedural' | 'glb'` in part preset type, only procedural implemented).
3. One chibi humanoid template. Proportions via sliders: height, bodyWidth, armLength, legLength, headSize.
4. Face: 2D canvas-drawn texture on head front. All expressions packed in one **face atlas** (grid of cells). Expression = UV offset.
5. Skeleton: fixed humanoid, auto-generated, Mixamo-compatible names in three.js-sanitised form (`mixamorigHips`, `mixamorigSpine`…; colon form breaks PropertyBinding — always use `boneName()` from src/rig/bones.ts). No finger bones.
6. Skinning: **rigid per part** — each part mesh is a `SkinnedMesh` bound to the shared skeleton with 100% weight on one bone. Joints hidden by spheres/capsules.
7. Hands: mitten/ball shapes, a few presets.
8. Animations (MVP): procedural keyframe presets `idle, walk, run, jump, wave, sit, dance`, built as `THREE.AnimationClip` targeting bone names. All exported in GLB. Pose editor/timeline = phase 2. Mixamo FBX import/retarget = phase 2.
9. Face expressions are NOT baked in GLB (glTF can't animate texture swaps). Ship `face-helper.js` (plain ES module, no deps besides three passed in) with `setExpression(model, name)`, `startAutoBlink(model)`, `toToon(model)`.
10. Materials: preview may use toon; export converts everything to `MeshStandardMaterial` (roughness 1, metalness 0, flatShading).
11. Budget: < 5k triangles per character; height ≈ 1 m (1 unit = 1 m).
12. Persistence: character config JSON with `version` + `migrate()`. localStorage autosave + import/export JSON file.

## Slots
| slot | kind | notes |
|---|---|---|
| head | body | shape presets (round, square, bean…) + skin color |
| face | face | eyes, brows, mouth, cheeks — each preset + color |
| hair | accessory | socket head-top |
| hat | accessory | socket head-top |
| glasses | accessory | socket face |
| top | clothing | shell over torso/upper arms |
| bottom | clothing | shell over hips/legs |
| shoes | clothing | over feet |
| back | accessory | bag/cape, socket back |
| handheld | accessory | socket hand_R (option hand_L) |
| skin | body | skin color for body/hands |
| proportions | body | sliders |

Each slot: 3–6 procedural presets + color picker(s). `none` allowed for optional slots.
Accessory sockets: `head-top`, `face`, `back`, `hand_L`, `hand_R`; each accessory has offset/rotation/scale editable via gizmo.

## Editor UI
- Center: R3F viewport, orbit camera, grid floor, cozy lighting.
- Left: slot list (tabs/icons). Right: options for active slot (presets, colors, sliders).
- Bottom: animation picker + play/pause + speed.
- Top toolbar: Export, Save, Load, Undo, Redo, Randomize, Preset characters (3–4).
- Export dialog: file name, clip checklist (default all), scale; downloads `<name>.glb` + `face-helper.js`.

## Architecture (module boundaries — workers must respect these)
```
src/
  config/      schema.ts (CharacterConfig, version, defaults), migrate.ts, presets.ts (preset characters), random.ts
  rig/         bones.ts (names, hierarchy), skeleton.ts (buildSkeleton(proportions) -> {skeleton, bones, sockets})
  parts/       types.ts (PartPreset, PartContext), registry.ts, body/*.ts, clothing/*.ts, accessories/*.ts
  face/        atlas.ts (drawFaceAtlas(faceConfig) -> CanvasTexture + cell map), expressions.ts
  anim/        types.ts, presets/<name>.ts (buildClip(rigInfo) -> AnimationClip), index.ts
  build/       buildCharacter.ts (config -> {root: Group, skeleton, clips})
  export/      exportGlb.ts, materials.ts (toStandard), faceHelperSource.ts
  store/       editorStore.ts (zustand, undo/redo history, autosave)
  ui/          App.tsx, Viewport.tsx, SlotList.tsx, SlotPanel.tsx, AnimationBar.tsx, Toolbar.tsx, ExportDialog.tsx
public/face-helper.js
```
Part preset contract (in `parts/types.ts`):
```ts
interface PartContext { rig: RigInfo; config: CharacterConfig; materials: MaterialFactory }
interface PartPreset { id: string; label: string; slot: SlotId; source: 'procedural';
  build(ctx: PartContext, params: SlotParams): THREE.SkinnedMesh[] }
```
Each built mesh is rigid-bound to one bone (helper `rigidBind(geometry, boneIndex, skeleton)` in `parts/`).

## Verification
- Vitest: config defaults/migrate, skeleton bone names & hierarchy, every preset builds without throwing and binds to valid bones, triangle budget < 5k for default + random configs, each anim clip only targets existing bones.
- Round-trip test: export GLB → parse with GLTFLoader (node env) → skeleton bone names + all clips present.
- Manual/browser check of UI.

## Phase 2 (out of scope)
Pose editor + keyframe timeline, Mixamo FBX import + retarget, finger bones, non-humanoid, extra slots, GLB part import.

## Visual option cards (decided after MVP, Q31–Q34)
- Every option card shows a rendered thumbnail, small text label under it.
- Part preset cards: the CURRENT character with that option applied, camera framed on the slot area
  (hair/hat/glasses/head/face → head; top/back → torso; bottom → hips/legs; shoes/feet → feet; hands/handheld → hand).
  Rendered offscreen with ONE shared WebGLRenderer, cached (key = slot+preset+relevant config hash).
- Refresh on color/skin/proportion change, debounced ~300 ms, only for the open slot; shimmer placeholder while pending.
- Face feature + expression cards: 2D thumbnails drawn from the face atlas (cheap).
- Preset characters: grid of full-body cards (replaces dropdown).
- Animation cards: static characteristic-pose snapshot; hover plays that clip in the main viewport.

## Style upgrade: soft clay / vinyl-toy look (Q23–Q39, supersedes low-poly decisions 3, 10, 11)
Target look: smooth rounded "clay toy" characters (reference images supplied by user; match the general style only, never copy specific characters/assets).
- Q23 Budget: ~25k triangles per character.
- Q24 Smooth shading everywhere. Clay material: MeshStandardMaterial roughness ~0.7, metalness 0. Export keeps smooth shading (no flatShading). Toon preview stays optional.
- Q25 Preview lighting: soft environment, soft shadows, ambient occlusion (N8AO or similar), AgX tone mapping, neutral grey backdrop. Ship `cozy-lighting.js` helper (`setupCozyLighting(scene, renderer, THREE)`) with exports.
- Q26 Assets authored by **headless Blender Python scripts** (`blender -b -P`), primitives + subdivision + smooth shading, hair from clumps (curves/metaballs → mesh), 3D ears + nose, clothing details (collars, cuffs, hems, buttons). Exported as one GLB per part. Procedural three.js parts remain as fallback.
- Q36 Colour contract: materials named by region `skin`, `main`, `accent`, `detail`, `hair`, `eye` → builder overrides colours by region name.
- Q37 Binding contract: parts modelled in T-pose at default rig dims (Mixamo-sanitised bone names), each mesh object has custom property `bone` (bone id, e.g. `Spine1`) or `socket` (e.g. `head-top`) → builder rigid-binds. Proportion sliders scale parts per bone segment; slider ranges narrowed to avoid distortion.
- Q38 Scripts in `tools/blender/`, generated GLBs committed in `public/parts/`, regenerate with `npm run assets` (needs Blender). App + tests run without Blender.
- Q27 Default proportions like reference: head ≈ 30% of height, small shoulders, short legs, slightly large hands.
- Q28 Face: atlas 2048, iris with gradient + white highlight, lid lines, soft gradient blush, 12 expressions (neutral, smile, blink, happy, surprised, sad, angry, wink, sleepy, smirk, tired, laugh). Nose + ears are 3D geometry.
- Q29 Hands: mitten with separate thumb, no finger bones.
- Q30 Joints: rigid per part + overlap, hidden by clothing.
- Q39 Pilot first: one character (head+ears+nose, face, hair short, body, hands, top tshirt, pants, sneakers) → user approves look → mass-produce remaining presets.

## Quality pass v2 (Q40–Q43, decided after pilot)
- Q40 Single style: legacy procedural presets hidden in UI for all slots; saved configs + preset characters migrated to clay ids; slots without a clay version become `none` (optional) or the clay default; default preview mode Standard.
- Q41 Modelling technique v2: headless Blender scripts using **subdivision cage modelling** (low-poly cage → Catmull-Clark level 2–3), one continuous body, hair locks from cages, clothing derived from the body surface (offset shells + collar/cuffs/buttons/hems). Workflow is **asset-first**: perfect the look in Blender (Cycles renders compared side-by-side with the reference) before integrating into the builder.
- Q42 Preview materials: skin uses MeshPhysicalMaterial with sheen + soft fake-subsurface; full device pixel ratio + better AA. Export stays glTF-standard.
- Q43 Body = one continuous skinned mesh with smooth weights on the Mixamo-named skeleton (supersedes Q30 rigid-per-part for the body). Clothing either skinned with the body weights (data transfer) or as separate skinned meshes. Proportion sliders act on bones.

## Hair presets (user reference sheet: docs/reference/hair-sheet.png)
Clay hair presets to produce, each checked against the sheet's front/side/back/top views:
- Male: `short-textured` (short messy), `side-part` (classic side part), `curls` (short natural curls), `pompadour` (undercut/pompadour), `top-knot` (man bun / top knot)
- Female: `bob-bangs` (bob with bangs), `long-wavy`, `high-ponytail`, `space-buns` (double buns), `twin-braids` (pigtail braids)
All must fit the hair-envelope contract (any clay head), sit under clay hats, and have smooth sculpted locks (no helmet look).

## Asset catalog & extensions (Q45–Q51; reference sheets in docs/reference/)
Sheets: body-sheet.jpg (head shapes, expressions, skin palette, proportions), body-parts-sheet.jpg (torso types, arms, hands, legs, feet),
clothing-sheet.jpg (8 tops, 8 bottoms, 8 shoes), accessories-sheet.jpg (hair, hats, glasses, back, handheld), hair-sheet.png (10 hairstyles × 4 views).
- Q45 Hands: ALL gestures on the sheet must work (open palm, relaxed, fist, grip, pointing, thumbs up, peace, clap/cupped).
  - Q45a Full Mixamo finger skeleton: 3 joints per finger, 15 bones per hand (`mixamorigLeftHandThumb1..3`, `Index1..3`, `Middle1..3`, `Ring1..3`, `Pinky1..3`, same for Right).
  - Q45b One chubby 5-finger hand mesh, continuous with the arm (part of the v2 body), per-joint weights, extra loops at the thumb base for clap/cupped. Mitten removed.
  - Q45c Gestures = finger pose data per hand (L/R independent), LAYERED over the body animation (finger tracks override only finger bones: walk + right-hand peace = body walks, fingers hold peace). Builder "Hands" panel with gesture cards per hand; auto `grip` when a handheld item is equipped. Exported as 1-frame clips `hand_L_<gesture>` / `hand_R_<gesture>` + runtime helper `setHandPose(model, side, gesture)` that keeps the gesture applied on top of any playing clip.
  - Q45d Each gesture rendered in Blender and compared with the HANDS row of body-parts-sheet.jpg; automated tests: no finger/finger or finger/palm penetration per gesture; grip fits the handles of handheld items (mug, sword, book).
- Q46 New `pose` slot: static pose presets (stand, wave, arms crossed, hands on hips, sit, walk step, …) as single-frame poses; animations unchanged.
- Q47 Body types + head shapes = morph targets (shape keys) on the one continuous body: torso neutral/slender/muscular/chubby/toddler; head round/oval/chubby/square/heart/toddler. Preset chips + blend sliders; exported as glTF morph targets; clothing follows via transferred shape keys.
- Q48 New `outer` slot layered over `top`: vest, apron, winter jacket, overall straps. `top` = t-shirt, hoodie, button-up, sweater.
- Q49 Catalog = everything on the sheets. Production order after v2 core approval: (1) heads/body types/skin/hands, (2) tops/bottoms/shoes, (3) hair (11), (4) hats + glasses, (5) back + handheld + outer. Parallel workers per category with render-vs-sheet loop.
- Q50 Skin: 8 swatch chips from the sheet (Porcelain, Peach Light, Warm Sand, Sun-kissed Tan, Olive, Warm Brown, Deep Bronze, Dark Espresso) + free picker.
- Q51 Expressions: add `cheeky` (tongue out) and `curious` → 14 expressions, atlas grid 4×4.
- Proportions target (body-sheet): head : torso : legs ≈ 1 : 1 : 1.

## Fidelity pass (Q52–Q56)
- Q52 Face style = hair-sheet faces (docs/reference/hair-sheet.png): small dark-brown eyes with one small highlight, short thin soft brows, small simple mouth line, soft blush, small 3D round nose. Expressions from body-sheet FACE row drawn in this style.
- Q53 Surface detail via GEOMETRY for large details: buttons, pockets, collars, hoodie strings, cap panels + eyelets, shoe soles/laces, rib cuffs where feasible. Q53b: fine detail via baked NORMAL MAPS (+ roughness where useful): denim weave, knit, rib, stitching, clay pores/fingerprints on skin. Maps carry relief only (no colour) so region recolouring keeps working; shipped in the GLB (KHR standard normalTexture).
- Q54 Every item ships with a side-by-side comparison sheet (reference crop | our render, same angle); orchestrator reviews before the user sees it, one sheet per category.
- Q55 Max 2 parallel workers; Blender renders queued, never concurrent.
- Q56 Order: face + clay base character first, then standard set (t-shirt, jeans, sneakers, cap, glasses) rebuilt to Q53 as the reference standard → user approval → other categories.
- Q57 Leg length: keep the 1:1:1 chibi proportion (long trousers read slightly short; `legLength` slider covers longer legs). Standard set approved as the production reference (2026-12-31); t-shirt silhouette (bell shape, bunched hem) is fixed inside stage 2 (tops).
- Q58 Body frame male/female (user, 2026-12-31): new `bodyFrame` morph axis on the one continuous body (preset chips Male / Female + blend slider), combinable with Q47 body types. Male: broader squarer shoulders, straighter torso, slightly thicker neck, narrower hips. Female: narrower rounder shoulders, soft waist, wider hips, subtle chibi bust, slightly slimmer limbs. Same skeleton + same head/face system; every hair/clothing item works on both (clothing follows via transferred shape keys). Default character = Male frame unless config says otherwise; migrate old configs to Male.
- Q59 Arm/hand balance (user): forearm currently too thick for the hand. Slim the forearm and taper to a clear wrist, and enlarge the hand (palm + fingers) ~15% to match the chunky hands on body-parts-sheet. Re-verify gestures, grip on handheld items and sleeve cuffs after the change.
- Q60 Hair finish (user): lock tips must be clean — tapered, smoothly rounded ends, no jagged/frayed/stray fragments; hair must clear the ears (no ear poking through or hair cutting into ears) on every head shape and both body frames. Add an automated hair-vs-ear clearance check to check_penetration.py; ear region gets a margin in the hair-envelope contract. Applies first to the current default hair, then all 11 styles (.29).
- Q61 Trousers vs shoes (user found jeans poking into/through sneakers): layer contract = long-trouser hem sits OUTSIDE and slightly flared over the shoe collar (hem inner radius > shoe collar outer radius + margin), hem bottom stops above the sole; shoe collar is culled/tucked under the hem where they overlap. check_penetration.py must test every bottom × every shoe pair in all animation clips (incl. walk/run/jump/sit) on both body frames; zero visible penetration required.
- Q62 Master turnaround reference (user, 2026-12-31): docs/reference/ref-turnaround-boy.jpg (front / 3/4 / side / 3/4 back / back). This is the overall target for a fully dressed default character; every stage ends with a 5-view turnaround comparison against it. Deltas vs current build to adopt:
  - Eyes: larger dark-navy bead eyes (default eye colour ~#1b2350), glossy, small highlight; short thick brown brows; small round nose; small smile line.
  - Ears: larger rounded C-ears sitting at eye height, clearly visible below the hair.
  - Hair default = short-textured: chunky sculpted clay tufts with pointed tips flicking out, grooves, a few tufts up on the crown, covers the top of the ears without intersecting them (Q60).
  - Arms hang relaxed close to the body in the default stand pose (no A-pose in previews/thumbnails).
  - Default outfit colours: light-blue tee, dark charcoal trousers with rolled cuffs + back patch pockets, sneakers white sole / teal-yellow upper with chunky laces.
  - Surface: subtle hand-made fingerprint / lumpy clay normal detail on skin, hair and clothes; everything seamless, no gaps or holes.
- Q63 Female master turnaround (user): docs/reference/ref-turnaround-girl.jpg — same base, same outfit family as the boy (Q62). Target for the Female frame default: short low pigtails (`short-pigtails` hair preset, new) with yellow bead-ring hair ties + a yellow flower hair clip (hair accessory, small), side-swept fringe, rosy blush; tee variant with a small chest patch pocket (`tshirt-pocket`). Turnaround comparisons are done for BOTH refs (boy on Male frame, girl on Female frame).
- Source freeze protocol: every published body rev ships a frozen source snapshot /tmp/cb-s1/rev<hash>-src/ (body.py, hands.py, rig_fingers.json, gestures data and everything Base imports) so category workers can rebuild parts in-process against the exact body. Body must stay within its tri budget (11500; raised to 12800 by Q70).
- Q64 (user, 2026-12-31): Q55 relaxed to 2 Blender workers + 1 code-only worker (no Blender, no browser automation) for poses, hands panel, polish.
- Q65 Verification rule (after user found defects we missed): every review sheet includes in-app-scale CLOSEUPS (hand per gesture incl. relaxed default, shoulder/collar/pocket, ear+temple+hair from side & 3/4 back, ankle) rendered at ≥800px per tile; small full-body thumbnails are not evidence.

## Rendering & rig tech pass (Q66–Q69, user 2026-12-31)
User asked for 10 features, all as PRODUCTION features (not hidden debug):
1 wireframe overlay, 2 linear blend skinning, 3 two-bone IK, 4 UV checker, 5 tangent-space normals, 6 GGX roughness, 7 facial blendshapes, 8 three-point lighting, 9 PCF shadow mapping, 10 depth of field.
- Q66 Scope = full production. Viewport gets a "View" menu: Shaded / Wireframe overlay (edges over shaded, per-part colour) / UV checker (checker texture replaces base colour, shows UV density + seams) / Normals (tangent-space normal map result in view space) / Roughness (GGX roughness as greyscale) / Skin weights (LBS weight heatmap for a picked bone). Material system: every part is MeshStandard/Physical (GGX microfacet); per-region roughness exposed in the editor (slider per colour region, default from preset) and exported in GLB (roughnessFactor + baked roughness maps where present); clay normal maps are tangent-space with exported TANGENT attributes (MikkTSpace) and a normal-strength control. Skinning stays linear blend skinning (4 influences, normalized) — enforced by an export test (weights sum 1, ≤4 joints/vertex) and visible via the Skin weights view.
- Q67 Face → full 3D (replaces 2D atlas). Eyes = 3D glossy navy bead meshes (#1b2350 default, small highlight via material/spec), brows = clay pill meshes, mouth = sculpted clay line/opening on the head mesh, nose unchanged. Driven by morph targets with ARKit-compatible names (subset: eyeBlinkLeft/Right, eyeWideLeft/Right, eyeSquintLeft/Right, browDownLeft/Right, browInnerUp, browOuterUpLeft/Right, jawOpen, mouthClose, mouthSmileLeft/Right, mouthFrownLeft/Right, mouthPucker, mouthFunnel, mouthLeft/Right, cheekPuff, cheekSquintLeft/Right, tongueOut). The 14 existing expressions become presets = weight sets over these keys (UI unchanged: expression cards). Works on every head shape and both frames (keys transferred like frame_*). Exported in GLB as morph targets with names in mesh.extras.targetNames. Style stays the Q62 clay look (big bead eyes, thick short brows, small smile). Blush stays a texture/decal.
- Q68 Two-bone IK (analytic, pole-vector) for arms (UpperArm–ForeArm–Hand) and legs (UpLeg–Leg–Foot): (a) foot planting — feet stay flat on the floor for every bodyFrame/bodyType/legLength in stand pose and animation clips (ground lock + heel/toe pivot), baked into exported clips; (b) interactive drag handles on hands/feet in the viewport to make custom poses (saved in config, exportable as a pose clip); (c) hand-to-prop: hands attach to grip sockets on handheld/back items. Solver in src/ik with unit tests (reach, clamp at full extension, pole stability, no flip).
- Q69 Lighting: three-point rig (key + fill + rim/back) is the default viewport lighting, tuned to the clay look; PCF shadow mapping on the key light with a quality toggle (PCF / PCF soft, map size 1024–4096, bias tuned to avoid acne/peter-panning); depth of field toggle (off by default, focus on the face, bokeh from postprocessing) — both toggles in the View menu, also usable for screenshots/thumbnails.
- Q70 Budgets (user, 2026-12-31): body tri budget 11500 → 12800 (3D face 1236 tris replaces 610 atlas plate; hands polish +250..400). Character total triangleBudget default 25000 → 26500 (src/parts/budget.ts, docs/TRI-BUDGET.md, worst-case test .34).
- Q67b Blush carrier (orchestrator, 2026-12-31): dedicated "blush" region meshes (2 cheek discs conformed ~0.5 mm over the skin, soft radial falloff via vertex alpha or tiny shared gradient texture, follow head_*/frame_* morphs + cheekSquint/cheekPuff), coloured from face.cheeks.color; cheeks preset "none" hides them.
