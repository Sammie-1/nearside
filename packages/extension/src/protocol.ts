// Messages between the extension's contexts (PRD § Message contract). Paste text travels only
// inside extension messaging; originals travel back only on restore requests, never on scan.
//
//   content script ──runtime──▶ service worker ──runtime──▶ offscreen document ──▶ engine worker
//
// Content-script messages are untrusted input (a compromised renderer can forge them): the
// service worker validates their shape and derives the scope from the browser-verified
// sender URL, never from the message.

import type { Action, EntityType, Severity } from "@nearside/engine";

/** Hard cap on one paste (NFR-2 discusses > 256 KB; beyond this the paste is refused). */
export const MAX_PASTE_CHARS = 4 * 1024 * 1024;

// ── content script → service worker ─────────────────────────────────────────────────────

export type ContentRequest =
  | { readonly kind: "warm" }
  | { readonly kind: "scan"; readonly text: string };

export interface WireFinding {
  readonly start: number;
  readonly end: number;
  readonly type: EntityType;
  readonly severity: Severity;
  readonly action: Action;
  readonly placeholder?: string;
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
  if (m.kind === "scan" && typeof m.text === "string" && m.text.length <= MAX_PASTE_CHARS) {
    return { kind: "scan", text: m.text };
  }
  return undefined;
}

// ── service worker → offscreen document (→ engine worker) ───────────────────────────────

export type EngineRequest =
  | { readonly kind: "scan"; readonly scope: string; readonly text: string }
  | { readonly kind: "rekey"; readonly from: string; readonly to: string }
  | { readonly kind: "wipe"; readonly scope?: string }
  | { readonly kind: "purge" }
  | { readonly kind: "ping" };

export type EngineResponse =
  | { readonly ok: true; readonly kind: "scan"; readonly sanitized: string; readonly findings: readonly WireFinding[]; readonly engineMs: number }
  | { readonly ok: true; readonly kind: "done" }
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
