// Idle lifecycle for an expensive resource (NFR-4: the model is released after 10 min idle and
// reloaded on the next supported-site visit). Created on first use, destroyed after `idleMs`
// without use, but never while busy (an in-flight request re-arms the timer instead).
// Timers are injected so the policy is unit-tested without waiting.

export const MODEL_IDLE_MS = 10 * 60_000;

export interface IdleTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export const WINDOW_TIMERS: IdleTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => {
    clearTimeout(h as ReturnType<typeof setTimeout>);
  },
};

export class IdleResource<T> {
  private current: T | undefined;
  private handle: unknown;

  constructor(
    private readonly create: () => T,
    private readonly destroy: (resource: T) => void,
    private readonly busy: (resource: T) => boolean,
    private readonly idleMs: number,
    private readonly timers: IdleTimers = WINDOW_TIMERS,
  ) {}

  /** The resource, created if needed; counts as use. */
  get(): T {
    this.current ??= this.create();
    this.arm();
    return this.current;
  }

  /** Whether the resource currently exists (for tests and diagnostics). */
  get alive(): boolean {
    return this.current !== undefined;
  }

  private arm(): void {
    if (this.handle !== undefined) this.timers.clear(this.handle);
    this.handle = this.timers.set(() => {
      this.expire();
    }, this.idleMs);
  }

  private expire(): void {
    this.handle = undefined;
    const r = this.current;
    if (r === undefined) return;
    if (this.busy(r)) {
      this.arm(); // a request is still running: look again after another idle period
      return;
    }
    this.current = undefined;
    this.destroy(r);
  }
}
