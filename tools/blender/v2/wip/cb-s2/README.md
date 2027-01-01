# cb-s2 WIP snapshot (paused 2027-01-01)

Everything here was private to cb-s2's frozen dev tree `/tmp/cb-s2/rev12` (body rev12, bodyHash `b2b43a8b4c00`).
All **source** changes are already in the repo (`tools/blender/v2/*.py` were symlinked into the frozen tree);
this folder only holds build outputs, helper scripts and review sheets. Nothing here is served by the app or read
by tests. See `docs/handoff/cb-s2.md` for state and next steps.

## parts-rev12/ (GLB + manifest, rev12 body: STALE after rev13, rebuild from source)
- `top/` tshirt, tshirt-pocket, sweater, hoodie: built with `CB_HI=1` (STD + LITE + HI tiers). HI v4 approved.
- `bottom/` jeans, trousers (HI, approved); joggers v3 + sweatshorts (approved to publish with rev13);
  dungarees (OLD test build, not approved: bib redo per SPEC Q75).
- `shoes/` sneakers (HI 8610/9000 approved), sandals (v7 = BROKEN strap layout, see review/), rain-boots (v1 WIP).
- The manifests are the frozen tree's category manifests (they also list the published items).

## scripts/ (ran from /tmp/cb-s2; paths inside point there, adjust before reuse)
- `b10.sh "cat:id[,id]"`: private build into the frozen tree (honours the Blender lock; `CB_HI=1` for HI tiers).
- `shoe.sh <id> <tag> [nobuild]`: HI build + 800px review sheet (rows STD bare leg / with trousers / HI;
  cols 3q, side, back, front).
- `shoechk.sh <id>`: strict full-outfit check + Q61 pairs with jeans, trousers, cargo, long-skirt, joggers.
- `chk1.sh`: strict check of one category/id (`CB_DUMP=1` prints poke positions).
- `hi5.sh`: sneaker HI-vs-STD sheet; `turn12.sh` / `turnc.sh`: m/f turnaround (`turnc` uses `CB_TINT`/`CB_SKIN`).
- `final12.sh`, `q65r12.sh`, `lod12.sh`, `export12.sh`: the rev12 public export + check + sheet pass (template for rev13).
- `pv.sh`, `pvn.sh`: generic closeup renders.
- `samp.py`: average colour of image patches (no PIL; uses sips). `probe_foot.py`, `probe2.py`: foot SDF profile.
  `trad.py`: trouser-leg inner radius by height. `meas.py`: exported mesh extents.

## review/
HI v4 sheets (approved), sneaker HI-vs-STD, colour-pass turnaround (approved), sandals v6 (clean, checks 0) and
v7 (broken), rain boots v1.
