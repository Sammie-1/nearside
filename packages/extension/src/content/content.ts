// Content script, injected at document_start on adapter hosts (PRD § Component
// responsibilities). Captures pastes into the prompt input before the site sees them, has
// the engine (offscreen worker, via the service worker) redact them and inserts the result.
//
// FR-INT-1  capture-phase listener on window, registered before the site's editor exists
// FR-INT-2  reads text/plain only and always inserts plain text
// FR-INT-3  preventDefault + stopImmediatePropagation, scan, insert per adapter method
// FR-INT-4  300 ms deadline; NFR-11 fail closed: rules-only markers, or block in strict mode
// FR-INT-6  per-paste bypass: hold Shift+Alt while pressing Ctrl/Cmd+V (unless policy forbids)
// Originals never come back to this script on the paste path; nothing here logs.

import { adapterFor } from "@nearside/adapters";
import { ADAPTERS } from "../adapters.js";
import type { ContentRequest, ScanResponse } from "../protocol.js";
import { fallbackRedact } from "./fallback.js";
import { insertText, ownEvents } from "./insert.js";
import { showNotice } from "./notice.js";

const DEADLINE_MS = 300;

/** What to do when the engine fails or misses the deadline (FR-CFG-1 / policy later). */
type FailMode = "rules-only" | "block";

interface Settings {
  readonly failMode: FailMode;
  readonly allowBypass: boolean;
}
const DEFAULTS: Settings = { failMode: "rules-only", allowBypass: true };
let settings: Settings = DEFAULTS;

function loadSettings(): void {
  chrome.storage.local.get("settings").then(
    (v) => {
      const s = (v as { settings?: Partial<Settings> }).settings;
      settings = {
        failMode: s?.failMode === "block" ? "block" : "rules-only",
        allowBypass: s?.allowBypass !== false,
      };
    },
    () => undefined,
  );
}

const adapter = adapterFor(location.href, ADAPTERS);
if (adapter) install();

function send(req: ContentRequest): Promise<unknown> {
  return chrome.runtime.sendMessage(req);
}

function scan(text: string): Promise<ScanResponse> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      resolve({ ok: false, reason: "engine-error" });
    }, DEADLINE_MS);
    send({ kind: "scan", text }).then(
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

function install(): void {
  if (!adapter) return;
  const { selector, insert: method } = adapter.input;
  loadSettings();
  chrome.storage.onChanged.addListener((_changes, area) => {
    if (area === "local") loadSettings();
  });
  // Pre-warm the offscreen engine so the first paste is not a cold start (NFR-3).
  void send({ kind: "warm" }).catch(() => undefined);

  let bypassNext = false;
  window.addEventListener(
    "keydown",
    (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") bypassNext = e.shiftKey && e.altKey;
    },
    { capture: true },
  );

  window.addEventListener(
    "paste",
    (e) => {
      if (ownEvents.has(e)) return;
      const bypass = bypassNext;
      bypassNext = false;
      const target = e.target instanceof Element ? e.target.closest<HTMLElement>(selector) : null;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!target || text === "") return;
      if (bypass && settings.allowBypass) {
        showNotice("Pasted without Nearside (Shift+Alt bypass).", "warn");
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

async function handle(target: HTMLElement, text: string, method: NonNullable<typeof adapter>["input"]["insert"]): Promise<void> {
  const r = await scan(text);
  let out: string;
  if (r.ok) {
    out = r.sanitized;
  } else if (r.reason === "too-large" || settings.failMode === "block") {
    showNotice("Nearside could not scan this paste, so it was not inserted.", "error");
    return;
  } else {
    // NFR-11 default policy: rules-only redaction, never the raw paste.
    try {
      const fb = fallbackRedact(text);
      out = fb.text;
      showNotice(`Partial scan: rules only${fb.redacted > 0 ? `, ${String(fb.redacted)} value(s) redacted` : ""}. These cannot be restored.`, "warn");
    } catch {
      showNotice("Nearside could not scan this paste, so it was not inserted.", "error");
      return;
    }
  }
  try {
    insertText(target, out, method);
  } catch {
    showNotice("Nearside could not insert the sanitized paste.", "error");
  }
}
