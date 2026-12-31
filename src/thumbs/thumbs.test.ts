import { describe, expect, it, vi } from 'vitest';
import '../parts';
import { createDefaultConfig } from '../config';
import { buildCharacter } from '../build/buildCharacter';
import { listPresets } from '../parts/registry';
import {
  animThumbKey, assetKey, faceThumbKey, hashString, partThumbKey, poseThumbKey, stableStringify, withPreset,
} from './keys';
import { LRUCache } from './lru';
import { CancelledError, RenderQueue } from './queue';
import { createThumbService } from './service';
import { fitCamera, frameBox } from './framing';

/** Manual yield: jobs only advance when the test calls tick(). */
function manualYield() {
  const waiting: (() => void)[] = [];
  return {
    yieldFn: () => new Promise<void>((r) => waiting.push(r)),
    async tick() {
      const r = waiting.shift();
      r?.();
      // let the job + continuation run
      for (let i = 0; i < 10; i++) await Promise.resolve();
    },
    get waiting() { return waiting.length; },
  };
}
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

describe('keys', () => {
  it('stableStringify ignores key order', () => {
    expect(stableStringify({ a: 1, b: [1, { y: 2, x: 1 }] })).toBe(stableStringify({ b: [1, { x: 1, y: 2 }], a: 1 }));
    expect(hashString('abc')).toMatch(/^[0-9a-f]{8}$/);
    expect(hashString('abc')).not.toBe(hashString('abd'));
  });

  it('withPreset does not mutate and shares structure', () => {
    const c = createDefaultConfig();
    const before = JSON.stringify(c);
    const n = withPreset(c, 'hair', 'xyz');
    expect(n.hair.preset).toBe('xyz');
    expect(JSON.stringify(c)).toBe(before);
    expect(n.top).toBe(c.top);
    expect(withPreset(c, 'hair', c.hair.preset)).toBe(c);
  });

  it('part key: same for every current preset of the slot, differs per candidate', () => {
    const c = createDefaultConfig();
    const k1 = partThumbKey(c, 'hair', 'a', 'toon');
    // changing the slot's own selected preset must not change other candidates' keys
    expect(partThumbKey(withPreset(c, 'hair', 'other'), 'hair', 'a', 'toon')).toBe(k1);
    expect(partThumbKey(c, 'hair', 'b', 'toon')).not.toBe(k1);
    expect(partThumbKey(c, 'hair', 'a', 'standard')).not.toBe(k1);
    expect(k1.startsWith('part|hair|a|toon|')).toBe(true);
  });

  it('part key follows only fields relevant to the framed region', () => {
    const c = createDefaultConfig();
    const shoes = partThumbKey(c, 'shoes', 'p', 'toon');
    const hat = partThumbKey(c, 'hat', 'p', 'toon');
    const d = structuredClone(c);
    d.hair.colors = ['#123456'];
    d.name = 'Renamed';
    expect(partThumbKey(d, 'shoes', 'p', 'toon')).toBe(shoes); // hair not visible at feet
    expect(partThumbKey(d, 'hat', 'p', 'toon')).not.toBe(hat); // hair visible on head
    const e = structuredClone(c);
    e.proportions.legLength = 1.2;
    expect(partThumbKey(e, 'hat', 'p', 'toon')).not.toBe(hat); // proportions affect everything
    const f = structuredClone(c);
    f.skin.color = '#000000';
    expect(partThumbKey(f, 'shoes', 'p', 'toon')).not.toBe(shoes);
  });

  it('anim and face keys', () => {
    const c = createDefaultConfig();
    expect(animThumbKey(c, 'walk', 'toon')).not.toBe(animThumbKey(c, 'run', 'toon'));
    const renamed = { ...c, name: 'x' };
    expect(animThumbKey(renamed, 'walk', 'toon')).toBe(animThumbKey(c, 'walk', 'toon'));
    // face expression field is irrelevant: the requested expression is part of the key
    const f2 = { ...c.face, expression: 'sad' };
    expect(faceThumbKey(f2, '#fff', 'happy')).toBe(faceThumbKey(c.face, '#fff', 'happy'));
    expect(faceThumbKey(c.face, '#fff', 'happy')).not.toBe(faceThumbKey(c.face, '#000', 'happy'));
  });
});

describe('LRUCache', () => {
  it('evicts least recently used and reports evictions', () => {
    const evicted: string[] = [];
    const c = new LRUCache<string, number>(2, (k) => evicted.push(k));
    c.set('a', 1);
    c.set('b', 2);
    expect(c.get('a')).toBe(1); // a is now most recent
    c.set('c', 3);
    expect(evicted).toEqual(['b']);
    expect(c.keys()).toEqual(['a', 'c']);
    expect(c.peek('a')).toBe(1);
    c.set('a', 10); // replace → old value evicted
    expect(evicted).toEqual(['b', 'a']);
    expect(c.keys()).toEqual(['c', 'a']);
    c.delete('c');
    c.clear();
    expect(evicted).toEqual(['b', 'a', 'c', 'a']);
    expect(c.size).toBe(0);
  });

  it('peek does not change recency', () => {
    const c = new LRUCache<string, number>(2);
    c.set('a', 1);
    c.set('b', 2);
    c.peek('a');
    c.set('c', 3);
    expect(c.has('a')).toBe(false);
  });

  it('rejects capacity < 1', () => {
    expect(() => new LRUCache(0)).toThrow();
  });
});

describe('RenderQueue', () => {
  it('runs one job at a time, yielding before each', async () => {
    const y = manualYield();
    const q = new RenderQueue<number>(y.yieldFn);
    let running = 0;
    let maxRunning = 0;
    const job = (v: number) => async () => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      await Promise.resolve();
      running--;
      return v;
    };
    const a = q.enqueue('a', job(1));
    const b = q.enqueue('b', job(2));
    await flush();
    expect(y.waiting).toBe(1);
    await y.tick();
    expect(await a.promise).toBe(1);
    await flush();
    expect(y.waiting).toBe(1); // yields again before b
    await y.tick();
    expect(await b.promise).toBe(2);
    expect(maxRunning).toBe(1);
  });

  it('orders by priority then FIFO', async () => {
    const order: string[] = [];
    const q = new RenderQueue<string>(() => Promise.resolve());
    const mk = (k: string) => () => { order.push(k); return k; };
    q.enqueue('low1', mk('low1'), { priority: 0 });
    q.enqueue('hi1', mk('hi1'), { priority: 2 });
    q.enqueue('low2', mk('low2'), { priority: 0 });
    const last = q.enqueue('hi2', mk('hi2'), { priority: 2 });
    await last.promise;
    await flush();
    // low1 may have been picked first only if the pump started before the others were queued;
    // the yield is awaited before picking, so all four are pending at the first pick.
    expect(order).toEqual(['hi1', 'hi2', 'low1', 'low2']);
  });

  it('deduplicates by key and drops a job once every handle cancels', async () => {
    const y = manualYield();
    const q = new RenderQueue<number>(y.yieldFn);
    const run = vi.fn(() => 7);
    const h1 = q.enqueue('k', run);
    const h2 = q.enqueue('k', run);
    expect(q.size).toBe(1);
    h1.cancel();
    await expect(h1.promise).rejects.toBeInstanceOf(CancelledError);
    expect(q.size).toBe(1); // h2 still wants it
    h2.cancel();
    await expect(h2.promise).rejects.toBeInstanceOf(CancelledError);
    expect(q.size).toBe(0);
    expect(q.has('k')).toBe(false);
    await y.tick();
    expect(run).not.toHaveBeenCalled();
  });

  it('a started job finishes even if cancelled; other waiters still resolve', async () => {
    const y = manualYield();
    const q = new RenderQueue<number>(y.yieldFn);
    let release!: () => void;
    const run = vi.fn(() => new Promise<number>((r) => { release = () => r(5); }));
    const h1 = q.enqueue('k', run);
    const h2 = q.enqueue('k', run);
    await y.tick();
    expect(run).toHaveBeenCalledTimes(1);
    h1.cancel();
    release();
    await expect(h1.promise).rejects.toBeInstanceOf(CancelledError);
    expect(await h2.promise).toBe(5);
  });

  it('propagates job errors and keeps going; clear() cancels pending; onIdle fires', async () => {
    const q = new RenderQueue<number>(() => Promise.resolve());
    const idle = vi.fn();
    q.onIdle(idle);
    const bad = q.enqueue('bad', () => { throw new Error('boom'); });
    const keep = q.enqueue('keep', () => 1);
    const drop = q.enqueue('drop:1', () => 2);
    q.clear((k) => k.startsWith('drop:'));
    await expect(bad.promise).rejects.toThrow('boom');
    expect(await keep.promise).toBe(1);
    await expect(drop.promise).rejects.toBeInstanceOf(CancelledError);
    await flush();
    expect(idle).toHaveBeenCalled();
    expect(q.busy).toBe(false);
  });
});

describe('ThumbService', () => {
  it('caches results and serves hits without rendering', async () => {
    const svc = createThumbService({ capacity: 2, yieldFn: () => Promise.resolve() });
    const render = vi.fn(() => 'url:a');
    expect(await svc.request('a', render).promise).toBe('url:a');
    expect(await svc.request('a', render).promise).toBe('url:a');
    expect(render).toHaveBeenCalledTimes(1);
    expect(svc.get('a')).toBe('url:a');
  });

  it('evicts with onEvict when over capacity', async () => {
    const evicted: string[] = [];
    const svc = createThumbService({ capacity: 1, yieldFn: () => Promise.resolve(), onEvict: (u) => evicted.push(u) });
    await svc.request('a', () => 'A').promise;
    await svc.request('b', () => 'B').promise;
    expect(evicted).toEqual(['A']);
    expect(svc.get('a')).toBeUndefined();
  });

  it('calls onIdle after draining (material release hook)', async () => {
    const onIdle = vi.fn();
    const svc = createThumbService({ yieldFn: () => Promise.resolve(), onIdle });
    await svc.request('a', () => 'A').promise;
    await flush();
    expect(onIdle).toHaveBeenCalledTimes(1);
  });
});

describe('framing', () => {
  it('produces non-empty, ordered regions for every slot area', () => {
    const c = createDefaultConfig();
    for (const p of listPresets('handheld').slice(0, 1)) c.handheld = { ...c.handheld, preset: p.id };
    const built = buildCharacter(c, { onMissingPreset: () => {} });
    built.root.updateMatrixWorld(true);
    const head = frameBox(built, 'head');
    const torso = frameBox(built, 'torso');
    const legs = frameBox(built, 'legs');
    const feet = frameBox(built, 'feet');
    const hand = frameBox(built, 'hand');
    const body = frameBox(built, 'body');
    for (const b of [head, torso, legs, feet, hand, body]) expect(b.isEmpty()).toBe(false);
    const cy = (b: typeof head) => (b.min.y + b.max.y) / 2;
    expect(cy(head)).toBeGreaterThan(cy(torso));
    expect(cy(torso)).toBeGreaterThan(cy(legs));
    expect(cy(legs)).toBeGreaterThan(cy(feet));
    expect(body.max.y - body.min.y).toBeGreaterThan(head.max.y - head.min.y);
    const cam = fitCamera(head, 'head', 30);
    expect(cam.position.z).toBeGreaterThan(cam.target.z); // in front of the character (+Z)
    expect(fitCamera(torso, 'back', 30).position.z).toBeLessThan(0);
    built.skeleton.dispose();
  });
});

describe('gesture / pose thumbnail keys', () => {
  it('differ per side, gesture and pose; ignore unrelated fields', async () => {
    const { gestureThumbKey, poseThumbKey } = await import('./keys');
    const c = createDefaultConfig();
    const keys = new Set([
      gestureThumbKey(c, 'L', 'fist', 'standard'), gestureThumbKey(c, 'R', 'fist', 'standard'),
      gestureThumbKey(c, 'L', 'peace', 'standard'),
    ]);
    expect(keys.size).toBe(3);
    expect(gestureThumbKey({ ...c, face: { ...c.face, expression: 'happy' } }, 'L', 'fist', 'standard'))
      .toBe(gestureThumbKey(c, 'L', 'fist', 'standard'));
    expect(poseThumbKey(c, 'sit', 'standard')).not.toBe(poseThumbKey(c, 'wave', 'standard'));
    // The card shows the candidate pose, so the currently selected pose must not change its key.
    expect(poseThumbKey({ ...c, pose: { preset: 'wave' } }, 'sit', 'standard')).toBe(poseThumbKey(c, 'sit', 'standard'));
  });
});

describe('thumbnail keys follow assets and pose data (rev10, pose re-fit)', () => {
  it('include the loaded body hash; pose cards change when the pose values change', async () => {
    const { POSE_PRESETS } = await import('../pose');
    const c = createDefaultConfig();
    expect(assetKey()).toMatch(/^g\d+\./);
    expect(poseThumbKey(c, 'sit', 'standard')).toContain(assetKey());
    const k = poseThumbKey(c, 'sit', 'standard');
    const arm = POSE_PRESETS.sit.bones.LeftArm!;
    const old = arm[0];
    arm[0] = old + 1;
    try {
      expect(poseThumbKey(c, 'sit', 'standard')).not.toBe(k);
    } finally {
      arm[0] = old;
    }
    expect(poseThumbKey(c, 'sit', 'standard')).toBe(k);
  });
});
