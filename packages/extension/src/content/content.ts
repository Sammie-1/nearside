// Content script, injected at document_start on adapter hosts (PRD § Component
// responsibilities). Captures pastes into the prompt input before the site sees them, has
// the engine (offscreen worker, via the service worker) redact them and inserts the result.
//
// FR-INT-1  capture-phase listener on window, registered before the site's editor exists
// FR-INT-2  reads text/plain only and always inserts plain text
// FR-INT-3  preventDefault + stopImmediatePropagation, scan, insert per adapter method
// FR-INT-4  300 ms deadline (1.5 s until the engine has reported ready, NFR-3); NFR-11 fail
//           closed: rules-only markers, or block in strict mode
// FR-INT-6  per-paste bypass: Ctrl/Cmd+Shift+Alt+V arms it for the next paste within 5 s
//           (Chromium fires no paste event for that chord itself; on macOS it pastes and the
//           bypass applies at once), or "Insert original" on the toast; unless policy forbids
// FR-UI-1   toast with counts, Review and Insert original; FR-UI-2/3 review panel for
//           Critical findings before insertion (default mode, open question 4)
// FR-RH-3/4 restore pill + overlay and copy with originals (restore.ts)
// The paste text stays in this isolated world; originals never come back from the engine.
// Nothing here logs.

import { adapterFor } from "@nearside/adapters";
import type { InsertMethod } from "@nearside/adapters";
import { ADAPTERS } from "../adapters.js";
import type { ContentRequest, OriginalsResponse, ScanResponse, WireSpan } from "../protocol.js";
import { fallbackRedact } from "./fallback.js";
import { insertText, ownEvents } from "./insert.js";
import { beginInsert, replaceInserted } from "./replace.js";
import type { Inserted } from "./replace.js";
import { installRestore } from "./restore.js";
import { applyDecisions, needsReview } from "./review.js";
import type { ReviewMode } from "./review.js";
import { installKeyGuard, openReview, redactedToast, showNotice } from "./ui.js";
import type { ReviewState } from "./ui.js";

const DEADLINE_MS = 300;
/** Before the engine first reports ready: NFR-3 allows the model 1.5 s after start. */
const COLD_DEADLINE_MS = 1500;
/** Re-scans from the review panel are interactive, not on the paste path. */
const RESCAN_DEADLINE_MS = 5000;
const BYPASS_WINDOW_MS = 5000;
let engineReady = false;

/** What to do when the engine fails or misses the deadline (FR-CFG-1; policy later). */
type FailMode = "rules-only" | "block";

interface Settings {
  readonly failMode: FailMode;
  readonly allowBypass: boolean;
  readonly review: ReviewMode;
}
const DEFAULTS: Settings = { failMode: "rules-only", allowBypass: true, review: "critical" };
let settings: Settings = DEFAULTS;

function loadSettings(): void {
  chrome.storage.local.get("settings").then(
    (v) => {
      const s = (v as { settings?: Partial<Settings> }).settings;
      settings = {
        failMode: s?.failMode === "block" ? "block" : "rules-only",
        allowBypass: s?.allowBypass !== false,
        review: s?.review === "always" || s?.review === "off" ? s.review : "critical",
      };
    },
    () => undefined,
  );
}

const adapter = adapterFor(location.href, ADAPTERS);
if (adapter) {
  install(adapter.input.selector, adapter.input.insert);
  installRestore(adapter.responses.container, async () => {
    const r: unknown = await send({ kind: "originals" });
    return typeof r === "object" && r !== null && (r as { ok?: unknown }).ok === true ? (r as OriginalsResponse) : { ok: false };
  });
}

function send(req: ContentRequest): Promise<unknown> {
  return chrome.runtime.sendMessage(req);
}

function scan(text: string, extra?: readonly WireSpan[], deadlineMs = engineReady ? DEADLINE_MS : COLD_DEADLINE_MS): Promise<ScanResponse> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      resolve({ ok: false, reason: "engine-error" });
    }, deadlineMs);
    send(extra ? { kind: "scan", text, extra } : { kind: "scan", text }).then(
      (r) => {
        window.clearTimeout(timer);
        const ok = typeof r === "object" && r !== null && "ok" in r;
        resolve(ok ? (r as ScanResponse) : { ok: false, reason: "engine-error" });
      },
      () => {
        window.clearTimeout(timer);
        resolve({ ok: false, reason: "engine-error" });
      },
    );
  });
}

const rescanner =
  (text: string) =>
  async (extra: readonly WireSpan[]): Promise<ReviewState | undefined> => {
    const r = await scan(text, extra, RESCAN_DEADLINE_MS);
    return r.ok ? { sanitized: r.sanitized, findings: r.findings } : undefined;
  };

function install(selector: string, method: InsertMethod): void {
  loadSettings();
  chrome.storage.onChanged.addListener((_changes, area) => {
    if (area === "local") loadSettings();
  });
  installKeyGuard();
  // Pre-warm the offscreen engine so the first paste is not a cold start (NFR-3).
  send({ kind: "warm" }).then(
    (r) => {
      engineReady = typeof r === "object" && r !== null && (r as { ready?: unknown }).ready === true;
    },
    () => undefined,
  );

  let bypassUntil = 0;
  window.addEventListener(
    "keydown",
    (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.altKey && e.key.toLowerCase() === "v" && settings.allowBypass) {
        bypassUntil = e.timeStamp + BYPASS_WINDOW_MS;
        showNotice("Next paste goes in without Nearside. Press Ctrl+V within 5 seconds.", "warn");
      }
    },
    { capture: true },
  );

  window.addEventListener(
    "paste",
    (e) => {
      if (ownEvents.has(e)) return;
      const target = e.target instanceof Element ? e.target.closest<HTMLElement>(selector) : null;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!target || text === "") return;
      if (e.timeStamp < bypassUntil && settings.allowBypass) {
        bypassUntil = 0;
        showNotice("Pasted without Nearside.", "warn");
        return;
      }
      // The site must never see the original: stop its handlers, not just the default action.
      e.preventDefault();
      e.stopImmediatePropagation();
      void handle(target, text, method);
    },
    { capture: true },
  );
}

async function handle(target: HTMLElement, text: string, method: InsertMethod): Promise<void> {
  const r = await scan(text);
  if (!r.ok) {
    failClosed(target, text, method, r.reason);
    return;
  }
  let state: ReviewState = { sanitized: r.sanitized, findings: r.findings };
  let out = r.sanitized;
  if (needsReview(state.findings, settings.review)) {
    const o = await openReview({ original: text, initial: state, title: "Review before pasting", acceptLabel: "Insert", rescan: rescanner(text) });
    if (!o.accepted) {
      showNotice("Paste cancelled. Nothing was inserted.");
      return;
    }
    state = o.state;
    out = applyDecisions(text, state.sanitized, state.findings, o.unredacted);
  }
  const ins = beginInsert(target, method, out);
  try {
    insertText(target, out, method);
  } catch {
    showNotice("Nearside could not insert the sanitized paste.", "error");
    return;
  }
  offerUndoAndReview(ins, text, state);
}

function offerUndoAndReview(ins: Inserted, original: string, initial: ReviewState): void {
  let state = initial;
  const actions = [
    {
      label: "Review",
      run: () => {
        void openReview({ original, initial: state, title: "Review this paste", acceptLabel: "Update", rescan: rescanner(original) }).then((o) => {
          if (!o.accepted) return;
          state = o.state;
          const next = applyDecisions(original, state.sanitized, state.findings, o.unredacted);
          if (!replaceInserted(ins, next)) showNotice("The prompt changed since the paste, so it was left as is.", "warn");
        });
      },
    },
  ];
  if (settings.allowBypass) {
    actions.push({
      label: "Insert original",
      run: () => {
        if (!replaceInserted(ins, original)) showNotice("The prompt changed since the paste, so it was left as is.", "warn");
      },
    });
  }
  redactedToast(state.findings, actions);
}

function failClosed(target: HTMLElement, text: string, method: InsertMethod, reason: string): void {
  if (reason === "too-large" || settings.failMode === "block") {
    showNotice("Nearside could not scan this paste, so it was not inserted.", "error");
    return;
  }
  // NFR-11 default policy: rules-only redaction, never the raw paste.
  try {
    const fb = fallbackRedact(text);
    insertText(target, fb.text, method);
    const n = fb.redacted > 0 ? `, ${String(fb.redacted)} value(s) redacted` : "";
    showNotice(`Partial scan: rules only${n}. These values cannot be restored.`, "warn");
  } catch {
    showNotice("Nearside could not scan this paste, so it was not inserted.", "error");
  }
}
