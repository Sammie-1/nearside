// Restore (FR-RH-3, FR-RH-4): notice placeholders in AI answers, restore them on request in
// an extension-owned overlay, copy with originals. Site-owned answer nodes keep their
// placeholders (CLAUDE.md). The originals map is fetched only when the user asks, lives in
// this isolated world's memory, and is dropped when the URL (conversation) changes.

import { ENTITY_TYPES, rehydrate } from "@nearside/engine";
import type { OriginalsResponse } from "../protocol.js";
import { hideRestorePill, openRestoreOverlay, showNotice, showRestorePill } from "./ui.js";

const KNOWN = new Set<string>(ENTITY_TYPES);
const BRACKETED = /(?:<|&lt;|\\<)\\?(?:[A-Za-z][A-Za-z0-9]*(?:\\?_[A-Za-z0-9]+)*)\\?_[0-9]+(?:>|&gt;|\\>)/g;
const BARE = /\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*)_[0-9]+\b/g;

/** Placeholder-looking tokens in an answer: any bracketed TYPE_N, or bare TYPE_N of a known type. */
export function countPlaceholders(text: string): number {
  let n = 0;
  for (const m of text.matchAll(BRACKETED)) if (m[0] !== "") n++;
  const withoutBracketed = text.replace(BRACKETED, " ");
  for (const m of withoutBracketed.matchAll(BARE)) if (KNOWN.has(m[1] ?? "") || (m[1] ?? "").startsWith("CUSTOM_")) n++;
  return n;
}

/** Only the newest answers are checked on each mutation batch (NFR-6). */
const RECENT = 3;
const DEBOUNCE_MS = 250;

export function installRestore(containerSelector: string, fetchOriginals: () => Promise<OriginalsResponse>): void {
  let cache: { url: string; map: Map<string, string> } | undefined;
  let timer: number | undefined;

  const latestWithPlaceholders = (): HTMLElement | undefined => {
    const all = document.querySelectorAll<HTMLElement>(containerSelector);
    for (let i = all.length - 1; i >= Math.max(0, all.length - RECENT); i--) {
      const c = all[i];
      if (c && countPlaceholders(c.textContent) > 0) return c;
    }
    return undefined;
  };

  const restore = async (): Promise<void> => {
    const target = latestWithPlaceholders();
    if (!target) return;
    if (cache?.url !== location.href) {
      const r = await fetchOriginals().catch((): OriginalsResponse => ({ ok: false }));
      if (!r.ok) {
        showNotice("Nearside could not load this conversation's saved values.", "error");
        return;
      }
      cache = { url: location.href, map: new Map(r.entries) };
    }
    const result = rehydrate(target.innerText, cache.map);
    if (result.restored === 0) {
      showNotice(
        cache.map.size === 0
          ? "No saved values for this conversation. They expire after 24 hours or when wiped."
          : "None of these placeholders belong to this conversation.",
        "warn",
      );
      if (result.unknown === 0) return;
    }
    openRestoreOverlay(result.segments, result.text);
  };

  const check = (): void => {
    if (cache && cache.url !== location.href) cache = undefined;
    const target = latestWithPlaceholders();
    if (!target) {
      hideRestorePill();
      return;
    }
    const n = countPlaceholders(target.textContent);
    showRestorePill(`${String(n)} placeholder${n === 1 ? "" : "s"} in the latest answer`, () => {
      void restore();
    });
  };

  new MutationObserver(() => {
    window.clearTimeout(timer);
    timer = window.setTimeout(check, DEBOUNCE_MS);
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });

  // Copying a selection inside an answer yields originals, once the user has restored this
  // conversation (FR-RH-4). Synchronous by necessity: clipboardData is only writable now.
  window.addEventListener(
    "copy",
    (e) => {
      if (!cache || cache.url !== location.href || !e.clipboardData) return;
      const sel = document.getSelection();
      const anchor = sel?.anchorNode;
      const inAnswer = anchor instanceof Node && (anchor instanceof Element ? anchor : anchor.parentElement)?.closest(containerSelector);
      if (!sel || !inAnswer) return;
      const r = rehydrate(sel.toString(), cache.map);
      if (r.restored === 0) return;
      e.clipboardData.setData("text/plain", r.text);
      e.preventDefault();
    },
    { capture: true },
  );
}
