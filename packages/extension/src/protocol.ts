// Messages between the extension's contexts (PRD § Message contract). Paste text travels only
// inside extension messaging; originals travel back only on restore requests, never on scan.
//
//   content script ──runtime──▶ service worker ──runtime──▶ offscreen document ──▶ engine worker
//
// Content-script messages are untrusted input (a compromised renderer can forge them): the
// service worker validates their shape and derives the scope from the browser-verified
// sender URL, never from the message.

import { CONFIRMABLE_TYPES } from "@nearside/engine";
import type { Action, ConfirmableType, EntityType, NerType, Severity } from "@nearside/engine";

/** Hard cap on one paste (NFR-2 discusses > 256 KB; beyond this the paste is refused). */
export const MAX_PASTE_CHARS = 4 * 1024 * 1024;

// ── content script → service worker ─────────────────────────────────────────────────────

/** At most this many user-marked spans per review (FR-UI-3). */
export const MAX_EXTRA_SPANS = 1000;

export interface WireSpan {
  readonly start: number;
  readonly end: number;
  /** SECRET (user-marked, default) or an accepted model suggestion's type. */
  readonly type?: ConfirmableType;
}

export type ContentRequest =
  | { readonly kind: "warm" }
  | { readonly kind: "scan"; readonly text: string; readonly extra?: readonly WireSpan[] }
  /** Originals of the sender tab's own conversation, for restore (FR-RH-3/4). */
  | { readonly kind: "originals" }
  /** Gated model pass after insertion: suggestions only, nothing is redacted (FR-DET-2). */
  | { readonly kind: "suggest"; readonly text: string };

export interface WireSuggestion {
  readonly start: number;
  readonly end: number;
  readonly type: NerType;
}

export type SuggestResponse =
  | { readonly ok: true; readonly available: boolean; readonly suggestions: readonly WireSuggestion[]; readonly modelMs: number }
  | { readonly ok: false };

/** Placeholder → original pairs. Only ever sent to the content script of the same scope. */
export type OriginalsResponse = { readonly ok: true; readonly entries: readonly (readonly [string, string])[] } | { readonly ok: false };

export interface WireFinding {
  readonly start: number;
  readonly end: number;
  readonly type: EntityType;
  readonly severity: Severity;
  readonly action: Action;
  readonly placeholder?: string;
  /** Placeholder position in the sanitized text (redacted findings only). */
  readonly outStart?: number;
  readonly outEnd?: number;
}

/** Reply to "warm": true once the offscreen engine has answered a ping (rules + vault ready). */
export interface WarmResponse {
  readonly ready: boolean;
}

export interface ScanTimings {
  /** Engine time in the worker (plan + vault + assign). */
  readonly engineMs: number;
}

export type ScanResponse =
  | {
      readonly ok: true;
      readonly sanitized: string;
      readonly findings: readonly WireFinding[];
      readonly timings: ScanTimings;
    }
  | { readonly ok: false; readonly reason: "unsupported-site" | "too-large" | "engine-error" | "bad-request" };

export function parseContentRequest(x: unknown): ContentRequest | undefined {
  if (typeof x !== "object" || x === null) return undefined;
  const m = x as Record<string, unknown>;
  if (m.kind === "warm") return { kind: "warm" };
  if (m.kind === "originals") return { kind: "originals" };
  if (m.kind === "suggest" && typeof m.text === "string" && m.text.length <= MAX_PASTE_CHARS) {
    return { kind: "suggest", text: m.text };
  }
  if (m.kind === "scan" && typeof m.text === "string" && m.text.length <= MAX_PASTE_CHARS) {
    if (m.extra === undefined) return { kind: "scan", text: m.text };
    const extra = parseSpans(m.extra, m.text.length);
    return extra === undefined ? undefined : { kind: "scan", text: m.text, extra };
  }
  return undefined;
}

function parseSpans(x: unknown, length: number): WireSpan[] | undefined {
  if (!Array.isArray(x) || x.length > MAX_EXTRA_SPANS) return undefined;
  const out: WireSpan[] = [];
  for (const s of x as unknown[]) {
    if (typeof s !== "object" || s === null) return undefined;
    const { start, end } = s as Record<string, unknown>;
    if (!Number.isInteger(start) || !Number.isInteger(end)) return undefined;
    const a = start as number;
    const b = end as number;
    if (a < 0 || b > length || b <= a) return undefined;
    const type = (s as Record<string, unknown>).type;
    if (type === undefined) {
      out.push({ start: a, end: b });
    } else if ((CONFIRMABLE_TYPES as readonly unknown[]).includes(type)) {
      out.push({ start: a, end: b, type: type as ConfirmableType });
    } else {
      return undefined;
    }
  }
  return out;
}

// ── service worker → offscreen document (→ engine worker) ───────────────────────────────

export type EngineRequest =
  | { readonly kind: "scan"; readonly scope: string; readonly text: string; readonly extra?: readonly WireSpan[] }
  | { readonly kind: "rekey"; readonly from: string; readonly to: string }
  | { readonly kind: "wipe"; readonly scope?: string }
  | { readonly kind: "purge" }
  | { readonly kind: "ping" }
  | { readonly kind: "originals"; readonly scope: string }
  | { readonly kind: "config"; readonly ttlMs: number }
  | { readonly kind: "suggest"; readonly text: string };

export type EngineResponse =
  | { readonly ok: true; readonly kind: "scan"; readonly sanitized: string; readonly findings: readonly WireFinding[]; readonly engineMs: number }
  | { readonly ok: true; readonly kind: "done" }
  | { readonly ok: true; readonly kind: "originals"; readonly entries: readonly (readonly [string, string])[] }
  | {
      readonly ok: true;
      readonly kind: "suggest";
      readonly available: boolean;
      readonly suggestions: readonly WireSuggestion[];
      readonly modelMs: number;
    }
  | { readonly ok: false };

/** Envelope on runtime messages meant for the offscreen document only. */
export interface OffscreenEnvelope {
  readonly target: "offscreen";
  readonly request: EngineRequest;
}

export function isOffscreenEnvelope(x: unknown): x is OffscreenEnvelope {
  return typeof x === "object" && x !== null && (x as { target?: unknown }).target === "offscreen";
}

/** offscreen document ↔ engine worker */
export interface WorkerRequest {
  readonly id: number;
  readonly request: EngineRequest;
}
export interface WorkerResponse {
  readonly id: number;
  readonly response: EngineResponse;
}

// ── popup → service worker ──────────────────────────────────────────────────────────────

/** Accepted only from the extension's own popup page. */
export type AdminRequest = { readonly kind: "wipe-all" };

export function isAdminRequest(x: unknown): x is AdminRequest {
  return typeof x === "object" && x !== null && (x as { kind?: unknown }).kind === "wipe-all";
}

/**
 * chrome.storage.session key the service worker uses to hand an "Explain with Nearside"
 * selection to the side panel (FR-TB-11). Session storage is in-memory and readable only by
 * extension contexts; the panel deletes the value as soon as it reads it.
 */
export const SELECTION_KEY = "toolboxSelection";
