import { describe, expect, it } from 'vitest';
import '../parts';
import {
  BODY_TYPES, CONFIG_VERSION, ConfigVersionError, MESH_SLOTS, NONE, PROPORTION_RANGE, SLOT_IDS, createDefaultConfig,
  effectiveMorphWeights, migrate, regionRoughness,
} from '.';
import { getPresetCharacter, sanitizeConfig } from './presets';
import { getPreset, isPresetHidden } from '../parts/registry';

describe('config', () => {
  it('defaults are versioned and cover every slot', () => {
    const c = createDefaultConfig();
    expect(c.version).toBe(CONFIG_VERSION);
    expect(CONFIG_VERSION).toBe(6);
    for (const s of SLOT_IDS) expect(c[s]).toBeDefined();
    for (const s of MESH_SLOTS) expect(typeof c[s].preset).toBe('string');
  });

  it('createDefaultConfig returns independent objects', () => {
    const a = createDefaultConfig();
    a.proportions.height = 2;
    expect(createDefaultConfig().proportions.height).toBe(1);
  });

  it('migrate round-trips a default config', () => {
    const c = createDefaultConfig();
    expect(migrate(JSON.parse(JSON.stringify(c)))).toEqual(c);
  });

  it('migrate fills missing fields and drops garbage', () => {
    const m = migrate({ name: 'Bob', proportions: { height: 1.1, headSize: 'x' }, hat: { preset: 'cap', scale: -1 } });
    const d = createDefaultConfig();
    expect(m.name).toBe('Bob');
    expect(m.proportions.height).toBe(1.1);
    expect(m.proportions.headSize).toBe(1);
    expect(m.hat.preset).toBe('v2-cap'); // unversioned = legacy: cap -> v2 cap
    expect(m.hat.scale).toBe(1);
    expect(m.hat.socket).toBe('head-top');
    expect(m.top.preset).toBe(createDefaultConfig().top.preset);
    expect(m.face).toEqual(d.face);
  });

  it('migrate handles non-objects and rejects future versions', () => {
    expect(migrate(null)).toEqual(createDefaultConfig());
    expect(() => migrate({ version: 99 })).toThrow();
  });

  it('migrate clamps proportions to PROPORTION_RANGE', () => {
    const m = migrate({ proportions: { height: 99, bodyWidth: -5, armLength: 1.1, legLength: 0, headSize: 2 } });
    expect(m.proportions.height).toBe(PROPORTION_RANGE.height.max);
    expect(m.proportions.bodyWidth).toBe(PROPORTION_RANGE.bodyWidth.min);
    expect(m.proportions.armLength).toBe(1.1);
    expect(m.proportions.legLength).toBe(PROPORTION_RANGE.legLength.min);
    expect(m.proportions.headSize).toBe(PROPORTION_RANGE.headSize.max);
  });

  it('migrate throws a typed error for newer versions', () => {
    try {
      migrate({ version: CONFIG_VERSION + 1 });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigVersionError);
      expect((e as ConfigVersionError).version).toBe(CONFIG_VERSION + 1);
    }
  });

  it('migrates a v1 save with legacy procedural ids to v2 ids', () => {
    const m = migrate({
      version: 1, head: { preset: 'bean', colors: [] }, hair: { preset: 'bob', colors: ['#111111'] },
      top: { preset: 'hoodie', colors: ['#222222'] }, bottom: { preset: 'skirt', colors: [] },
      shoes: { preset: 'boots', colors: [] }, torso: { preset: 'basic', colors: [] },
      hat: { preset: 'straw', colors: [] }, glasses: { preset: 'round', colors: [] },
      hands: { preset: 'mitten', colors: [] },
    });
    expect(m.version).toBe(CONFIG_VERSION);
    expect([m.body.preset, m.hair.preset, m.top.preset, m.bottom.preset, m.shoes.preset, m.hat.preset, m.glasses.preset])
      .toEqual(['v2-chibi', 'v2-side-part', 'v2-tshirt', 'v2-jeans', 'v2-sneakers', 'v2-cap', 'v2-round']);
    expect(m.head.shape.preset).toBe('chubby'); // bean -> chubby head shape
    expect(m.top.colors).toEqual(['#222222']);
    expect(m.hands).toEqual(createDefaultConfig().hands); // v1 mitten selection is not a gesture
    expect('torso' in m).toBe(false);
  });
  it('migrates a v2 (clay) save to v3', () => {
    const m = migrate({
      version: 2, head: { preset: 'clay-egg', colors: [] }, hair: { preset: 'clay-short', colors: ['#123456'] },
      top: { preset: 'clay-tshirt', colors: [] }, bottom: { preset: 'clay-pants', colors: [] },
      shoes: { preset: 'clay-sneakers', colors: [] }, hat: { preset: 'none', colors: [] },
      skin: { color: '#abcdef' },
    });
    expect([m.head.shape.preset, m.hair.preset, m.top.preset, m.bottom.preset, m.shoes.preset, m.hat.preset])
      .toEqual(['oval', 'v2-side-part', 'v2-tshirt', 'v2-jeans', 'v2-sneakers', 'none']);
    expect(m.hair.colors).toEqual(['#123456']);
    expect(m.skin).toEqual({ color: '#abcdef' });
  });
  it('v3 fields round-trip and are sanitized', () => {
    const c = createDefaultConfig();
    c.body.type = { preset: 'custom', weights: { chubby: 0.4, toddler: 0.7 } };
    c.head.shape = { preset: 'heart', weights: {} };
    c.hands = { L: { gesture: 'peace' }, R: { gesture: 'fist' } };
    c.pose = { preset: 'wave' };
    c.outer = { preset: 'none', colors: ['#111111'] };
    expect(migrate(JSON.parse(JSON.stringify(c)))).toEqual(c);
    const bad = migrate({
      ...JSON.parse(JSON.stringify(c)),
      body: { preset: 'v2-chibi', colors: [], type: { preset: 'giant', weights: { chubby: 7, nope: 1 } } },
      hands: { L: { gesture: 'jazz' }, R: {} }, pose: { preset: 'moonwalk' }, skin: { color: '#fff', swatch: 'x' },
    });
    expect(bad.body.type).toEqual({ preset: 'neutral', weights: { chubby: 1 } });
    expect(bad.hands).toEqual({ L: { gesture: 'relaxed' }, R: { gesture: 'relaxed' } });
    expect(bad.pose.preset).toBe('stand');
    expect(bad.skin).toEqual({ color: '#fff' });
  });
  it('effectiveMorphWeights: chip = one-hot (basis = none), custom = clamped sliders', () => {
    expect(effectiveMorphWeights({ preset: 'chubby', weights: { slender: 1 } }, BODY_TYPES)).toEqual({ chubby: 1 });
    expect(effectiveMorphWeights({ preset: 'neutral', weights: {} }, BODY_TYPES)).toEqual({});
    expect(effectiveMorphWeights({ preset: 'custom', weights: { slender: 0.3, muscular: 2, neutral: 1 } }, BODY_TYPES))
      .toEqual({ slender: 0.3, muscular: 1 });
  });
  it('sanitizeConfig never keeps hidden presets selected', () => {
    const c = createDefaultConfig();
    c.top.preset = 'tank';
    c.hair.preset = 'ponytail';
    const s = sanitizeConfig(c);
    expect([s.top.preset, s.hair.preset]).toEqual(['v2-tshirt', 'v2-side-part']);
  });
  it('sanitizeConfig replaces unknown preset ids', () => {
    const c = createDefaultConfig();
    c.body.preset = 'does-not-exist';
    c.hat.preset = 'nope';
    const s = sanitizeConfig(c);
    expect(s.body.preset).toBe('v2-chibi');
    expect(s.hat.preset === NONE || !!getPreset('hat', s.hat.preset)).toBe(true);
  });
});

describe('surface settings (v5, Q66)', () => {
  it('v4 configs migrate to preset-default roughness / normal strength', () => {
    const v4 = { ...createDefaultConfig(), version: 4 } as Record<string, unknown>;
    const m = migrate(JSON.parse(JSON.stringify(v4)));
    expect(m.version).toBe(6);
    expect(m.top.roughness).toBeUndefined();
    expect(m.top.normalStrength).toBeUndefined();
    expect(m.skin.roughness).toBeUndefined();
    expect(regionRoughness('top', m.top, 0)).toBe(0.8);
    expect(regionRoughness('hair', m.hair, 0)).toBe(0.7);
    expect(regionRoughness('top', m.top, 1, [0.5, 0.4])).toBe(0.4);
  });

  it('keeps and clamps roughness / normal strength overrides', () => {
    const c = createDefaultConfig() as unknown as Record<string, Record<string, unknown>>;
    c.top!.roughness = [0.3, 'x', 5];
    c.top!.normalStrength = 9;
    c.hair!.roughness = [-1];
    c.skin!.roughness = 0.42;
    const m = migrate(JSON.parse(JSON.stringify(c)));
    expect(m.top.roughness![0]).toBe(0.3);
    expect(m.top.roughness![1]).toBeUndefined();
    expect(m.top.roughness![2]).toBe(1);
    expect(regionRoughness('top', m.top, 1)).toBe(0.8);
    expect(m.top.normalStrength).toBe(2);
    expect(m.hair.roughness).toEqual([0.05]);
    expect(m.skin.roughness).toBe(0.42);
  });
});

describe('custom pose (v6, Q68b)', () => {
  it('keeps valid effector offsets, drops bad / huge ones; v5 configs have none', () => {
    const c = createDefaultConfig() as unknown as Record<string, Record<string, unknown>>;
    c.pose!.ik = { hand_L: [0.1, 0.05, 0], hand_R: [1, 1, 1], foot_L: ['x', 0, 0], tail: [0, 0, 0] };
    const m = migrate(JSON.parse(JSON.stringify(c)));
    expect(m.pose.ik).toEqual({ hand_L: [0.1, 0.05, 0] });
    expect(migrate({ ...createDefaultConfig(), version: 5 }).pose.ik).toBeUndefined();
  });
});

describe('preset characters', () => {
  const expected: Record<string, Partial<Record<(typeof MESH_SLOTS)[number], string>>> = {
    explorer: { top: 'v2-tshirt', bottom: 'v2-jeans', shoes: 'v2-sneakers', hair: 'v2-side-part', hat: 'v2-cap', back: 'backpack' },
    scholar: { top: 'v2-tshirt', bottom: 'v2-jeans', shoes: 'v2-sneakers', hair: 'v2-side-part', glasses: 'v2-round', handheld: 'wand' },
    knight: { top: 'v2-tshirt', bottom: 'v2-jeans', shoes: 'v2-sneakers', hair: 'v2-side-part', back: 'cape', handheld: 'sword' },
    gardener: { top: 'v2-tshirt', bottom: 'v2-jeans', shoes: 'v2-sneakers', hair: 'v2-side-part', hat: 'v2-cap', handheld: 'flower' },
  };
  for (const [id, slots] of Object.entries(expected)) {
    it(`${id} uses its intended (registered) presets`, () => {
      const c = getPresetCharacter(id)!;
      expect(c).toBeTruthy();
      for (const [slot, preset] of Object.entries(slots)) {
        expect(getPreset(slot as (typeof MESH_SLOTS)[number], preset), `${slot}:${preset} registered`).toBeTruthy();
        const reg = getPreset(slot as (typeof MESH_SLOTS)[number], preset)!;
        // Q44: low-poly accessories are hidden until clay versions exist -> slot stays empty.
        expect(c[slot as (typeof MESH_SLOTS)[number]].preset, slot).toBe(isPresetHidden(reg) ? 'none' : preset);
      }
    });
  }
});
