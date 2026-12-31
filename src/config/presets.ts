import { createDefaultConfig } from './defaults';
import {
  MESH_SLOTS, NONE, OPTIONAL_SLOTS, SKIN_SWATCHES,
  type CharacterConfig, type MeshSlotId, type SkinSwatchId,
} from './schema';
import { getPreset, isPresetHidden, listPresets } from '../parts/registry';
import { legacyToV2 } from './migrate';

/**
 * Preset characters (v2 body + body-type/head-shape morphs; v2 clothing ids are preferred
 * where a v2 version exists). Part preset ids are only *preferences*: they are resolved at
 * runtime against the registry (other workers add presets independently), so a
 * missing id falls back to the first available preset for that slot.
 *
 * NOTE: the parts registry must be populated (import '../parts') before calling
 * getPresetCharacter / sanitizeConfig, otherwise every slot falls back.
 */

export interface PresetCharacter {
  id: string;
  label: string;
  /** Applies overrides on top of a fresh default config. */
  apply(config: CharacterConfig): void;
}

const isOptional = (slot: MeshSlotId) => (OPTIONAL_SLOTS as readonly MeshSlotId[]).includes(slot);

/**
 * Pick the first registered preset among `ids` for `slot`; otherwise the first
 * available preset; otherwise NONE (optional slots) / the first candidate.
 */
export function resolvePresetId(slot: MeshSlotId, ...ids: string[]): string {
  for (const id of ids) {
    if (id === NONE && isOptional(slot)) return NONE;
    const p = getPreset(slot, id);
    if (p && !isPresetHidden(p)) return id; // never pick hidden/legacy presets for new configs
  }
  const first = listPresets(slot)[0];
  if (first) return first.id;
  return isOptional(slot) ? NONE : (ids[0] ?? NONE);
}

/**
 * Replace part preset ids that are not registered with the first available preset
 * for the slot (NONE for optional slots with no presets). Returns a new config.
 */
export function sanitizeConfig(config: CharacterConfig): CharacterConfig {
  const out = structuredClone(config);
  for (const slot of MESH_SLOTS) {
    const sel = out[slot];
    if (sel.preset === NONE && isOptional(slot)) continue;
    const p = getPreset(slot, sel.preset);
    // Unknown ids and hidden/legacy ids never stay selected: map to the clay equivalent / first visible.
    if (!p || isPresetHidden(p)) sel.preset = resolvePresetId(slot, legacyToV2(slot, sel.preset));
  }
  return out;
}

function skinSwatch(id: SkinSwatchId): CharacterConfig['skin'] {
  return { color: SKIN_SWATCHES.find((s) => s.id === id)!.color, swatch: id };
}

export const PRESET_CHARACTERS: PresetCharacter[] = [
  {
    id: 'explorer',
    label: 'Explorer',
    apply(c) {
      c.name = 'Explorer';
      c.skin = skinSwatch('peach-light');
      c.top = { preset: resolvePresetId('top', 'v2-tshirt'), colors: ['#6f9e6a'] };
      c.bottom = { preset: resolvePresetId('bottom', 'v2-jeans'), colors: ['#a68a64'] };
      c.shoes = { preset: resolvePresetId('shoes', 'v2-sneakers'), colors: ['#6b4a35'] };
      c.hair = { ...c.hair, preset: resolvePresetId('hair', 'v2-side-part'), colors: ['#5a3b28'] };
      c.hat = { ...c.hat, preset: resolvePresetId('hat', 'v2-cap'), colors: ['#d9a441'] };
      c.back = { ...c.back, preset: resolvePresetId('back', 'backpack'), colors: ['#b5653c'] };
      c.face.mouth.preset = 'smile';
      c.hands.R.gesture = 'thumbs_up';
    },
  },
  {
    id: 'scholar',
    label: 'Scholar',
    apply(c) {
      c.name = 'Scholar';
      c.skin = skinSwatch('warm-sand');
      c.proportions.headSize = 1.1;
      c.proportions.height = 0.95;
      c.body.type = { preset: 'slender', weights: {} };
      c.head.shape = { preset: 'oval', weights: {} };
      c.top = { preset: resolvePresetId('top', 'v2-tshirt'), colors: ['#8a6fb0'] };
      c.bottom = { preset: resolvePresetId('bottom', 'v2-jeans'), colors: ['#4b5568'] };
      c.shoes = { preset: resolvePresetId('shoes', 'v2-sneakers'), colors: ['#3d3030'] };
      c.hair = { ...c.hair, preset: resolvePresetId('hair', 'v2-side-part'), colors: ['#2f2420'] };
      c.glasses = { ...c.glasses, preset: resolvePresetId('glasses', 'v2-round'), colors: ['#2b2b2b'] };
      c.handheld = { ...c.handheld, preset: resolvePresetId('handheld', 'wand'), colors: ['#a33b3b'] };
    },
  },
  {
    id: 'knight',
    label: 'Little Knight',
    apply(c) {
      c.name = 'Knight';
      c.skin = skinSwatch('porcelain');
      c.proportions.bodyWidth = 1.15;
      c.body.type = { preset: 'muscular', weights: {} };
      c.head.shape = { preset: 'square', weights: {} };
      c.hands.R.gesture = 'fist';
      c.top = { preset: resolvePresetId('top', 'v2-tshirt'), colors: ['#9aa5b1'] };
      c.bottom = { preset: resolvePresetId('bottom', 'v2-jeans'), colors: ['#5c4a3d'] };
      c.shoes = { preset: resolvePresetId('shoes', 'v2-sneakers'), colors: ['#4a3a2e'] };
      c.hair = { ...c.hair, preset: resolvePresetId('hair', 'v2-side-part'), colors: ['#c98b3a'] };
      c.back = { ...c.back, preset: resolvePresetId('back', 'cape'), colors: ['#b23a3a'] };
      c.handheld = { ...c.handheld, preset: resolvePresetId('handheld', 'sword'), colors: ['#c8ccd2'] };
    },
  },
  {
    id: 'gardener',
    label: 'Gardener',
    apply(c) {
      c.name = 'Gardener';
      c.skin = skinSwatch('olive');
      c.proportions.legLength = 0.9;
      c.body.type = { preset: 'chubby', weights: {} };
      c.head.shape = { preset: 'chubby', weights: {} };
      c.top = { preset: resolvePresetId('top', 'v2-tshirt'), colors: ['#e8d7a8'] };
      c.bottom = { preset: resolvePresetId('bottom', 'v2-jeans'), colors: ['#5f7fa3'] };
      c.shoes = { preset: resolvePresetId('shoes', 'v2-sneakers'), colors: ['#7a8a4a'] };
      c.hair = { ...c.hair, preset: resolvePresetId('hair', 'v2-side-part'), colors: ['#3a2a1e'] };
      c.hat = { ...c.hat, preset: resolvePresetId('hat', 'v2-cap'), colors: ['#e3c27a'] };
      c.handheld = { ...c.handheld, preset: resolvePresetId('handheld', 'flower'), colors: ['#e07a9a'] };
      c.face.cheeks.color = '#ef8a7a';
    },
  },
];

export function listPresetCharacters(): { id: string; label: string }[] {
  return PRESET_CHARACTERS.map(({ id, label }) => ({ id, label }));
}

/** Fresh config for a preset character (ids resolved against the current registry). */
export function getPresetCharacter(id: string): CharacterConfig | undefined {
  const p = PRESET_CHARACTERS.find((x) => x.id === id);
  if (!p) return undefined;
  const c = createDefaultConfig();
  p.apply(c);
  return sanitizeConfig(c);
}
