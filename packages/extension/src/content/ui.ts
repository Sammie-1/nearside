// Extension-owned UI in one closed shadow root (CLAUDE.md: never in site-owned nodes):
// toast (FR-UI-1), notices, and the review panel (FR-UI-2/3), keyboard-operable with
// screen-reader labels (FR-UI-6). The review panel shows the user's own paste back to them;
// values exist only as text nodes inside the closed root, never in attributes.

import type { Segment } from "@nearside/engine";
import type { WireFinding, WireSpan } from "../protocol.js";
import { segments, summarize } from "./review.js";

const TOAST_MS = 4000;

const STYLE = `
:host { all: initial; }
* { box-sizing: border-box; font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
.wrap { --bg:#ffffff; --fg:#111827; --muted:#4b5563; --line:#d1d5db; --hl:#fde68a; --hl-off:#e5e7eb;
  --accent:#1d4ed8; --warn:#92400e; --err:#991b1b; color: var(--fg); }
@media (prefers-color-scheme: dark) { .wrap { --bg:#111827; --fg:#f9fafb; --muted:#9ca3af; --line:#374151;
  --hl:#854d0e; --hl-off:#374151; --accent:#93c5fd; --warn:#fbbf24; --err:#fca5a5; } }
.toast { position: fixed; right: 16px; bottom: 16px; max-width: min(420px, calc(100vw - 32px)); z-index: 2147483647;
  background: var(--bg); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px;
  box-shadow: 0 6px 20px rgba(0,0,0,.18); display: flex; gap: 10px; align-items: center; }
.toast[hidden] { display: none; }
.toast .msg { flex: 1; }
.toast.warn .msg { color: var(--warn); } .toast.error .msg { color: var(--err); }
button { cursor: pointer; border: 1px solid var(--line); background: transparent; color: var(--accent);
  border-radius: 6px; padding: 3px 8px; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
button.primary { background: var(--accent); color: var(--bg); border-color: var(--accent); }
.backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.35); z-index: 2147483647; display: grid; place-items: center; }
.panel { background: var(--bg); border-radius: 12px; width: min(760px, calc(100vw - 32px)); max-height: calc(100vh - 64px);
  display: flex; flex-direction: column; box-shadow: 0 12px 40px rgba(0,0,0,.3); }
.panel header, .panel footer { padding: 12px 16px; display: flex; gap: 8px; align-items: center; }
.panel header { border-bottom: 1px solid var(--line); flex-direction: column; align-items: flex-start; }
.panel h2 { margin: 0; font-size: 15px; font-weight: 600; }
.panel .hint { color: var(--muted); }
.panel footer { border-top: 1px solid var(--line); justify-content: flex-end; }
.panel footer .spacer { flex: 1; }
.text { margin: 0; padding: 12px 16px; overflow: auto; white-space: pre-wrap; word-break: break-word;
  font: 12px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; }
.hl { font: inherit; color: inherit; padding: 0 2px; border: 0; border-radius: 3px; background: var(--hl); }
.hl[aria-pressed="false"] { background: var(--hl-off); text-decoration: line-through; }
.pill { position: fixed; right: 16px; bottom: 72px; z-index: 2147483646; background: var(--bg);
  border: 1px solid var(--line); border-radius: 999px; padding: 4px 6px 4px 12px; display: flex; gap: 8px;
  align-items: center; box-shadow: 0 4px 14px rgba(0,0,0,.15); }
.overlay { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; width: min(640px, calc(100vw - 32px));
  max-height: min(70vh, 720px); background: var(--bg); border: 1px solid var(--line); border-radius: 12px;
  box-shadow: 0 12px 40px rgba(0,0,0,.3); display: flex; flex-direction: column; }
.overlay header, .overlay footer { padding: 10px 14px; display: flex; gap: 8px; align-items: center; }
.overlay header { border-bottom: 1px solid var(--line); }
.overlay header h2 { margin: 0; font-size: 14px; font-weight: 600; flex: 1; }
.overlay footer { border-top: 1px solid var(--line); justify-content: flex-end; }
.restored { text-decoration: underline dotted; text-underline-offset: 3px; }
.unknown { text-decoration: underline wavy var(--err); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
`;

let root: ShadowRoot | undefined;
let wrap: HTMLDivElement | undefined;

/** Key handler of the open dialog, if any (see installKeyGuard). */
let dialogKeys: ((e: KeyboardEvent) => void) | undefined;

/**
 * Registers, at document_start and so before any site listener, a window capture handler
 * that routes keys to an open review panel and keeps them from the site (an Enter must not
 * send the half-reviewed prompt).
 */
export function installKeyGuard(): void {
  for (const type of ["keydown", "keypress", "keyup"] as const) {
    window.addEventListener(
      type,
      (e) => {
        if (!dialogKeys) return;
        e.stopImmediatePropagation();
        if (type === "keydown") dialogKeys(e);
      },
      { capture: true },
    );
  }
}

function ui(): HTMLDivElement {
  if (root && wrap?.isConnected) return wrap;
  const host = document.createElement("nearside-ui");
  root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = STYLE;
  wrap = document.createElement("div");
  wrap.className = "wrap";
  root.append(style, wrap);
  document.documentElement.append(host);
  return wrap;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

// ── Toast and notices (FR-UI-1) ─────────────────────────────────────────────────────────

export interface ToastAction {
  readonly label: string;
  readonly run: () => void;
}

let toastTimer: number | undefined;

export function showToast(message: string, tone: "info" | "warn" | "error" = "info", actions: readonly ToastAction[] = []): void {
  const w = ui();
  w.querySelector(".toast")?.remove();
  const toast = el("div", { className: `toast ${tone}` });
  toast.setAttribute("role", tone === "error" ? "alert" : "status");
  toast.append(el("span", { className: "msg", textContent: message }));
  for (const a of actions) {
    const b = el("button", { type: "button", textContent: a.label });
    b.addEventListener("click", () => {
      toast.remove();
      a.run();
    });
    toast.append(b);
  }
  const close = el("button", { type: "button", textContent: "×" });
  close.setAttribute("aria-label", "Dismiss");
  close.addEventListener("click", () => {
    toast.remove();
  });
  toast.append(close);
  w.append(toast);
  // Auto-dismiss in 4 s, paused while the pointer or focus is on it.
  const arm = (): void => {
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.remove();
    }, TOAST_MS);
  };
  const pause = (): void => {
    window.clearTimeout(toastTimer);
  };
  toast.addEventListener("pointerenter", pause);
  toast.addEventListener("pointerleave", arm);
  toast.addEventListener("focusin", pause);
  toast.addEventListener("focusout", arm);
  arm();
}

export const showNotice = (message: string, tone: "info" | "warn" | "error" = "info"): void => {
  showToast(message, tone);
};

export function redactedToast(findings: readonly WireFinding[], actions: readonly ToastAction[]): void {
  const summary = summarize(findings);
  if (summary === "") return;
  showToast(`Nearside redacted ${summary}.`, "info", actions);
}

// ── Review panel (FR-UI-2, FR-UI-3) ─────────────────────────────────────────────────────

export interface ReviewState {
  readonly sanitized: string;
  readonly findings: readonly WireFinding[];
}

export interface ReviewOptions {
  readonly original: string;
  readonly initial: ReviewState;
  readonly title: string;
  readonly acceptLabel: string;
  /** Re-scan with user-marked spans; resolves to the new state, or undefined on failure. */
  readonly rescan: (extra: readonly WireSpan[]) => Promise<ReviewState | undefined>;
}

export type ReviewOutcome =
  | { readonly accepted: true; readonly state: ReviewState; readonly unredacted: ReadonlySet<number> }
  | { readonly accepted: false };

const keyOf = (f: WireFinding): string => `${String(f.start)}:${String(f.end)}`;

export function openReview(opts: ReviewOptions): Promise<ReviewOutcome> {
  const w = ui();
  const restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let state = opts.initial;
  const extra: WireSpan[] = [];
  /** Un-redacted findings by span, so decisions survive a re-scan. */
  const kept = new Set<string>();

  return new Promise((resolve) => {
    const titleId = "nearside-review-title";
    const backdrop = el("div", { className: "backdrop" });
    const panel = el("div", { className: "panel" });
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-labelledby", titleId);
    const title = el("h2", { id: titleId, textContent: opts.title });
    const hint = el("p", {
      className: "hint",
      textContent: "Highlighted values will be replaced by placeholders. Click one to keep it as is; select text and press “Redact selection” to add one. Enter inserts, Esc cancels.",
    });
    const text = el("pre", { className: "text", tabIndex: -1 });
    text.setAttribute("aria-label", "Paste preview");
    const status = el("span", { className: "sr" });
    status.setAttribute("role", "status");
    const addBtn = el("button", { type: "button", textContent: "Redact selection" });
    const cancelBtn = el("button", { type: "button", textContent: "Cancel paste" });
    const okBtn = el("button", { type: "button", className: "primary", textContent: opts.acceptLabel });
    panel.append(
      el("header", {}, title, hint),
      text,
      el("footer", {}, addBtn, el("span", { className: "spacer" }), status, cancelBtn, okBtn),
    );
    backdrop.append(panel);

    const offsets = new WeakMap<Node, number>();
    const render = (): void => {
      text.replaceChildren();
      for (const seg of segments(opts.original, state.findings)) {
        const node = document.createTextNode(seg.text);
        offsets.set(node, seg.offset);
        if (seg.finding === undefined) {
          text.append(node);
          continue;
        }
        const f = state.findings[seg.finding];
        if (!f) continue;
        const b = el("button", { type: "button", className: "hl" });
        b.append(node);
        const on = !kept.has(keyOf(f));
        b.setAttribute("aria-pressed", String(on));
        b.setAttribute("aria-label", `${f.type.toLowerCase().replace(/_/g, " ")}, ${on ? "will be redacted" : "kept as is"}`);
        b.addEventListener("click", () => {
          const k = keyOf(f);
          if (kept.has(k)) kept.delete(k);
          else kept.add(k);
          const now = !kept.has(k);
          b.setAttribute("aria-pressed", String(now));
          b.setAttribute("aria-label", `${f.type.toLowerCase().replace(/_/g, " ")}, ${now ? "will be redacted" : "kept as is"}`);
        });
        text.append(b);
      }
    };
    render();

    const finish = (outcome: ReviewOutcome): void => {
      backdrop.remove();
      dialogKeys = undefined;
      restoreFocus?.focus();
      resolve(outcome);
    };
    const accept = (): void => {
      const unredacted = new Set<number>();
      state.findings.forEach((f, i) => {
        if (kept.has(keyOf(f))) unredacted.add(i);
      });
      finish({ accepted: true, state, unredacted });
    };

    addBtn.addEventListener("click", () => {
      const sel = (root as ShadowRoot & { getSelection?: () => Selection | null }).getSelection?.() ?? document.getSelection();
      const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
      const a = range ? offsets.get(range.startContainer) : undefined;
      const b = range ? offsets.get(range.endContainer) : undefined;
      if (!range || a === undefined || b === undefined) {
        status.textContent = "Select text in the preview first.";
        return;
      }
      const span = { start: a + range.startOffset, end: b + range.endOffset };
      // Trim surrounding whitespace so "SECRET" covers the value only.
      while (span.start < span.end && /\s/.test(opts.original.charAt(span.start))) span.start++;
      while (span.end > span.start && /\s/.test(opts.original.charAt(span.end - 1))) span.end--;
      if (span.end <= span.start) return;
      extra.push(span);
      addBtn.disabled = true;
      void opts.rescan(extra).then((next) => {
        addBtn.disabled = false;
        if (!next) {
          extra.pop();
          status.textContent = "Could not add that redaction.";
          return;
        }
        state = next;
        render();
        status.textContent = "Redaction added.";
      });
    });
    cancelBtn.addEventListener("click", () => {
      finish({ accepted: false });
    });
    okBtn.addEventListener("click", accept);

    // Routed from installKeyGuard's window capture listener; the site never sees these keys.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        finish({ accepted: false });
        return;
      }
      const target = e.composedPath()[0];
      const onButton = target instanceof HTMLButtonElement && target !== okBtn;
      if (e.key === "Enter" && !onButton) {
        e.preventDefault();
        accept();
        return;
      }
      if (e.key === "Tab") {
        // Full focus trap, managed here: default sequential navigation does not reliably move
        // focus inside a closed shadow root once the guard has taken the event.
        e.preventDefault();
        const focusables = [...panel.querySelectorAll<HTMLElement>("button:not([disabled])")];
        if (focusables.length === 0) return;
        const active = root?.activeElement;
        const i = focusables.findIndex((x) => x === active);
        const next = e.shiftKey ? (i <= 0 ? focusables.length - 1 : i - 1) : (i + 1) % focusables.length;
        focusables[next]?.focus();
      }
    };
    dialogKeys = onKey;
    w.append(backdrop);
    okBtn.focus();
  });
}

// ── Restore (FR-RH-3, FR-RH-4) ──────────────────────────────────────────────────────────

export function showRestorePill(label: string, onRestore: () => void): void {
  const w = ui();
  let pill = w.querySelector<HTMLDivElement>(".pill");
  if (!pill) {
    pill = el("div", { className: "pill" });
    pill.setAttribute("role", "region");
    pill.setAttribute("aria-label", "Nearside restore");
    w.append(pill);
  }
  const btn = el("button", { type: "button", className: "primary", textContent: "Restore values" });
  btn.addEventListener("click", onRestore);
  pill.replaceChildren(el("span", { textContent: label }), btn);
}

export function hideRestorePill(): void {
  wrap?.querySelector(".pill")?.remove();
}

/**
 * Shows a restored answer in an extension-owned, non-modal overlay. Restored values are
 * underlined and titled "restored locally"; unknown placeholders get a wavy underline.
 */
export function openRestoreOverlay(segs: readonly Segment[], copyText: string): void {
  const w = ui();
  w.querySelector(".overlay")?.remove();
  const overlay = el("div", { className: "overlay" });
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-label", "Restored answer");
  const body = el("pre", { className: "text", tabIndex: 0 });
  body.setAttribute("aria-label", "Answer with values restored locally");
  for (const seg of segs) {
    if (seg.kind === "restored") {
      body.append(el("span", { className: "restored", title: `${seg.placeholder ?? ""} restored locally`, textContent: seg.text }));
    } else if (seg.kind === "unknown") {
      body.append(el("span", { className: "unknown", title: "Not a placeholder from this conversation", textContent: seg.text }));
    } else {
      body.append(document.createTextNode(seg.text));
    }
  }
  const status = el("span", { className: "sr" });
  status.setAttribute("role", "status");
  const copy = el("button", { type: "button", className: "primary", textContent: "Copy" });
  copy.addEventListener("click", () => {
    navigator.clipboard.writeText(copyText).then(
      () => {
        status.textContent = "Copied with values restored.";
        copy.textContent = "Copied";
      },
      () => {
        status.textContent = "Copy failed.";
      },
    );
  });
  const close = el("button", { type: "button", textContent: "Close" });
  close.addEventListener("click", () => {
    overlay.remove();
  });
  overlay.addEventListener("keydown", (e) => {
    if (e.key === "Escape") overlay.remove();
  });
  overlay.append(
    el("header", {}, el("h2", { textContent: "Restored locally — not sent anywhere" })),
    body,
    el("footer", {}, status, close, copy),
  );
  w.append(overlay);
  copy.focus();
}
