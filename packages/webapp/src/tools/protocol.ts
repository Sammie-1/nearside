// Messages between Toolbox pages and their workers. Everything stays in the page (FR-TB-1).

import type { JsonCheck, FormatResult, MatchResult, RegexFlavor, SqlDialect, StatementSummary } from "@nearside/toolbox";

export interface Detection {
  /** Input with every redacting finding replaced by its placeholder (rules only, no vault). */
  readonly sanitized: string;
  /** Finding counts by type, redacting findings only. */
  readonly counts: Readonly<Record<string, number>>;
  readonly spans: readonly { readonly start: number; readonly end: number; readonly type: string }[];
}

export type ToolsRequest =
  | { readonly id: number; readonly kind: "detect"; readonly text: string }
  | { readonly id: number; readonly kind: "json"; readonly text: string; readonly indent: number | "\t" };

export type ToolsResponse =
  | { readonly id: number; readonly kind: "detect"; readonly result: Detection }
  | { readonly id: number; readonly kind: "json"; readonly check: JsonCheck; readonly formatted: FormatResult }
  | { readonly id: number; readonly kind: "error" };

export interface RegexRequest {
  readonly id: number;
  readonly flavor: RegexFlavor;
  readonly source: string;
  readonly flags: string;
  readonly text: string;
  readonly replacement?: string;
}

export interface RegexResponse {
  readonly id: number;
  readonly result: MatchResult;
  /** Flavour notes (emulation limits, guarantees). */
  readonly notes: readonly string[];
  /** The pattern in JavaScript syntax for the explanation, when the flavour allows it. */
  readonly explainSource?: string;
}

export interface SqlRequest {
  readonly id: number;
  readonly sql: string;
  /** "auto" guesses the dialect from the syntax. */
  readonly dialect: SqlDialect | "auto";
}

export type SqlResponse =
  | {
      readonly id: number;
      readonly dialect: SqlDialect;
      readonly formatted: string;
      readonly parse:
        | { readonly ok: true; readonly statements: readonly StatementSummary[] }
        | { readonly ok: false; readonly error: string; readonly line?: number; readonly column?: number };
    }
  | { readonly id: number; readonly failed: true };
