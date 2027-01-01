import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HAIR_COLOR, FRAME_DEFAULT_HAIR, createDefaultConfig, dominantFrame, syncFrameDefaultHair,
} from './index';

describe('per-frame default hair (Q62/Q63)', () => {
  it('defaults: male -> short-textured, female -> short-pigtails, chocolate brown', () => {
    expect(createDefaultConfig().hair.preset).toBe('v2-short-textured');
    expect(createDefaultConfig('female').hair.preset).toBe('v2-short-pigtails');
    expect(createDefaultConfig('female').body.frame.preset).toBe('female');
    expect(createDefaultConfig().hair.colors).toEqual([DEFAULT_HAIR_COLOR]);
  });

  it('switching frame swaps the untouched default hair', () => {
    const c = createDefaultConfig();
    c.body.frame = { preset: 'female', weights: {} };
    expect(syncFrameDefaultHair(c, 'male')).toBe(true);
    expect(c.hair.preset).toBe(FRAME_DEFAULT_HAIR.female);
    c.body.frame = { preset: 'male', weights: {} };
    expect(syncFrameDefaultHair(c, 'female')).toBe(true);
    expect(c.hair.preset).toBe(FRAME_DEFAULT_HAIR.male);
  });

  it('never changes hair the user picked or recoloured', () => {
    const picked = createDefaultConfig();
    picked.hair.preset = 'v2-side-part';
    picked.body.frame = { preset: 'female', weights: {} };
    expect(syncFrameDefaultHair(picked, 'male')).toBe(false);
    expect(picked.hair.preset).toBe('v2-side-part');

    const recoloured = createDefaultConfig();
    recoloured.hair.colors = ['#222222'];
    recoloured.body.frame = { preset: 'female', weights: {} };
    expect(syncFrameDefaultHair(recoloured, 'male')).toBe(false);
    expect(recoloured.hair.preset).toBe(FRAME_DEFAULT_HAIR.male);
  });

  it('blended frames follow the dominant weight; no swap while it stays the same', () => {
    expect(dominantFrame({ preset: 'custom', weights: { female: 0.7 } })).toBe('female');
    expect(dominantFrame({ preset: 'custom', weights: { female: 0.3 } })).toBe('male');
    const c = createDefaultConfig();
    c.body.frame = { preset: 'custom', weights: { female: 0.3 } };
    expect(syncFrameDefaultHair(c, 'male')).toBe(false);
    expect(c.hair.preset).toBe(FRAME_DEFAULT_HAIR.male);
  });
});
