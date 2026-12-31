import {
  CONFIG_VERSION, NONE,
  type AccessorySelection, type CharacterConfig, type SocketId,
} from './schema';

/** Default skin = the "Peach Light" swatch (also the Blender look-dev skin). */
export const DEFAULT_SKIN = '#f6cba9';

function accessory(socket: SocketId, preset: string = NONE, colors: string[] = ['#6b4a3a']): AccessorySelection {
  return { preset, colors, socket, offset: [0, 0, 0], rotation: [0, 0, 0], scale: 1 };
}

/** Fresh default config (new object every call — safe to mutate). */
export function createDefaultConfig(): CharacterConfig {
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
    body: { preset: 'v2-chibi', colors: [], type: { preset: 'neutral', weights: {} }, frame: { preset: 'male', weights: {} } },
    head: { shape: { preset: 'round', weights: {} } },
    hands: { L: { gesture: 'relaxed' }, R: { gesture: 'relaxed' } },
    pose: { preset: 'stand' },
    top: { preset: 'v2-tshirt', colors: ['#93bde0'] },
    outer: { preset: NONE, colors: ['#c98b5a'] },
    bottom: { preset: 'v2-trousers', colors: ['#3b3f47'] },   // Q62 turnaround: charcoal trousers
    shoes: { preset: 'v2-sneakers', colors: ['#5cc3b6', '#f1dc78'] },   // Q62: teal upper, yellow collar
    hair: accessory('head-top', 'v2-side-part', ['#8a5236']),
    hat: accessory('head-top', NONE, ['#4c9a5b']),
    glasses: accessory('face', NONE, ['#2a2421']),
    back: accessory('back', NONE, ['#a0522d']),
    handheld: accessory('hand_R', NONE, ['#c0c0c0']),
  };
}
