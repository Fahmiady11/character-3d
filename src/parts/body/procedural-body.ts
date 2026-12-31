import { NONE } from '../../config/schema';
import { getPreset, registerPreset } from '../registry';
import type { LegacyBodySlot } from '../types';

/**
 * Hidden `body` preset composing the v1 procedural body parts (head, torso, arms, mitten hands, legs, feet).
 * Only used as the fallback of the v2 body GLB until it has loaded (and in Node tests that do not load GLBs).
 */
const PARTS: [LegacyBodySlot, string][] = [
  ['head', 'round'], ['torso', 'basic'], ['arms', 'basic'], ['hands', 'mitten'], ['legs', 'basic'], ['feet', 'basic'],
];

registerPreset({
  id: 'procedural',
  label: 'Procedural (fallback)',
  slot: 'body',
  source: 'procedural',
  hidden: true,
  build(ctx, params) {
    return PARTS.flatMap(([slot, id]) => {
      const p = getPreset(slot, id);
      return p ? p.build(ctx, { preset: id, colors: params.preset === NONE ? [] : params.colors }) : [];
    });
  },
});
