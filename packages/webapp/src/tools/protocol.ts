// Messages between Toolbox pages and their workers. Everything stays in the page (FR-TB-1).

import type { JsonCheck, FormatResult, MatchResult } from "@nearside/toolbox";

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
  readonly source: string;
  readonly flags: string;
  readonly text: string;
  readonly replacement?: string;
}

export interface RegexResponse {
  readonly id: number;
  readonly result: MatchResult;
}
