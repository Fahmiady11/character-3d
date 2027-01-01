import type { MeshSlotId } from '../config/schema';

/**
 * Triangle budget fitter (docs/TRI-BUDGET.md §3.4, SPEC Q70: 26.5k per character, was Q23 ~25k). Pure and deterministic:
 * the same selection always yields the same detail levels, so preview, thumbnails and export match.
 *
 * Graceful by contract: a part is NEVER dropped. Over budget, parts switch to their lighter `lod1` variant
 * (least visible first); when that is not enough (or no lighter variant exists yet) the report says so and
 * the UI warns, but the character stays complete.
 */

export const TRIANGLE_BUDGET = 26_500; // SPEC Q70 (was 25k, Q23)

/**
 * Build detail of one part: `full` = STD (today's LOD0), `lod1` = LITE (`cb_lod = 1`), `hi` = HI (`cb_lod = 'hi'`,
 * SPEC Q77). A part lacking the requested copy builds STD.
 */
export type DetailLevel = 'full' | 'lod1' | 'hi';

/** Character quality tier (SPEC Q77): HI = viewport default + render export, STD = game default, LITE = lightest. */
export type QualityTier = 'hi' | 'std' | 'lite';
export const QUALITY_TIERS: readonly QualityTier[] = ['hi', 'std', 'lite'];
export const QUALITY_LABEL: Record<QualityTier, string> = { hi: 'High', std: 'Standard', lite: 'Lite' };
/** Part detail level a tier asks for. */
export const TIER_DETAIL: Record<QualityTier, DetailLevel> = { hi: 'hi', std: 'full', lite: 'lod1' };

/**
 * HI character budget (SPEC Q77b: 120k). Over it, the viewport drops parts from HI to STD in DOWNGRADE_ORDER (body
 * never). Export at HI ignores it (renders want everything HI).
 */
export const HI_BUDGET = 120_000;

/** Downgrade order: least visible first. The body (face, hands, gestures) is never downgraded. */
export const DOWNGRADE_ORDER: readonly MeshSlotId[] = [
  'back', 'handheld', 'glasses', 'hat', 'hair', 'bottom', 'outer', 'shoes', 'top',
];

export interface SlotCost {
  /** Triangles of the part as built at full detail. */
  full: number;
  /** Triangles of its lighter variant; null/undefined = none shipped yet. */
  lod1?: number | null;
}

export interface BudgetReport {
  limit: number;
  /** Total triangles after the fit. */
  total: number;
  /** Slots switched to their lighter variant. */
  lod1: MeshSlotId[];
  /** Still over the limit after every available downgrade. */
  over: boolean;
  /** When over: equipped downgradable slots that have no lighter variant yet (what to slim next). */
  missingLod: MeshSlotId[];
  /**
   * Set by buildCharacter (SPEC Q77): the requested tier, and the tier each equipped slot was actually built at
   * (fallback to STD when a part lacks the HI / LITE copy; HI parts dropped to STD by the HI budget are in `lod1`).
   */
  tier?: QualityTier;
  slotTier?: Partial<Record<MeshSlotId, QualityTier>>;
}

/** Choose detail levels for `costs` so the total fits `limit` (null = no limit: everything full). */
export function fitTriangleBudget(costs: Partial<Record<MeshSlotId, SlotCost>>, limit: number | null = TRIANGLE_BUDGET): BudgetReport {
  const entries = Object.entries(costs) as [MeshSlotId, SlotCost][];
  let total = entries.reduce((n, [, c]) => n + c.full, 0);
  const lod1: MeshSlotId[] = [];
  if (limit !== null) {
    for (const slot of DOWNGRADE_ORDER) {
      if (total <= limit) break;
      const c = costs[slot];
      if (!c || c.lod1 == null || c.lod1 >= c.full) continue;
      total -= c.full - c.lod1;
      lod1.push(slot);
    }
  }
  const over = limit !== null && total > limit;
  const missingLod = over
    ? DOWNGRADE_ORDER.filter((s) => costs[s] && costs[s]!.full > 0 && (costs[s]!.lod1 == null || costs[s]!.lod1! >= costs[s]!.full))
    : [];
  return { limit: limit ?? Infinity, total, lod1, over, missingLod };
}

/** Short UI note for a report: null when within budget at full detail. */
export function budgetMessage(r: BudgetReport): string | null {
  const k = (n: number) => `${(n / 1000).toFixed(1)}k`;
  const hi = r.tier === 'hi';
  const lighter = hi ? 'Standard' : 'lighter';
  if (r.over) {
    const lod = r.lod1.length ? ` after ${lighter} ${r.lod1.join(', ')}` : '';
    const next = r.missingLod.length ? ` No ${hi ? 'Standard fallback' : 'lighter variant'} yet for: ${r.missingLod.join(', ')}.` : '';
    return `Over the ${hi ? 'High-quality' : 'triangle'} budget: ${k(r.total)} / ${k(r.limit)}${lod}.${next}`;
  }
  if (r.lod1.length) return `${hi ? 'Standard' : 'Lighter'} detail used for ${r.lod1.join(', ')} to stay within ${k(r.limit)} triangles.`;
  return null;
}

/**
 * Tier actually on screen for a report: the requested tier when every slot got it, else e.g. 'High (mixed)'.
 * Slots that have no copy of the requested tier at all (e.g. no HI shipped yet) count as mixed too.
 */
export function tierLabel(r: BudgetReport): string {
  const t = r.tier ?? 'std';
  const mixed = Object.values(r.slotTier ?? {}).some((s) => s !== t);
  return `${QUALITY_LABEL[t]}${mixed ? ' (mixed)' : ''}`;
}
