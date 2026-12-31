import { describe, expect, it } from 'vitest';
import { TRIANGLE_BUDGET } from '../parts/budget';
import '../parts';
import { getPreset, listPresets } from '../parts/registry';
import { buildCharacter, countTriangles } from '../build/buildCharacter';
import { ACCESSORY_SLOTS, MESH_SLOTS, NONE, OPTIONAL_SLOTS, PROPORTION_RANGE, migrate, type Proportions } from '.';
import { randomConfig, seededRng } from './random';
import { PRESET_CHARACTERS, getPresetCharacter, resolvePresetId, sanitizeConfig } from './presets';
import { createDefaultConfig } from './defaults';

describe('randomConfig', () => {
  it('produces valid configs that build within budget', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const c = randomConfig(seededRng(seed));
      expect(migrate(JSON.parse(JSON.stringify(c)))).toEqual(c);
      for (const k of Object.keys(PROPORTION_RANGE) as (keyof Proportions)[]) {
        expect(c.proportions[k]).toBeGreaterThanOrEqual(PROPORTION_RANGE[k].min);
        expect(c.proportions[k]).toBeLessThanOrEqual(PROPORTION_RANGE[k].max);
      }
      for (const slot of MESH_SLOTS) {
        const id = c[slot].preset;
        if (id === NONE) expect((OPTIONAL_SLOTS as readonly string[]).includes(slot)).toBe(true);
        else expect(getPreset(slot, id), `${slot}/${id}`).toBeDefined();
      }
      for (const slot of ACCESSORY_SLOTS) expect(c[slot].scale).toBe(1);
      const built = buildCharacter(c, { onMissingPreset: (s, id) => { throw new Error(`missing ${s}/${id}`); } });
      expect(countTriangles(built.root)).toBeLessThanOrEqual(TRIANGLE_BUDGET);
    }
  });

  it('is deterministic for a seed', () => {
    expect(randomConfig(seededRng(42))).toEqual(randomConfig(seededRng(42)));
  });
});

describe('preset characters', () => {
  it('has 3-4 presets that resolve to registered parts', () => {
    expect(PRESET_CHARACTERS.length).toBeGreaterThanOrEqual(3);
    expect(PRESET_CHARACTERS.length).toBeLessThanOrEqual(4);
    for (const p of PRESET_CHARACTERS) {
      const c = getPresetCharacter(p.id)!;
      expect(c.name.length).toBeGreaterThan(0);
      for (const slot of MESH_SLOTS) {
        if (c[slot].preset !== NONE) expect(getPreset(slot, c[slot].preset), `${p.id}: ${slot}/${c[slot].preset}`).toBeDefined();
      }
      const built = buildCharacter(c, { onMissingPreset: (s, id) => { throw new Error(`missing ${s}/${id}`); } });
      expect(countTriangles(built.root)).toBeLessThanOrEqual(TRIANGLE_BUDGET);
    }
  });

  it('sanitize falls back to the first available preset', () => {
    const c = createDefaultConfig();
    c.body.preset = 'does-not-exist';
    c.hat.preset = 'does-not-exist';
    const s = sanitizeConfig(c);
    expect(getPreset('body', s.body.preset)).toBeDefined();
    expect(s.hat.preset === NONE || getPreset('hat', s.hat.preset)).toBeTruthy();
    expect(c.body.preset).toBe('does-not-exist'); // input untouched
    // 'tank' is a hidden legacy top: never picked for new configs -> first visible top
    expect(resolvePresetId('top', 'nope', 'tank')).toBe(listPresets('top')[0]!.id);
    expect(listPresets('top')[0]!.id).toBe('v2-tshirt');
  });
});
