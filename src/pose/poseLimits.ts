/**
 * Clearance limits for the pose presets (metres; depth > 0 = inside), measured against the CLOTHED shell
 * (body + tee + trousers) by src/test/skinProbe.ts. Shared by poseMesh.test.ts and the re-fit tool (fit.test.ts).
 * Q70-era re-fit (rev10): limbs rest ON clothes, never in them (the tee/trousers add ≥ 3 mm over the skin);
 * bare skin (head) keeps ≥ 3 mm; free-hanging arms keep ≥ 3 mm.
 */
export const LIMITS = {
  /** hands / forearms vs trunk (clothed): touching allowed, no penetration */
  trunk: 0,
  /**
   * sit: forearm vs trunk. The torso is ≥ 15 mm clear; the remaining contact is the PELVIS profile, which is rigid to
   * the Hips bone while the hip/seat shell it was built from swings forward with the thighs — near the hip joint the
   * forearm resting on the thigh reads up to ~4 mm "inside" a shell that is not really there. Was 18 mm (rev9).
   * rev11 (tee +8 mm longer, new trousers, stronger muscular morph, palms-down sit hands): the same artefact now
   * shows at the WAIST SIDES / lap (Hips-local y ≈ 0.13–0.17 m, where the elbow and forearm pass): the rest-pose
   * pelvis/torso profiles read the forearm up to ~22 mm "inside" (muscular/custom blend), but ray casts against the
   * actual posed shell show those points OUTSIDE it (13–60 mm clear at the waist side; the hem/waist side deforms
   * away when the thighs swing up). cb-pose ray check of the fitted sit (all 8 test bodies): no hand vertex inside
   * the real shell; the only real forearm contact is 2 vertices ≤ 3.7 mm (chubby, right forearm on the belly).
   */
  sitForearmTrunk: 0.025,
  /** hands / forearms vs head (bare skin): ≥ 3 mm gap */
  head: -0.003,
  /** hands / forearms vs thighs (trousers) */
  thigh: 0,
  /** sit: hands rest on the thighs: between 8 mm hover and touching */
  sitHandMin: -0.008,
  sitHandMax: 0,
  /**
   * sit: the hand LIES on the thigh (rev11 review: hands floated 3–5 cm above the thighs with vertical palms while
   * a fingertip satisfied sitHandMin/Max). Palm down: the hand bone's +Y (back of the hand; the T-pose hand is flat,
   * palm down) has world-up component ≥ sitPalmUp (the old pose: 0.35–0.62). Guard against a hand on its edge / off
   * the thigh: its centroid is at most (rest centroid height above its lowest vertex + sitHandLift) over the thigh;
   * the slack covers the flat hand draping over the round thigh and the hanging thumb (fitted: rest height + 8..24 mm).
   */
  sitPalmUp: 0.8,
  sitHandLift: 0.025,
  /** arms_crossed: forearm vs the other forearm */
  foreFore: 0.003,
  /** stand: arms hang close (within 25 mm) but clear (≥ 3 mm) */
  standFar: -0.025,
  clear: -0.003,
  /** hands_on_hips: hand rests on the waist (within 8 mm) */
  restMin: -0.008,
  /** wave: raised hand ≥ 10 mm from the head */
  waveHead: -0.01,
} as const;
