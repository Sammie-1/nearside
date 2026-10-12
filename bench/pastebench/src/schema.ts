// PasteBench document format (PRD § Evaluation and benchmarking plan). One JSON object per
// line (JSONL). Mirrors schema/document.schema.json; see LABELLING.md for span conventions.

import { isEntityType } from "@nearside/engine";
import type { BuiltinEntityType, EntityType, Severity } from "@nearside/engine";

export const SCHEMA_VERSION = 1;

export const SPLITS = ["synthetic", "hard-negative"] as const;
export type Split = (typeof SPLITS)[number];

export const CONTENT_KINDS = ["log", "code", "config", "json", "csv", "prose", "mixed"] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

/** Gold span: half-open UTF-16 range of the sensitive value only (see LABELLING.md). */
export interface GoldSpan {
  readonly start: number;
  readonly end: number;
  readonly type: EntityType;
}

export interface PasteDoc {
  readonly schemaVersion: number;
  readonly id: string;
  readonly split: Split;
  readonly template: string;
  readonly contentKind: ContentKind;
  readonly text: string;
  /** Sorted by start, non-overlapping. Empty for hard negatives. */
  readonly spans: readonly GoldSpan[];
}

/** Severity per entity type, from the PRD taxonomy table. Drives per-severity metrics. */
export const TYPE_SEVERITY: Readonly<Record<BuiltinEntityType, Severity>> = {
  AWS_ACCESS_KEY: "critical",
  GCP_KEY: "critical",
  AZURE_KEY: "critical",
  AWS_SECRET_KEY: "critical",
  API_KEY: "critical",
  PRIVATE_KEY: "critical",
  PASSWORD: "critical",
  DB_USER: "critical",
  DB_PASSWORD: "critical",
  SSN: "critical",
  CARD_NUMBER: "critical",
  IBAN: "critical",
  NATIONAL_ID: "critical",
  JWT: "high",
  BEARER_TOKEN: "high",
  SESSION_ID: "high",
  SECRET: "high",
  EMAIL: "high",
  PHONE: "high",
  PERSON: "high",
  ADDRESS: "high",
  HOSTNAME: "medium",
  IP_ADDRESS: "medium",
  INTERNAL_URL: "medium",
  CUSTOMER_ID: "medium",
  RESOURCE_ID: "low",
  REDACTED: "high",
};

export function severityOf(type: EntityType): Severity {
  return type.startsWith("CUSTOM_") ? "high" : TYPE_SEVERITY[type as BuiltinEntityType];
}

/** Problems with a document, empty when valid. Never includes span text. */
export function validateDoc(doc: PasteDoc): string[] {
  const problems: string[] = [];
  if (doc.schemaVersion !== SCHEMA_VERSION) problems.push("unknown schemaVersion");
  if (!(SPLITS as readonly string[]).includes(doc.split)) problems.push("unknown split");
  if (!(CONTENT_KINDS as readonly string[]).includes(doc.contentKind)) {
    problems.push("unknown contentKind");
  }
  if (doc.split === "hard-negative" && doc.spans.length > 0) {
    problems.push("hard negatives must have no spans");
  }
  let prevEnd = 0;
  doc.spans.forEach((s, i) => {
    if (!isEntityType(s.type)) problems.push(`span ${String(i)}: unknown type`);
    if (!(s.start >= 0 && s.end > s.start && s.end <= doc.text.length)) {
      problems.push(`span ${String(i)}: out of bounds`);
    }
    if (s.start < prevEnd) problems.push(`span ${String(i)}: overlaps or unsorted`);
    if (doc.text.slice(s.start, s.end).trim() !== doc.text.slice(s.start, s.end)) {
      problems.push(`span ${String(i)}: leading/trailing whitespace`);
    }
    prevEnd = s.end;
  });
  return problems;
}
