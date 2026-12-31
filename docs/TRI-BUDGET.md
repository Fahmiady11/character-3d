# Triangle budget + LOD plan (outer / back / handheld slots)

Status: plan (bead Javascript-1za.26). **Implemented** (Javascript-1za.34): §3.4 fitter + the `cb_lod` mesh
contract of §3.2 on the builder side, and the true worst-case test of §3.5. Not yet: LOD1 export in Blender,
`variants.outer`, budget table changes.
Target: **26.5k triangles per character** (`TRIANGLE_BUDGET`, SPEC Q70, user 2026-12-31; was ~25k in Q23),
whatever slots are filled. Body contract budget raised to **12 800** (Q70: rev10 3D face + hands fix,
est. 12 350–12 500). The numbers below were measured against the old 25k / 11 500 limits.

## 1. Where we are (measured 2026-12-31, `public/parts/v2`, built with `buildCharacter`)

| slot | contract budget (`contract.py BUDGET`) | heaviest shipped part | built tris |
|---|---:|---|---:|
| body (+ face plate) | 11 500 | v2-chibi 11 366 | 10 659 under clothes (cover-culled), 11 366 bare |
| hair | 5 000 | v2-side-part 4 800 / 4 000 under-hat variant | 4 800 / 4 000 |
| top | 3 000 | v2-tshirt-pocket 2 960 | 2 960 |
| bottom | 3 000 | v2-jeans 2 998 | 2 998 |
| shoes | 2 400 | v2-sneakers 1 690 | 1 690 |
| hat | 2 200 | v2-cap 2 048 | 2 048 |
| glasses | 1 500 | v2-round 1 372 | 1 372 |
| outer | 2 500 | — (none yet) | — |
| back | 2 000 | — (none yet) | — |
| handheld | 1 000 | — (none yet) | — |
| **sum of budgets** | **34 100** | | |

Built totals today:

- default character (tee, trousers, sneakers, side-part): **22 211**
- heaviest current combination (pocket tee + jeans + sneakers + cap + glasses + under-hat hair): **25 727**,
  above the old 25k, within 26.5k (Q70). `glb.test.ts` "worst case" (bead .34) now enumerates it and passes at 26.5k; it formerly missed it because it only maximises
  hat/glasses/outer/back/handheld and keeps the default top/bottom. Tracked as a follow-up bead.
- bare body + hair: 16 166

With the three empty slots filled to their budgets (outer 2 500, back 2 000, handheld 1 000), the worst case
becomes about **31.2k**, which is 25 % over. Cover-culling of the body under clothes saves only ~700 tris
(most of the body budget is head, hands and face, which are never covered).

## 2. Constraints that shape the plan

- **Parts carry morph targets** (body types, head shapes, the female frame) and smooth skin weights.
  Blender's Decimate modifier cannot be applied to a mesh with shape keys, and three's `SimplifyModifier`
  drops skinning, morphs and UV seams. So a reduced mesh has to be made **before** the shape-key or
  weight transfer in the existing pipeline, not afterwards.
- glTF core has no LOD. `MSFT_lod` is not read by three's `GLTFLoader`, so an export can only carry
  **one** level per part. The chosen level must be decided at build time (and be identical in the
  preview, the thumbnails and the export).
- `buildCharacter` is synchronous and deterministic. Any budget logic must use static data (manifest
  triangle counts), not timing or GPU queries.
- The detail that matters at thumbnail or game size is carried by baked normal maps (Q53b). Geometric
  micro-detail (rivets, seam ridges, cuff ribs) is the first thing that can go.

## 3. Plan

### 3.1 Per-slot budget revision (contract.py `BUDGET`)

| slot | now | proposed full | proposed LOD1 (~60 %) | note |
|---|---:|---:|---:|---|
| body | 12 800 (Q70; was 11 500) | 12 800 | — | never reduced (face, hands, gestures) |
| hair | 5 000 | 5 000 (4 000 under hat) | 3 000 / 2 600 | |
| top | 3 000 | 3 000 | 1 800 | + under-outer variant ≤ 1 400 (3.3) |
| bottom | 3 000 | 3 000 | 2 000 | jeans detail to normal map first |
| shoes | 2 400 | 2 000 | 1 300 | current sneakers 1 690 |
| outer | 2 500 | 2 500 | 1 600 | |
| hat | 2 200 | 2 000 | 1 300 | |
| glasses | 1 500 | 1 200 | 700 | thin frames: subdiv level 1 + normals |
| back | 2 000 | 1 600 | 1 000 | |
| handheld | 1 000 | 900 | 500 | |

### 3.2 LOD1 variants in the Blender pipeline

For every non-body part, `run_all.py` exports a second mesh set as the GLB variant `lod1`, reusing the
existing `variants` mechanism (`hair` already ships `variants.hat`):

1. Build the part's **basis** mesh as today (cage, then Catmull-Clark).
2. Make the LOD1 basis in one of two ways:
   - **subdivision level − 1** on the same cage, for cage-modelled parts. This is cheapest, keeps the
     silhouette, and gives about 25–50 % of the tris depending on how much of the part is cage versus
     detail geometry.
   - **Decimate (Collapse, ratio ≈ 0.6, symmetry X, triangulate)** on the basis, for sculpted parts
     (hair locks). Seams: mark UV seams sharp before decimating so UV islands survive.
3. Run the **unchanged** downstream steps on that basis: weight transfer from the body, shape-key
   transfer (body types / head shapes / female frame), `coverBody` ids, colour-region material names and
   normal-map bake. The bake from the full-res part onto LOD1 is a bonus: the lost geometry comes back as
   normal detail.
4. `check_category.py` / `check_penetration.py` run on LOD1 too (same contracts: hair envelope, Q60 ear
   clearance, Q61 hem over shoe collar).
5. The manifest entry gains `variants: { lod1: <tris> }`. `glb.test.ts` checks `lod1 ≤ 0.65 × full` and
   the LOD1 budget column.

### 3.3 Outer layer: cull the top under it

`outer` is layered over `top` (Q48), so most of the tee's torso shell is invisible under a vest, jacket or
apron. Mirror the hair-under-hat pattern:

- Contract zone `OUTER_CORE` in `contract.py`: the torso band between the collar line and the hem line,
  front and back, excluding the sleeves. Every outer part must cover it fully. This is checked by
  `check_penetration.py` (top ⊂ outer inside the zone, all clips, both frames).
- Each top ships `variants.outer`: the top with the shell faces inside `OUTER_CORE` removed (collar, sleeves
  and hem band kept), at ≤ 1 400 tris.
- Overall straps cover far less than a jacket. They declare `coversTop: false` in their manifest entry
  and keep the full top.
- Builder: `buildFromTemplate` picks `variants.outer` when `config.outer` is a covering outer, exactly as
  hair picks `variants.hat` today.

This saves 1.5–1.6k in every outfit with a jacket or vest, without any visual cost.

### 3.4 Runtime budget fitter (builder, deterministic) — implemented

As built: `src/parts/budget.ts` (`fitTriangleBudget`, `DOWNGRADE_ORDER`, `budgetMessage`). `buildCharacter`
measures the full build per slot; only when over `triangleBudget` (default 26.5k, `null` = ignore) it asks each
preset's `lighterTriangles()` and rebuilds the downgraded slots with `ctx.detail = 'lod1'`, so the counts are
exact (incl. body culling). `BuiltCharacter.budget` reports total / `lod1` slots / `over` / `missingLod`;
the toolbar shows a chip and the export dialog a note plus an "ignore budget" checkbox. A GLB part opts in by
shipping meshes with custom property `cb_lod = 1` (combinable with `cb_variant`); without them it simply
stays full detail and is listed in `missingLod`. Original design notes:

A new `src/parts/budget.ts`:

```ts
fitTriangleBudget(selection: Record<MeshSlotId, PartRef>, manifest, budget = 26_500): Record<MeshSlotId, 'full' | 'lod1'>
```

- Input: the selected part ids with the manifest triangle counts after the variant picks (hat → hair
  `hat` variant, covering outer → top `outer` variant). The body's cover-culled count is taken from the
  manifest too: add `culledTriangles` per covering part, computed once at export.
- While the total is over budget, downgrade parts to `lod1` in a fixed order: least visible first, then
  largest saving. Order: back → handheld → glasses → hat → hair → bottom → outer → shoes → top. The body
  is never downgraded.
- The result is part of the build input. `buildCharacter` stays synchronous. Thumbnail cache keys include
  the chosen levels (via `glbPartsVersion` plus the selection, both already in the keys).
- The export dialog shows "LOD1 used for: back, glasses" when the fitter kicked in, plus an
  **"Ignore budget (full detail)"** checkbox for users who want maximum detail.

Worst case with every slot at the proposed budgets and the fitter applied:
body 10 700 + hair 2 600 (LOD1, under hat) + hat 1 300 + glasses 700 + top-under-outer 1 400 + outer 2 500
+ bottom 2 000 + shoes 2 000 + back 1 000 + handheld 500 = **24 700 ≤ 25k**. That's with outer and shoes at
full detail, and no slot left empty.

### 3.5 Tests to add

- `glb.test.ts`: the worst case maximises **every** optional slot, top and bottom included. It fails
  today (25.7k), so this lands together with the budget fitter or the jeans/pocket-tee slimming.
- A static manifest test: for every combination class (with/without hat, with covering outer), the sum of
  the heaviest parts after `fitTriangleBudget` stays ≤ 26.5k (Q70). Pure arithmetic on manifest numbers, so it runs
  fast.
- `fitTriangleBudget` unit tests: order, determinism, the body is never downgraded, and the "ignore budget"
  option.
- LOD1 parts: same binding, colour-region, morph-name and penetration tests as full parts (the existing
  per-part loops pick up `variants.lod1` automatically if they iterate variants).

## 4. Rejected options

- **three `SimplifyModifier` at runtime**: loses skin weights, morph targets and UV seams, and is slow on
  12k-tri meshes in the editor loop.
- **meshoptimizer `simplify` in the browser**: keeps attributes but not the morph deltas consistently.
  It would also make `buildCharacter` async or need a worker, and results would depend on the wasm build.
  Kept as a possible later fallback for user-imported GLB parts (phase 2), not for the catalog.
- **`MSFT_lod` export**: not read by three's `GLTFLoader`, so the target projects would not benefit.
- **Raising the budget to ~31k**: Q23 sets ~25k. The fitter plus variants reach it without visible loss,
  and an "ignore budget" switch covers users who prefer detail.

## 5. Order of work (owners: Blender workers unless noted)

1. Slim `v2-jeans` / `v2-tshirt-pocket` (move rivet and pocket ridges to the normal map) so today's
   worst case is back under 25k. Then extend the worst-case test (code worker).
2. `variants.outer` contract (`OUTER_CORE`) and the builder pick (code worker), ready before the first
   outer part.
3. LOD1 export step in `run_all.py` for new categories (outer, back, handheld) first, then back-fill the
   existing parts.
4. `fitTriangleBudget` and the export-dialog note (code worker) once at least one slot ships `lod1`.
