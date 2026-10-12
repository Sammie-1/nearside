// HARNESS-ONLY paste interceptor: the M0 spike of the M1 content script. It proves the
// capture → worker scan → editor insert path on real editors and lets the harness time it.
// Not product code: no adapters, overlay UI, vault or extension messaging yet.
//
// FR-INT-1  capture-phase listener on window, registered before the site's editor exists
// FR-INT-2  reads text/plain only and always inserts plain text
// FR-INT-3  preventDefault, scan, insert with an editor-compatible strategy
// FR-INT-4 / NFR-11  deadline; on error or timeout the paste is blocked, never inserted raw
//
// URL parameters: interceptor=off, strategy=<InsertStrategy>, failWorker=1, deadlineMs=N

import type { FromWorker, InsertStrategy, ToWorker } from "./protocol.js";
import { INSERT_STRATEGIES } from "./protocol.js";

export interface InterceptRecord {
  readonly requestId: number;
  readonly bytes: number;
  readonly strategy: InsertStrategy;
  findings?: number;
  redacted?: number;
  /** Worker-measured redact() time. */
  engineMs?: number;
  /** Paste event → result back on the main thread. */
  scanMs?: number;
  /** Main-thread time spent in the insert call. */
  insertCallMs?: number;
  blocked: boolean;
}

declare global {
  interface Window {
    __nearside?: { records: InterceptRecord[]; reset(): void; strategy: InsertStrategy };
  }
}

const INPUT_SELECTOR = "[data-nearside-input]";

/** Per-site insert method, as a declarative adapter would carry it (FR-INT-7). */
const DEFAULT_STRATEGY: Readonly<Record<string, InsertStrategy>> = {
  // execCommand("insertText") in a textarea took ~2.4 s for 64 KB (M0 harness), so plain
  // inputs use native range replacement instead.
  textarea: "setRangeText",
  prosemirror: "synthetic-paste",
  lexical: "synthetic-paste",
};

const params = new URLSearchParams(location.search);

if (params.get("interceptor") !== "off") install();

function install(): void {
  const deadlineMs = Number(params.get("deadlineMs") ?? 300);
  const requested = params.get("strategy");
  const override = INSERT_STRATEGIES.find((s) => s === requested);
  const site = location.pathname.replace(/^\/|\.html$/g, "");
  const strategy: InsertStrategy = override ?? DEFAULT_STRATEGY[site] ?? "execCommand";

  const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  const post = (m: ToWorker): void => {
    worker.postMessage(m);
  };
  post({ type: "config", fail: params.get("failWorker") === "1" });

  const waiting = new Map<number, (r: FromWorker) => void>();
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    waiting.get(e.data.requestId)?.(e.data);
    waiting.delete(e.data.requestId);
  };
  worker.onerror = () => {
    for (const [id, resolve] of waiting) resolve({ type: "result", requestId: id, ok: false });
    waiting.clear();
  };

  const records: InterceptRecord[] = [];
  window.__nearside = {
    records,
    strategy,
    reset() {
      records.length = 0;
      post({ type: "reset" });
    },
  };

  /** Events we dispatch ourselves; the capture listener must let them through. */
  const ours = new WeakSet<Event>();
  let nextId = 1;

  const scan = (text: string): Promise<FromWorker> => {
    const requestId = nextId++;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        waiting.delete(requestId);
        resolve({ type: "result", requestId, ok: false });
      }, deadlineMs);
      waiting.set(requestId, (r) => {
        window.clearTimeout(timer);
        resolve(r);
      });
      post({ type: "scan", requestId, text });
    });
  };

  const insert = (target: HTMLElement, text: string): void => {
    target.focus();
    if (strategy === "setRangeText") {
      if (!(target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement)) {
        throw new Error("setRangeText needs a textarea or input");
      }
      // Native value change + input event: frameworks such as React see a normal edit.
      // Trade-off: the browser's own undo stack does not record it.
      target.setRangeText(text, target.selectionStart ?? 0, target.selectionEnd ?? 0, "end");
      target.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste", data: text, bubbles: true }));
      return;
    }
    if (strategy === "execCommand") {
      // Deprecated but still the most editor-compatible way to keep undo history; measured
      // here against the alternatives (FR-INT-3 spike).
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      document.execCommand("insertText", false, text);
      return;
    }
    const data = new DataTransfer();
    data.setData("text/plain", text);
    const event =
      strategy === "synthetic-paste"
        ? new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })
        : new InputEvent("beforeinput", {
            inputType: "insertFromPaste",
            dataTransfer: data,
            bubbles: true,
            cancelable: true,
          });
    ours.add(event);
    target.dispatchEvent(event);
  };

  const block = (target: HTMLElement): void => {
    // Fail closed (NFR-11): nothing is inserted. M1 shows this in the extension's own UI.
    const alert = document.createElement("div");
    alert.setAttribute("role", "alert");
    alert.textContent = "Nearside could not scan this paste, so it was not inserted.";
    target.closest("form")?.before(alert);
  };

  window.addEventListener(
    "paste",
    (e) => {
      if (ours.has(e)) return;
      const target = e.target instanceof Element ? e.target.closest<HTMLElement>(INPUT_SELECTOR) : null;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!target || text === "") return;
      // The site must never see the original: stop its handlers, not just the default action.
      e.preventDefault();
      e.stopImmediatePropagation();

      const record: InterceptRecord = { requestId: nextId, bytes: text.length, strategy, blocked: false };
      records.push(record);
      const t0 = e.timeStamp;
      void scan(text).then((r) => {
        record.scanMs = performance.now() - t0;
        if (!r.ok) {
          record.blocked = true;
          block(target);
          return;
        }
        record.findings = r.findings.length;
        record.redacted = r.findings.filter((f) => f.action === "redact").length;
        record.engineMs = r.engineMs;
        const t1 = performance.now();
        try {
          insert(target, r.sanitized);
        } catch {
          record.blocked = true; // the sanitized text could not be inserted: still fail closed
          block(target);
          return;
        }
        record.insertCallMs = performance.now() - t1;
      });
    },
    { capture: true },
  );
}
