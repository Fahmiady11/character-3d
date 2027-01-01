import { describe, expect, it } from 'vitest';
import { DEFAULT_TOP_COLOR, FRAME_DEFAULT_TOP, createDefaultConfig, syncFrameDefaultTop } from './defaults';

describe('frame default top (Q63: girl wears the pocket tee)', () => {
  it('fresh configs use the frame default tee in the default colour', () => {
    expect(createDefaultConfig().top).toMatchObject({ preset: 'v2-tshirt', colors: [DEFAULT_TOP_COLOR] });
    expect(createDefaultConfig('female').top.preset).toBe('v2-tshirt-pocket');
  });

  it('untouched default tee follows the frame both ways', () => {
    const c = createDefaultConfig();
    c.body.frame = { preset: 'female', weights: {} };
    expect(syncFrameDefaultTop(c, 'male')).toBe(true);
    expect(c.top.preset).toBe(FRAME_DEFAULT_TOP.female);
    c.body.frame = { preset: 'male', weights: {} };
    expect(syncFrameDefaultTop(c, 'female')).toBe(true);
    expect(c.top.preset).toBe(FRAME_DEFAULT_TOP.male);
  });

  it('a picked or recoloured top is never changed', () => {
    const picked = createDefaultConfig();
    picked.top.preset = 'v2-sweater';
    picked.body.frame = { preset: 'female', weights: {} };
    expect(syncFrameDefaultTop(picked, 'male')).toBe(false);
    expect(picked.top.preset).toBe('v2-sweater');

    const recoloured = createDefaultConfig();
    recoloured.top.colors = ['#ff0000'];
    recoloured.body.frame = { preset: 'female', weights: {} };
    expect(syncFrameDefaultTop(recoloured, 'male')).toBe(false);
    expect(recoloured.top.preset).toBe(FRAME_DEFAULT_TOP.male);
  });
});
