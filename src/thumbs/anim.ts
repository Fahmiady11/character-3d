/** Characteristic snapshot time for each animation card, as a fraction of the clip duration. */
export const ANIM_SNAPSHOT_FRACTION: Record<string, number> = {
  idle: 0.25,
  walk: 0.25, // stride contact
  run: 0.2,
  jump: 0.54, // apex (0.65 s of 1.2 s)
  wave: 0.3, // hand up
  sit: 0.5,
  dance: 0.3,
};

export function snapshotFraction(clip: string): number {
  return ANIM_SNAPSHOT_FRACTION[clip] ?? 0.25;
}
