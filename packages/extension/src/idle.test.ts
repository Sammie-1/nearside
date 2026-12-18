import { describe, expect, it } from "vitest";
import { IdleResource } from "./idle.js";
import type { IdleTimers } from "./idle.js";

/** Manual clock: timers fire only when `advance` passes their due time. */
function fakeTimers(): IdleTimers & { advance(ms: number): void } {
  let now = 0;
  let next = 1;
  const pending = new Map<number, { due: number; fn: () => void }>();
  return {
    set(fn, ms) {
      const id = next++;
      pending.set(id, { due: now + ms, fn });
      return id;
    },
    clear(h) {
      pending.delete(h as number);
    },
    advance(ms) {
      now += ms;
      for (const [id, t] of [...pending].sort((a, b) => a[1].due - b[1].due)) {
        if (t.due <= now && pending.has(id)) {
          pending.delete(id);
          t.fn();
        }
      }
    },
  };
}

function setup(busy = false) {
  const timers = fakeTimers();
  const log: string[] = [];
  let made = 0;
  const state = { busy };
  const r = new IdleResource(
    () => {
      made++;
      log.push(`create ${String(made)}`);
      return made;
    },
    (n) => log.push(`destroy ${String(n)}`),
    () => state.busy,
    1000,
    timers,
  );
  return { r, timers, log, state };
}

describe("IdleResource (NFR-4)", () => {
  it("creates lazily and reuses while in use", () => {
    const { r, log } = setup();
    expect(r.alive).toBe(false);
    expect(r.get()).toBe(1);
    expect(r.get()).toBe(1);
    expect(log).toEqual(["create 1"]);
  });

  it("destroys after the idle period and recreates on next use", () => {
    const { r, timers, log } = setup();
    r.get();
    timers.advance(999);
    expect(r.alive).toBe(true);
    timers.advance(1);
    expect(r.alive).toBe(false);
    expect(r.get()).toBe(2);
    expect(log).toEqual(["create 1", "destroy 1", "create 2"]);
  });

  it("each use restarts the idle period", () => {
    const { r, timers } = setup();
    r.get();
    timers.advance(800);
    r.get();
    timers.advance(800);
    expect(r.alive).toBe(true);
    timers.advance(200);
    expect(r.alive).toBe(false);
  });

  it("never destroys while busy; checks again after another period", () => {
    const { r, timers, state, log } = setup(true);
    r.get();
    timers.advance(1000);
    expect(r.alive).toBe(true);
    state.busy = false;
    timers.advance(1000);
    expect(r.alive).toBe(false);
    expect(log).toEqual(["create 1", "destroy 1"]);
  });
});
