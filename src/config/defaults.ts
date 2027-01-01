import {
  CONFIG_VERSION, NONE,
  type AccessorySelection, type BodyFrameId, type CharacterConfig, type MorphMix, type SocketId,
} from './schema';

/** Default skin = the "Peach Light" swatch (warm peach sampled from the Q62/Q63 refs). */
export const DEFAULT_SKIN = '#eeac84';

function accessory(socket: SocketId, preset: string = NONE, colors: string[] = ['#6b4a3a']): AccessorySelection {
  return { preset, colors, socket, offset: [0, 0, 0], rotation: [0, 0, 0], scale: 1 };
}

/** Default hair colour: medium chocolate brown of the Q62/Q63 master refs. */
export const DEFAULT_HAIR_COLOR = '#7a4a2e';

/** Default hair per body frame (Q62 boy ref -> male, Q63 girl ref -> female). */
export const FRAME_DEFAULT_HAIR: Record<BodyFrameId, string> = {
  male: 'v2-short-textured',
  female: 'v2-short-pigtails',
};

/** Default tee colour (Q62 boy ref, saturated mid blue). */
export const DEFAULT_TOP_COLOR = '#5290c6';

/** Default top per body frame (Q63 girl ref wears the chest-pocket tee). */
export const FRAME_DEFAULT_TOP: Record<BodyFrameId, string> = {
  male: 'v2-tshirt',
  female: 'v2-tshirt-pocket',
};

/** The frame a (possibly blended) frame mix reads as: its preset, or the dominant weight for `custom`. */
export function dominantFrame(mix: MorphMix<BodyFrameId>): BodyFrameId {
  if (mix.preset !== 'custom') return mix.preset;
  return (mix.weights.female ?? 0) >= 0.5 ? 'female' : 'male';
}

/**
 * After the body frame changed from `prev`: if the hair is still that frame's untouched default (same preset and
 * default colour), swap it to the new frame's default hair. Hair the user picked or recoloured is never changed.
 * Returns true when the hair was swapped.
 */
export function syncFrameDefaultHair(cfg: CharacterConfig, prev: BodyFrameId): boolean {
  const next = dominantFrame(cfg.body.frame);
  if (next === prev) return false;
  const hair = cfg.hair;
  const untouched = hair.preset === FRAME_DEFAULT_HAIR[prev] &&
    hair.colors.length === 1 && hair.colors[0]?.toLowerCase() === DEFAULT_HAIR_COLOR;
  if (!untouched) return false;
  hair.preset = FRAME_DEFAULT_HAIR[next];
  return true;
}

/**
 * Same rule for the top: an untouched frame-default tee (preset + default colour) swaps to the new frame's default
 * tee. Returns true when the top was swapped.
 */
export function syncFrameDefaultTop(cfg: CharacterConfig, prev: BodyFrameId): boolean {
  const next = dominantFrame(cfg.body.frame);
  if (next === prev) return false;
  const top = cfg.top;
  const untouched = top.preset === FRAME_DEFAULT_TOP[prev] &&
    top.colors.length === 1 && top.colors[0]?.toLowerCase() === DEFAULT_TOP_COLOR;
  if (!untouched) return false;
  top.preset = FRAME_DEFAULT_TOP[next];
  return true;
}

/** Fresh default config (new object every call — safe to mutate). */
export function createDefaultConfig(frame: BodyFrameId = 'male'): CharacterConfig {
  return {
    version: CONFIG_VERSION,
    name: 'Character',
    skin: { color: DEFAULT_SKIN, swatch: 'peach-light' },
    proportions: { height: 1, bodyWidth: 1, armLength: 1, legLength: 1, headSize: 1 },
    face: {
      eyes: { preset: 'dot', color: '#1b2350' },   // Q62 dark-navy bead eyes
      brows: { preset: 'thick', color: '#6b4630' },
      mouth: { preset: 'smile', color: '#7a3b2e' },
      cheeks: { preset: 'blush', color: '#f29a8c' },
      expression: 'neutral',
    },
    // v2 skinned parts (public/parts/v2, src/parts/glb); they render procedural fallbacks until loaded.
    body: { preset: 'v2-chibi', colors: [], type: { preset: 'neutral', weights: {} }, frame: { preset: frame, weights: {} } },
    head: { shape: { preset: 'round', weights: {} } },
    hands: { L: { gesture: 'relaxed' }, R: { gesture: 'relaxed' } },
    pose: { preset: 'stand' },
    top: { preset: FRAME_DEFAULT_TOP[frame], colors: [DEFAULT_TOP_COLOR] },
    outer: { preset: NONE, colors: ['#c98b5a'] },
    bottom: { preset: 'v2-trousers', colors: ['#3b3f47'] },   // Q62 turnaround: charcoal trousers
    shoes: { preset: 'v2-sneakers', colors: ['#5cc3b6', '#f1dc78'] },   // Q62: teal upper, yellow collar
    hair: accessory('head-top', FRAME_DEFAULT_HAIR[frame], [DEFAULT_HAIR_COLOR]),
    hat: accessory('head-top', NONE, ['#4c9a5b']),
    glasses: accessory('face', NONE, ['#8fd3c1']),   // Q73 matte mint
    back: accessory('back', NONE, ['#a0522d']),
    handheld: accessory('hand_R', NONE, ['#c0c0c0']),
  };
}
