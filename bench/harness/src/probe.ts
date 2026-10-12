// Measurement probe, loaded first on every mock page. Times each trusted paste from the
// event's timestamp until the editor content settles, identically with and without the
// interceptor, and records Long Tasks (NFR-6). Never reads or stores pasted text.

export interface PasteTiming {
  readonly t0: number;
  /** Last editor change within the settle window; null when nothing was inserted. */
  readonly tEnd: number | null;
  readonly totalMs: number | null;
  readonly changes: number;
}

export interface LongTaskEntry {
  readonly start: number;
  readonly duration: number;
}

declare global {
  interface Window {
    __probe: { results: PasteTiming[]; longTasks: LongTaskEntry[]; reset(): void };
  }
}

const SETTLE_MS = 150;
const GIVE_UP_MS = 2000;

const probe: Window["__probe"] = {
  results: [],
  longTasks: [],
  reset() {
    this.results.length = 0;
    this.longTasks.length = 0;
  },
};
window.__probe = probe;

new PerformanceObserver((list) => {
  for (const e of list.getEntries()) probe.longTasks.push({ start: e.startTime, duration: e.duration });
}).observe({ type: "longtask", buffered: true });

let pending: { t0: number; last: number | null; changes: number } | null = null;
let settleTimer: number | undefined;
let giveUpTimer: number | undefined;
let hooked = false;

function finalize(): void {
  if (!pending) return;
  const { t0, last, changes } = pending;
  probe.results.push({ t0, tEnd: last, totalMs: last === null ? null : last - t0, changes });
  pending = null;
  window.clearTimeout(settleTimer);
  window.clearTimeout(giveUpTimer);
}

function onChange(): void {
  if (!pending) return;
  pending.last = performance.now();
  pending.changes++;
  window.clearTimeout(settleTimer);
  settleTimer = window.setTimeout(finalize, SETTLE_MS);
}

window.addEventListener(
  "paste",
  (e) => {
    if (!e.isTrusted) return; // the interceptor's own re-dispatched paste is not a new paste
    if (!hooked && window.__site) {
      window.__site.onChange(onChange);
      hooked = true;
    }
    finalize();
    pending = { t0: e.timeStamp, last: null, changes: 0 };
    giveUpTimer = window.setTimeout(finalize, GIVE_UP_MS);
  },
  { capture: true },
);
