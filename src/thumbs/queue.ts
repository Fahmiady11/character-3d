/**
 * Render queue (pure): runs at most ONE job at a time, highest priority first (FIFO within a
 * priority), awaiting `yieldFn` before every job so the main viewport gets frames in between.
 * Jobs are deduplicated by key and reference counted: cancelling every handle of a job that
 * has not started yet drops it. A job that already started always finishes (its result is
 * usually cached by the caller), but cancelled handles are no longer notified.
 */

export class CancelledError extends Error {
  constructor() {
    super('Render job cancelled');
    this.name = 'CancelledError';
  }
}

export interface JobHandle<T> {
  promise: Promise<T>;
  cancel(): void;
}

export interface EnqueueOptions {
  /** Higher runs first. Default 0. */
  priority?: number;
}

interface Waiter<T> {
  resolve(v: T): void;
  reject(e: unknown): void;
  active: boolean;
}

interface Job<T> {
  key: string;
  run: () => T | Promise<T>;
  priority: number;
  seq: number;
  waiters: Set<Waiter<T>>;
  started: boolean;
}

export type YieldFn = () => Promise<void>;

/** Browser default: let the next animation frame happen, then run in a fresh task. */
export const browserYield: YieldFn = () =>
  new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    } else {
      setTimeout(resolve, 0);
    }
  });

export class RenderQueue<T> {
  private pending: Job<T>[] = [];
  private jobs = new Map<string, Job<T>>();
  private seq = 0;
  private pumping = false;
  private idleListeners = new Set<() => void>();

  constructor(private yieldFn: YieldFn = browserYield) {}

  /** Jobs waiting to start (not counting the running one). */
  get size(): number {
    return this.pending.length;
  }

  get busy(): boolean {
    return this.pumping;
  }

  has(key: string): boolean {
    return this.jobs.has(key);
  }

  /** Called whenever the queue drains (nothing running, nothing pending). */
  onIdle(fn: () => void): () => void {
    this.idleListeners.add(fn);
    return () => this.idleListeners.delete(fn);
  }

  enqueue(key: string, run: () => T | Promise<T>, opts: EnqueueOptions = {}): JobHandle<T> {
    const priority = opts.priority ?? 0;
    let job = this.jobs.get(key);
    if (!job) {
      job = { key, run, priority, seq: this.seq++, waiters: new Set(), started: false };
      this.jobs.set(key, job);
      this.pending.push(job);
    } else if (!job.started && priority > job.priority) {
      job.priority = priority;
    }
    const j = job;
    let waiter!: Waiter<T>;
    const promise = new Promise<T>((resolve, reject) => {
      waiter = { resolve, reject, active: true };
    });
    j.waiters.add(waiter);
    this.pump();
    return {
      promise,
      cancel: () => {
        if (!waiter.active) return;
        waiter.active = false;
        j.waiters.delete(waiter);
        waiter.reject(new CancelledError());
        if (!j.started && j.waiters.size === 0) this.drop(j);
      },
    };
  }

  /** Cancel every not-yet-started job matching `pred` (all when omitted). */
  clear(pred: (key: string) => boolean = () => true): void {
    for (const job of [...this.pending]) {
      if (!pred(job.key)) continue;
      this.drop(job);
      for (const w of job.waiters) {
        w.active = false;
        w.reject(new CancelledError());
      }
      job.waiters.clear();
    }
  }

  private drop(job: Job<T>) {
    const i = this.pending.indexOf(job);
    if (i >= 0) this.pending.splice(i, 1);
    if (this.jobs.get(job.key) === job) this.jobs.delete(job.key);
  }

  private next(): Job<T> | undefined {
    if (this.pending.length === 0) return undefined;
    let best = 0;
    for (let i = 1; i < this.pending.length; i++) {
      const a = this.pending[i]!;
      const b = this.pending[best]!;
      if (a.priority > b.priority || (a.priority === b.priority && a.seq < b.seq)) best = i;
    }
    return this.pending.splice(best, 1)[0];
  }

  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.pending.length > 0) {
        await this.yieldFn();
        const job = this.next();
        if (!job) break;
        job.started = true;
        let ok = true;
        let value: T | undefined;
        let error: unknown;
        try {
          value = await job.run();
        } catch (e) {
          ok = false;
          error = e;
        }
        if (this.jobs.get(job.key) === job) this.jobs.delete(job.key);
        for (const w of job.waiters) {
          if (!w.active) continue;
          w.active = false;
          if (ok) w.resolve(value as T);
          else w.reject(error);
        }
        job.waiters.clear();
      }
    } finally {
      this.pumping = false;
    }
    for (const fn of [...this.idleListeners]) fn();
  }
}
