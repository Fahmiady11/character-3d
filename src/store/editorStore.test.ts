import { describe, expect, it } from 'vitest';
import '../parts';
import { CONFIG_VERSION, PROPORTION_RANGE, createDefaultConfig } from '../config';
import { getPreset } from '../parts/registry';
import { AUTOSAVE_BACKUP_KEY, AUTOSAVE_KEY, COALESCE_MS, createEditorStore } from './editorStore';
import { seededRng } from '../config/random';

function memoryStorage(init: Record<string, string> = {}) {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
  };
}

function setup(storage: ReturnType<typeof memoryStorage> | null = null) {
  let t = 1000;
  const clock = { advance: (ms: number) => { t += ms; } };
  const store = createEditorStore({ storage, autosaveDelay: 0, now: () => t });
  return { store, s: () => store.getState(), clock };
}

describe('editorStore history', () => {
  it('undo / redo restore previous configs', () => {
    const { s } = setup();
    s().update((d) => { d.skin.color = '#111111'; });
    s().update((d) => { d.skin.color = '#222222'; });
    expect(s().past).toHaveLength(2);
    s().undo();
    expect(s().config.skin.color).toBe('#111111');
    s().undo();
    expect(s().config.skin.color).toBe(createDefaultConfig().skin.color);
    expect(s().canUndo()).toBe(false);
    s().undo(); // no-op
    s().redo();
    s().redo();
    expect(s().config.skin.color).toBe('#222222');
    expect(s().canRedo()).toBe(false);
  });

  it('a new edit clears the redo stack', () => {
    const { s } = setup();
    s().update((d) => { d.name = 'A'; });
    s().undo();
    s().update((d) => { d.name = 'B'; });
    expect(s().future).toHaveLength(0);
  });

  it('update does not mutate the previous config', () => {
    const { s } = setup();
    const before = s().config;
    s().update((d) => { d.proportions.height = 1.1; });
    expect(before.proportions.height).toBe(1);
  });

  it('coalesces a slider drag into one undo step', () => {
    const { s, clock } = setup();
    for (const v of [1.01, 1.05, 1.1, 1.15]) {
      s().update((d) => { d.proportions.height = v; }, { coalesce: 'proportions.height' });
      clock.advance(16);
    }
    expect(s().past).toHaveLength(1);
    s().undo();
    expect(s().config.proportions.height).toBe(1);
    s().redo();
    expect(s().config.proportions.height).toBe(1.15);
  });

  it('starts a new step for a different key, after endCoalesce, or after a pause', () => {
    const { s, clock } = setup();
    s().update((d) => { d.proportions.height = 1.1; }, { coalesce: 'h' });
    s().update((d) => { d.proportions.headSize = 1.1; }, { coalesce: 'head' });
    expect(s().past).toHaveLength(2);
    s().endCoalesce();
    s().update((d) => { d.proportions.headSize = 1.2; }, { coalesce: 'head' });
    expect(s().past).toHaveLength(3);
    clock.advance(COALESCE_MS + 1);
    s().update((d) => { d.proportions.headSize = 1.15; }, { coalesce: 'head' });
    expect(s().past).toHaveLength(4);
  });

  it('randomize and presets are undoable', () => {
    const { s } = setup();
    const start = s().config;
    s().randomize(seededRng(3));
    expect(s().past).toHaveLength(1);
    expect(s().applyPresetCharacter('explorer')).toBe(true);
    expect(s().applyPresetCharacter('nope')).toBe(false);
    expect(s().config.name).toBe('Explorer');
    s().undo();
    s().undo();
    expect(s().config).toBe(start);
  });
});

describe('editorStore persistence', () => {
  it('autosaves and restores (via migrate) on startup', () => {
    const storage = memoryStorage();
    const a = setup(storage);
    a.s().update((d) => { d.name = 'Saved'; d.proportions.legLength = 1.2; });
    const raw = storage.getItem(AUTOSAVE_KEY);
    expect(raw).toBeTruthy();
    const b = setup(storage);
    expect(b.s().config.name).toBe('Saved');
    expect(b.s().config.proportions.legLength).toBe(1.2);
    expect(b.s().past).toHaveLength(0);
  });

  it('migrates partial / legacy saved data and ignores garbage', () => {
    const legacy = memoryStorage({ [AUTOSAVE_KEY]: JSON.stringify({ name: 'Old', skin: { color: '#123456' } }) });
    const { s } = setup(legacy);
    expect(s().config.version).toBe(CONFIG_VERSION);
    expect(s().config.name).toBe('Old');
    expect(s().config.skin.color).toBe('#123456');
    expect(s().config.hair).toEqual(createDefaultConfig().hair);

    const broken = setup(memoryStorage({ [AUTOSAVE_KEY]: '{not json' }));
    expect(broken.s().config).toEqual(createDefaultConfig());
  });

  it('importJson migrates, is undoable, and reports errors', () => {
    const { s } = setup();
    expect(s().importJson(JSON.stringify({ name: 'Imported', proportions: { height: 1.2 } }))).toBe(true);
    expect(s().config.name).toBe('Imported');
    expect(s().config.proportions.height).toBe(1.2);
    expect(s().config.proportions.headSize).toBe(1);
    expect(s().importJson('nope')).toBe(false);
    expect(s().error).toMatch(/Could not load/);
    expect(s().importJson(JSON.stringify({ version: 999 }))).toBe(false);
    expect(s().config.name).toBe('Imported');
    s().undo();
    expect(s().config.name).toBe(createDefaultConfig().name);
  });

  it('exportJson round-trips through importJson', () => {
    const { s } = setup();
    s().randomize(seededRng(9));
    const json = s().exportJson();
    const other = setup();
    other.s().importJson(json);
    expect(other.s().config).toEqual(s().config);
  });
});

describe('editorStore no-op edits', () => {
  it('does not push an undo step when the config is unchanged', () => {
    const { s } = setup();
    s().update(() => {});
    s().update((d) => { d.skin.color = d.skin.color; });
    s().setConfig(structuredClone(s().config));
    expect(s().past).toHaveLength(0);
    s().reset(); // already default
    expect(s().past).toHaveLength(0);
    s().update((d) => { d.name = 'X'; });
    expect(s().past).toHaveLength(1);
  });
});

describe('editorStore sanitising', () => {
  it('importJson clamps proportions and replaces unknown preset ids', () => {
    const { s } = setup();
    expect(s().importJson(JSON.stringify({ version: 3, proportions: { height: 50 }, body: { preset: 'ghost' }, hat: { preset: 'ghost' } }))).toBe(true);
    expect(s().config.proportions.height).toBe(PROPORTION_RANGE.height.max);
    expect(getPreset('body', s().config.body.preset)).toBeTruthy();
    const hat = s().config.hat.preset;
    expect(hat === 'none' || !!getPreset('hat', hat)).toBe(true);
  });

  it('autosaved configs are sanitised on startup and on loadSaved', () => {
    const raw = JSON.stringify({ version: 3, top: { preset: 'ghost' }, proportions: { headSize: 0.1 } });
    const storage = memoryStorage({ [AUTOSAVE_KEY]: raw });
    const { s } = setup(storage);
    expect(getPreset('top', s().config.top.preset)).toBeTruthy();
    expect(s().config.proportions.headSize).toBe(PROPORTION_RANGE.headSize.min);
    storage.data.set(AUTOSAVE_KEY, JSON.stringify({ version: 3, name: 'L', bottom: { preset: 'ghost' } }));
    expect(s().loadSaved()).toBe(true);
    expect(s().config.name).toBe('L');
    expect(getPreset('bottom', s().config.bottom.preset)).toBeTruthy();
  });
});

describe('editorStore newer-version autosave', () => {
  const newer = JSON.stringify({ version: CONFIG_VERSION + 1, name: 'Future' });

  it('backs up, reports, and does not autosave over a newer-version save', () => {
    const storage = memoryStorage({ [AUTOSAVE_KEY]: newer });
    const { s } = setup(storage);
    expect(s().config).toEqual(createDefaultConfig());
    expect(s().error).toMatch(/newer version/);
    expect(storage.getItem(AUTOSAVE_BACKUP_KEY)).toBe(newer);
    s().update((d) => { d.name = 'Edited'; });
    expect(storage.getItem(AUTOSAVE_KEY)).toBe(newer);
    // explicit save overwrites (backup still there) and resumes autosave
    s().saveNow();
    expect(JSON.parse(storage.getItem(AUTOSAVE_KEY)!).name).toBe('Edited');
    s().update((d) => { d.name = 'Again'; });
    expect(JSON.parse(storage.getItem(AUTOSAVE_KEY)!).name).toBe('Again');
    expect(storage.getItem(AUTOSAVE_BACKUP_KEY)).toBe(newer);
  });

  it('loadSaved reports a newer-version save and pauses autosave', () => {
    const storage = memoryStorage();
    const { s } = setup(storage);
    storage.data.set(AUTOSAVE_KEY, newer);
    expect(s().loadSaved()).toBe(false);
    expect(s().error).toMatch(/newer version/);
    s().update((d) => { d.name = 'Edited'; });
    expect(storage.getItem(AUTOSAVE_KEY)).toBe(newer);
    expect(storage.getItem(AUTOSAVE_BACKUP_KEY)).toBe(newer);
  });
});

describe('editorStore autosave flush', () => {
  it('flushes a pending debounced autosave on beforeunload', () => {
    const storage = memoryStorage();
    const listeners = new Map<string, () => void>();
    const target = { addEventListener: (type: string, fn: () => void) => { listeners.set(type, fn); } };
    const store = createEditorStore({ storage, autosaveDelay: 10_000, unloadTarget: target as unknown as EventTarget });
    store.getState().update((d) => { d.name = 'Pending'; });
    expect(storage.getItem(AUTOSAVE_KEY)).toBeNull();
    listeners.get('beforeunload')!();
    expect(JSON.parse(storage.getItem(AUTOSAVE_KEY)!).name).toBe('Pending');
    expect(listeners.has('pagehide')).toBe(true);
  });
});

describe('hands panel + auto-grip', () => {
  it('setGesture is undoable; mirror applies to both hands and copies R → L when turned on', () => {
    const { s } = setup();
    s().setGesture('L', 'fist');
    expect(s().config.hands.L.gesture).toBe('fist');
    s().undo();
    expect(s().config.hands.L.gesture).toBe('relaxed');
    s().setGesture('R', 'peace');
    s().setHandMirror(true);
    expect(s().config.hands).toEqual({ L: { gesture: 'peace' }, R: { gesture: 'peace' } });
    s().setGesture('L', 'open');
    expect(s().config.hands).toEqual({ L: { gesture: 'open' }, R: { gesture: 'open' } });
  });

  it('equipping a handheld item auto-grips that hand unless the user overrides it', () => {
    const { s } = setup();
    s().update((d) => { d.handheld.preset = 'mug'; d.handheld.socket = 'hand_R'; });
    expect(s().config.hands.R.gesture).toBe('grip');
    s().setGesture('R', 'thumbs_up');
    expect(s().handUi.gripOverride.R).toBe(true);
    s().update((d) => { d.handheld.colors = ['#ff0000']; }); // unrelated edit keeps the override
    expect(s().config.hands.R.gesture).toBe('thumbs_up');
    // Move the item to the other hand: override cleared, left grips, right keeps the user's pick.
    s().update((d) => { d.handheld.socket = 'hand_L'; });
    expect(s().config.hands).toEqual({ L: { gesture: 'grip' }, R: { gesture: 'thumbs_up' } });
    expect(s().handUi.gripOverride).toEqual({ L: false, R: false });
    // Undo the move: override flags are cleared again (the item changed hands).
    s().undo();
    expect(s().config.hands.R.gesture).toBe('thumbs_up');
    s().update((d) => { d.handheld.preset = 'none'; });
    s().update((d) => { d.handheld.preset = 'mug'; });
    expect(s().config.hands.R.gesture).toBe('grip');
  });

  it('defaults to animate mode; pose mode is a UI flag', () => {
    const { s } = setup();
    expect(s().anim.mode).toBe('animate');
    s().setAnim({ mode: 'pose' });
    expect(s().anim).toMatchObject({ mode: 'pose', clip: 'idle' });
  });
});
