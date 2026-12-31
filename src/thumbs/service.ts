/**
 * Thumbnail service: LRU cache of data URLs + the single render queue. Pure apart from the
 * injected `render` functions, so it is unit-testable with a fake yield/renderer.
 */
import { LRUCache } from './lru';
import { RenderQueue, type JobHandle, type YieldFn } from './queue';

export const PRIORITY = { part: 2, character: 1, anim: 0 } as const;

export interface ThumbService {
  /** Cached URL (marks as recently used). */
  get(key: string): string | undefined;
  /** Store an already-made URL (cheap 2D thumbnails). */
  put(key: string, url: string): void;
  /** Cached → resolved immediately; otherwise queued (deduplicated by key). */
  request(key: string, render: () => string | Promise<string>, priority?: number): JobHandle<string>;
  readonly cache: LRUCache<string, string>;
  readonly queue: RenderQueue<string>;
}

export interface ThumbServiceOptions {
  capacity?: number;
  yieldFn?: YieldFn;
  /** Called with evicted URLs (e.g. URL.revokeObjectURL for blob URLs). */
  onEvict?: (url: string) => void;
  /** Called whenever the queue drains (release GPU materials etc.). */
  onIdle?: () => void;
}

export function createThumbService(opts: ThumbServiceOptions = {}): ThumbService {
  const cache = new LRUCache<string, string>(opts.capacity ?? 240, (_k, url) => opts.onEvict?.(url));
  const queue = new RenderQueue<string>(opts.yieldFn);
  if (opts.onIdle) queue.onIdle(opts.onIdle);

  return {
    cache,
    queue,
    get: (key) => cache.get(key),
    put: (key, url) => cache.set(key, url),
    request(key, render, priority = 0) {
      const hit = cache.get(key);
      if (hit !== undefined) return { promise: Promise.resolve(hit), cancel: () => {} };
      return queue.enqueue(key, async () => {
        // Another job may have filled it meanwhile.
        const again = cache.peek(key);
        if (again !== undefined) return again;
        const url = await render();
        cache.set(key, url);
        return url;
      }, { priority });
    },
  };
}
