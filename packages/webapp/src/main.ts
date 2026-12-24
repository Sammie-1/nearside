// Web app page (FR-WEB-1..3): scrub on the left, sanitized with highlights on the right;
// restore pastes an AI answer back to originals. All work happens in engine-worker.js;
// this file only renders. The page's CSP forbids any network connection.

import type { Segment } from "@nearside/engine";
import type { WorkerRequest, WorkerResponse } from "./protocol.js";
import type { ScrubResult } from "./session.js";

type Req = WorkerRequest extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never;

function $<T extends HTMLElement>(id: string, type: new () => T): T {
  const e = document.getElementById(id);
  if (!(e instanceof type)) throw new Error(`missing #${id}`);
  return e;
}

const input = $("input", HTMLTextAreaElement);
const output = $("output", HTMLPreElement);
const summary = $("summary", HTMLSpanElement);
const copySanitized = $("copy-sanitized", HTMLButtonElement);
const answer = $("answer", HTMLTextAreaElement);
const restored = $("restored", HTMLPreElement);
const restoreSummary = $("restore-summary", HTMLSpanElement);
const copyRestored = $("copy-restored", HTMLButtonElement);
const sessionLabel = $("session", HTMLSpanElement);
const clear = $("clear", HTMLButtonElement);

const worker = new Worker(new URL("./engine-worker.js", import.meta.url), { type: "module" });
const waiting = new Map<number, (r: WorkerResponse) => void>();
let nextId = 1;
worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
  waiting.get(e.data.id)?.(e.data);
  waiting.delete(e.data.id);
};
function ask(req: Req): Promise<WorkerResponse> {
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    worker.postMessage({ ...req, id });
  });
}

const debounce = (fn: () => void, ms: number): (() => void) => {
  let t: number | undefined;
  return () => {
    window.clearTimeout(t);
    t = window.setTimeout(fn, ms);
  };
};

const plural = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? "" : "s"}`;

function setSession(size: number): void {
  sessionLabel.textContent = size === 0 ? "No values remembered yet." : `${plural(size, "value")} remembered in this tab for Restore.`;
}

// ── Scrub (FR-WEB-2) ────────────────────────────────────────────────────────────────────

/** Placeholders already on screen; only newcomers get the arrival flash. */
let shown = new Set<string>();

function renderScrub(r: ScrubResult): void {
  output.replaceChildren();
  let pos = 0;
  for (const f of [...r.findings].sort((a, b) => a.outStart - b.outStart)) {
    if (f.outStart < pos) continue;
    output.append(r.sanitized.slice(pos, f.outStart));
    const m = document.createElement("mark");
    m.textContent = r.sanitized.slice(f.outStart, f.outEnd);
    m.title = `${f.type.toLowerCase().replace(/_/g, " ")} (${f.severity})`;
    if (!shown.has(m.textContent)) m.className = "new";
    output.append(m);
    pos = f.outEnd;
  }
  output.append(r.sanitized.slice(pos));
  shown = new Set([...output.querySelectorAll("mark")].map((m) => m.textContent));
  const n = new Set(r.findings.map((f) => f.placeholder)).size;
  summary.textContent = input.value === "" ? "" : n === 0 ? "Nothing sensitive found." : `${plural(n, "value")} replaced.`;
  copySanitized.disabled = input.value === "";
}

let scrubSeq = 0;
const preview = debounce(() => {
  const seq = ++scrubSeq;
  void ask({ kind: "preview", text: input.value }).then((r) => {
    if (seq === scrubSeq && r.kind === "scrub") renderScrub(r.result);
  });
}, 120);
input.addEventListener("input", preview);

copySanitized.addEventListener("click", () => {
  // Copying is when values leave: commit the mappings so Restore can bring them back.
  void ask({ kind: "commit", text: input.value }).then(async (r) => {
    if (r.kind !== "scrub") return;
    renderScrub(r.result);
    setSession(r.size);
    try {
      await navigator.clipboard.writeText(r.result.sanitized);
      summary.textContent = "Copied. Paste it into your AI chat.";
    } catch {
      summary.textContent = "Copy failed: select the text and copy it manually.";
    }
  });
});

// ── Restore (FR-WEB-3) ──────────────────────────────────────────────────────────────────

let restoredText = "";
function renderRestore(segments: readonly Segment[], text: string, count: number, unknown: number): void {
  restored.replaceChildren();
  for (const s of segments) {
    if (s.kind === "restored" || s.kind === "unknown") {
      const span = document.createElement("span");
      span.className = s.kind;
      span.title = s.kind === "restored" ? `${s.placeholder ?? ""}, restored locally` : "Not a placeholder from this tab";
      span.textContent = s.text;
      restored.append(span);
    } else {
      restored.append(s.text);
    }
  }
  restoredText = text;
  copyRestored.disabled = answer.value === "";
  restoreSummary.textContent =
    answer.value === "" ? "" : `${plural(count, "value")} restored${unknown > 0 ? `, ${plural(unknown, "unknown placeholder")}` : ""}.`;
}

let restoreSeq = 0;
const restore = debounce(() => {
  const seq = ++restoreSeq;
  void ask({ kind: "restore", text: answer.value }).then((r) => {
    if (seq === restoreSeq && r.kind === "restore") renderRestore(r.result.segments, r.result.text, r.result.restored, r.result.unknown);
  });
}, 120);
answer.addEventListener("input", restore);

copyRestored.addEventListener("click", () => {
  navigator.clipboard.writeText(restoredText).then(
    () => {
      restoreSummary.textContent = "Copied with your values.";
    },
    () => {
      restoreSummary.textContent = "Copy failed: select the text and copy it manually.";
    },
  );
});

clear.addEventListener("click", () => {
  void ask({ kind: "clear" }).then(() => {
    input.value = "";
    answer.value = "";
    output.replaceChildren();
    restored.replaceChildren();
    summary.textContent = "";
    restoreSummary.textContent = "";
    copySanitized.disabled = true;
    copyRestored.disabled = true;
    setSession(0);
  });
});

// ── Tabs ────────────────────────────────────────────────────────────────────────────────

const tabs = [$("tab-scrub", HTMLButtonElement), $("tab-restore", HTMLButtonElement)];
function select(i: number): void {
  tabs.forEach((t, k) => {
    const on = k === i;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    const panel = document.getElementById(t.getAttribute("aria-controls") ?? "");
    if (panel) panel.hidden = !on;
  });
  tabs[i]?.focus();
  if (i === 1) restore();
}
tabs.forEach((t, i) => {
  t.addEventListener("click", () => {
    select(i);
  });
  t.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") select((i + 1) % tabs.length);
  });
});

// ── Offline (FR-WEB-1) ──────────────────────────────────────────────────────────────────

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(() => undefined);
}
