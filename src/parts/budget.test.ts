import { describe, expect, it } from 'vitest';
import { DOWNGRADE_ORDER, TRIANGLE_BUDGET, budgetMessage, fitTriangleBudget, type SlotCost } from './budget';
import type { MeshSlotId } from '../config/schema';

const costs = (): Partial<Record<MeshSlotId, SlotCost>> => ({
  body: { full: 11_000, lod1: 5_000 }, // body never downgrades even if it had a lighter mesh
  hair: { full: 4_800, lod1: 2_900 },
  top: { full: 3_000, lod1: 1_800 },
  bottom: { full: 3_000 },
  glasses: { full: 1_400, lod1: 700 },
  back: { full: 2_000, lod1: 1_100 },
  hat: { full: 2_000, lod1: 1_200 },
});

describe('fitTriangleBudget', () => {
  it('default limit is the Q70 budget (26.5k)', () => {
    expect(TRIANGLE_BUDGET).toBe(26_500);
  });

  it('within budget: everything full, nothing reported', () => {
    const r = fitTriangleBudget({ body: { full: 11_000 }, hair: { full: 4_800, lod1: 3_000 } });
    expect(r).toEqual({ limit: TRIANGLE_BUDGET, total: 15_800, lod1: [], over: false, missingLod: [] });
    expect(budgetMessage(r)).toBeNull();
  });

  it('downgrades least-visible first, only as far as needed, never the body', () => {
    const r = fitTriangleBudget(costs(), 25_000); // 27 200 full
    expect(r.lod1).toEqual(['back', 'glasses', 'hat']); // 900 + 700 + 800 = 2 400 -> 24 800
    expect(r.total).toBe(24_800);
    expect(r.over).toBe(false);
    expect(r.lod1).not.toContain('body');
    expect(budgetMessage(r)).toMatch(/Lighter detail used for back, glasses, hat/);
    // order follows DOWNGRADE_ORDER
    const idx = r.lod1.map((s) => DOWNGRADE_ORDER.indexOf(s));
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  });

  it('is deterministic and never drops a part (total = sum of chosen levels)', () => {
    const a = fitTriangleBudget(costs(), 20_000);
    expect(fitTriangleBudget(costs(), 20_000)).toEqual(a);
    const c = costs();
    const sum = (Object.keys(c) as MeshSlotId[]).reduce((n, s) => n + (a.lod1.includes(s) ? c[s]!.lod1! : c[s]!.full), 0);
    expect(a.total).toBe(sum);
  });

  it('still over: reports the slots without a lighter variant; null limit = full detail', () => {
    const r = fitTriangleBudget(costs(), 15_000);
    expect(r.over).toBe(true);
    expect(r.missingLod).toEqual(['bottom']);
    expect(budgetMessage(r)).toMatch(/Over the triangle budget.*No lighter variant yet for: bottom/);
    const free = fitTriangleBudget(costs(), null);
    expect(free.lod1).toEqual([]);
    expect(free.over).toBe(false);
    expect(free.total).toBe(27_200);
  });

  it('ignores a "lighter" variant that is not lighter', () => {
    const r = fitTriangleBudget({ body: { full: 20_000 }, back: { full: 6_000, lod1: 6_000 } }, 25_000);
    expect(r.lod1).toEqual([]);
    expect(r.missingLod).toEqual(['back']);
  });
});
