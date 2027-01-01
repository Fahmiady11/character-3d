# Handoff — paused 2027-01-01

Work was paused at the user's request. This file and the worker notes next to it
(`cb-s1.md` = body/face/hair/cap/glasses, `cb-s2.md` = clothing/shoes) describe
where everything stands, so the project can be picked up cold.

Design decisions live in `docs/SPEC.md` (Q1–Q79). Contracts for assets live in
`docs/ARCHITECTURE.md`. Task tracking lives in beads (`bd list --status=open`
from the parent repo; epic `Javascript-1za`).

## How the work was run

- One orchestrator session plus up to 2 Blender workers and 1 code-only worker
  (SPEC Q64), all started with herdr (`hc run --bg --name <n> --cwd <repo> hard-claude "<task>"`).
- Only one Blender process at a time. Each job takes the global lock first:
  `until mkdir /tmp/cb-blender.lock; do sleep 5; done; …; rmdir /tmp/cb-blender.lock`.
- Blender: `/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P <script>`.
- Node: `export PATH=$HOME/.nvm/versions/node/v22.17.1/bin:$PATH`; `npm test`, `npm run build`.
- Every body revision publishes a `bodyHash` (vertices plus all morph deltas) and a frozen
  source snapshot under `/tmp/cb-s1/rev<hash>-src/`. The snapshot is lost on reboot;
  the sources are in `tools/blender/v2/`. Covering parts must be re-exported against
  the current hash; the app ignores cover ids from parts with a stale hash.
- Review rule (Q65): 800px close-ups, plus turnarounds against `docs/reference/ref-*`,
  before anything is published.

## Published state (in `public/parts/v2`)

- **Body** rev12, `bodyHash b2b43a8b4c00`:
  - 3D face: bead eyes, brows, mouth, blush, catchlight;
  - ear remodel (Q72);
  - Male/female frames; neutral/slender/muscular/chubby/toddler body types;
  - 6 head shapes.
- **Hair** (interim, QuadriFlow topology plus `glasses_tuck`): short-textured
  (male default), short-pigtails (female default), side-part.
- **Cap, round glasses** (Q73; glasses clearance passes 12/24 cases, the rest is fixed
  in rev13 by Q76c).
- **Tops:** tee, tee-pocket (female default), sweater, hoodie (no hood).
- **Bottoms:** jeans, trousers, shorts, cargo, pleated skirt, long skirt.
- **Shoes:** sneakers.
- **App:**
  - View modes, 3-point light, PCF/DoF, IK (foot planting, drag handles, grips);
  - hair bones plus spring secondary motion;
  - quality tiers HI/STD/LITE (HI budget 120k; Q77/Q77b);
  - Rig view (skeleton, face controls, blendshape/viseme sliders);
  - 3D face path (ARKit names), frame-default hair/top, calibrated default colours.
- **Tests:** about 282 passing, build green. Timeouts happen when Blender loads the
  machine; re-run those files alone.

## In flight or private at pause time (see worker notes)

- **Clumped hair (Q79):** all 5 styles are exported privately, with STD, LITE and HI tiers
  and hair bones. Sources are in `tools/blender/v2/wip/`. They are **not published**:
  glassclear failed 0/24 because the clumped side volumes hide the glasses temple even with
  `glasses_tuck`. First fix `glasses_tuck` for clumped hair, then publish the set.
- **HI tiers** for the standard set (tee, tee-pocket, sweater, hoodie, jeans, trousers,
  sneakers) are approved but kept private until rev13.
- **Approved, waiting for the rev13 re-export:** joggers v3, sweatshorts.
- **Sandals:** the strap-layout look fix was in progress. Rain boots were next.

## Next steps, in order

1. **Body rev13 (Q78)** — this is what makes the biggest visible difference:
   - real 3D mouth with cavity, teeth and tongue;
   - Jaw, LeftEye and RightEye bones;
   - full ARKit 52 plus 15 visemes;
   - ear rigid-follow (Q76c, glassclear must pass 24/24);
   - quad-cage cleanup and body HI (budget 48k);
   - mouth asset fix.

   Start with look-dev at 800px (mouth open/closed, 6 visemes, jawOpen, eyeLook).
2. **Re-export everything once against rev13:**
   - the clumped hair set, cap and glasses (each with HI);
   - all clothing with HI, plus joggers and sweatshorts.

   Then run the strict, pairs, Q65 and turnaround checks, and browser-check the app
   (HI look, rig view with the real ARKit keys, tune the face-control ranges).
3. **Clothing backlog:**
   - remaining shoes (sandals, rain boots, running shoes, slip-ons, winter boots, and 2 more);
   - button-up collar remodel (bead .43);
   - dungarees bib plus top culling (Q75, .44);
   - hood as a variant (.45).
4. **Hair backlog:** remaining styles toward 11 (.40). Q74 twin-tails is done in the
   clumped set.
5. **Later stages:** 4 (more hats and glasses), 5 (outer, back, handheld), remove the v1
   leftovers (.25).

## Browser testing note

Before driving the app, back up `localStorage['character-builder:autosave']` and
restore it afterwards. The user's character must never be lost.
