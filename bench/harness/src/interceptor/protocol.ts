// Messages between the page-side interceptor and the scan worker. Mirrors the PRD message
// contract (§ System architecture) in reduced form; originals never travel back to the page.

import type { Action, EntityType } from "@nearside/engine";

export type ToWorker =
  | { readonly type: "config"; readonly fail: boolean }
  | { readonly type: "reset" }
  | { readonly type: "scan"; readonly requestId: number; readonly text: string };

export interface WireFinding {
  readonly start: number;
  readonly end: number;
  readonly type: EntityType;
  readonly action: Action;
  readonly placeholder?: string;
}

export type FromWorker =
  | {
      readonly type: "result";
      readonly requestId: number;
      readonly ok: true;
      readonly sanitized: string;
      readonly findings: readonly WireFinding[];
      readonly engineMs: number;
    }
  | { readonly type: "result"; readonly requestId: number; readonly ok: false };

export type InsertStrategy = "setRangeText" | "execCommand" | "synthetic-paste" | "beforeinput";
export const INSERT_STRATEGIES: readonly InsertStrategy[] = [
  "setRangeText",
  "execCommand",
  "synthetic-paste",
  "beforeinput",
];
