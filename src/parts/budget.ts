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

export type DetailLevel = 'full' | 'lod1';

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
  if (r.over) {
    const lod = r.lod1.length ? ` after lighter ${r.lod1.join(', ')}` : '';
    const next = r.missingLod.length ? ` No lighter variant yet for: ${r.missingLod.join(', ')}.` : '';
    return `Over the triangle budget: ${k(r.total)} / ${k(r.limit)}${lod}.${next}`;
  }
  if (r.lod1.length) return `Lighter detail used for ${r.lod1.join(', ')} to stay within ${k(r.limit)} triangles.`;
  return null;
}
