// Core types for the detection engine. Entity types and severities follow PRD § Detection taxonomy.

export const SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** Higher rank wins overlap resolution (FR-DET-3). */
export const SEVERITY_RANK: Readonly<Record<Severity, number>> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

/** Placeholder tags from the taxonomy table. Upper-snake, used verbatim in `<TYPE_N>`. */
export const ENTITY_TYPES = [
  "AWS_ACCESS_KEY",
  "GCP_KEY",
  "AZURE_KEY",
  "AWS_SECRET_KEY",
  "API_KEY",
  "PRIVATE_KEY",
  "PASSWORD",
  "DB_USER",
  "DB_PASSWORD",
  "JWT",
  "BEARER_TOKEN",
  "SESSION_ID",
  "SECRET",
  "EMAIL",
  "PHONE",
  "PERSON",
  "ADDRESS",
  "SSN",
  "CARD_NUMBER",
  "IBAN",
  "NATIONAL_ID",
  "HOSTNAME",
  "IP_ADDRESS",
  "INTERNAL_URL",
  "RESOURCE_ID",
  "CUSTOMER_ID",
  // Type-blind mode (threat model: placeholders reveal types).
  "REDACTED",
] as const;

export type BuiltinEntityType = (typeof ENTITY_TYPES)[number];
/** Org/user custom terms are `CUSTOM_<NAME>`. */
export type EntityType = BuiltinEntityType | `CUSTOM_${string}`;

const BUILTIN_SET: ReadonlySet<string> = new Set(ENTITY_TYPES);
const CUSTOM_TYPE = /^CUSTOM_[A-Z0-9]+(?:_[A-Z0-9]+)*$/;

export function isEntityType(value: string): value is EntityType {
  return BUILTIN_SET.has(value) || CUSTOM_TYPE.test(value);
}

/** Critical/High/Medium redact by default; Low is flagged only (PRD § Detection taxonomy). */
export type Action = "redact" | "flag";

export const DEFAULT_ACTION: Readonly<Record<Severity, Action>> = {
  critical: "redact",
  high: "redact",
  medium: "redact",
  low: "flag",
};

/** Half-open UTF-16 code-unit range `[start, end)` into the scanned text. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/** One detector hit, before placeholder assignment. Never carries the original value. */
export interface Finding extends Span {
  readonly type: EntityType;
  readonly severity: Severity;
  /** e.g. `rule:aws-access-key`. */
  readonly detector: string;
  readonly confidence: number;
  readonly subtype?: string;
}

/** A finding after policy: either replaced by `placeholder` or flagged only. */
export interface ResolvedFinding extends Finding {
  readonly action: Action;
  readonly placeholder?: string;
}

/**
 * A detection rule (FR-DET-1). `pattern` must stay in the RE2-compatible subset (see re2.ts)
 * so the rule set can move to a WASM engine without rewrites.
 */
export interface Rule {
  readonly id: string;
  readonly type: EntityType;
  readonly severity: Severity;
  readonly description: string;
  /** Regex source, RE2-compatible subset. */
  readonly pattern: string;
  /** Subset of `i`, `m`, `s`. `g` and `d` are always added by the engine. */
  readonly flags?: string;
  /** Named capture group holding the sensitive part; the whole match when omitted. */
  readonly group?: string;
  readonly confidence: number;
  readonly subtype?: string;
  /** Confirms a candidate (Luhn, mod-97, JWT header…). Receives the sensitive part only. */
  readonly validate?: (value: string) => boolean;
}
