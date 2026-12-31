import { LEGACY_BODY_SLOTS, type PartPreset, type PartSlot } from './types';

const registry = new Map<PartSlot, Map<string, PartPreset>>();

/** Register a preset. Call at module top level from a file under parts/body|clothing|accessories. */
export function registerPreset(preset: PartPreset): PartPreset {
  if (preset.id === 'none') throw new Error(`Preset id "none" is reserved (slot ${preset.slot})`);
  let slot = registry.get(preset.slot);
  if (!slot) {
    slot = new Map();
    registry.set(preset.slot, slot);
  }
  if (slot.has(preset.id)) throw new Error(`Duplicate preset "${preset.id}" in slot "${preset.slot}"`);
  slot.set(preset.id, preset);
  return preset;
}

export function registerPresets(presets: PartPreset[]): void {
  presets.forEach(registerPreset);
}

export function getPreset(slot: PartSlot, id: string): PartPreset | undefined {
  return registry.get(slot)?.get(id);
}

/**
 * Hidden = flagged `hidden`, or procedural in a slot that already has a GLB (clay) preset
 * (single clay style, Q40). Slots without a clay version keep their procedural presets visible.
 */
/**
 * Slots whose procedural (low-poly) presets don't fit the clay hair/body envelope
 * and clip badly; they stay hidden (slot empty) until clay GLB versions exist (Q44).
 */
export const CLAY_ONLY_SLOTS: ReadonlySet<PartSlot> = new Set<PartSlot>(['hat', 'glasses', 'back', 'handheld', 'outer']);

export function isPresetHidden(p: PartPreset): boolean {
  if (p.hidden) return true;
  if ((LEGACY_BODY_SLOTS as readonly string[]).includes(p.slot)) return true;
  if (p.source === 'glb') return false;
  if (CLAY_ONLY_SLOTS.has(p.slot)) return true;
  for (const q of registry.get(p.slot)?.values() ?? []) if (q.source === 'glb') return true;
  return false;
}

/** Selectable presets for a slot in registration order (hidden/legacy ones only with `includeHidden`). */
export function listPresets(slot: PartSlot, opts: { includeHidden?: boolean } = {}): PartPreset[] {
  const all = [...(registry.get(slot)?.values() ?? [])];
  return opts.includeHidden ? all : all.filter((p) => !isPresetHidden(p));
}

export function allPresets(): PartPreset[] {
  return [...registry.values()].flatMap((m) => [...m.values()]);
}
