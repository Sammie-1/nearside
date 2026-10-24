// Rules-only redaction pipeline: placeholder-literal handling (FR-DET-5), rule engine
// (FR-DET-1), overlap resolution (FR-DET-3) and placeholder replacement (FR-RH-1).
// Pure: the caller owns persistence (the vault, FR-RH-2) and passes scope state in and out.

import { overlaps, resolveOverlaps } from "./fusion.js";
import {
  ESCAPE_CHAR,
  findPlaceholderLiterals,
  formatPlaceholder,
  reservedNumbers,
} from "./placeholder.js";
import { runRules } from "./rule-engine.js";
import type { CompiledRule } from "./rule-engine.js";
import { DEFAULT_ACTION, ENTITY_TYPES, SEVERITY_RANK } from "./types.js";
import type { Finding, ResolvedFinding, Span } from "./types.js";

/**
 * Per-conversation placeholder state. `byKey` maps an opaque value key to its placeholder,
 * so the same value keeps the same placeholder. With the default `keyOf` the keys contain
 * original values: such a state must live only in extension memory or the vault.
 */
export interface ScopeState {
  readonly counters: Readonly<Record<string, number>>;
  readonly byKey: ReadonlyMap<string, string>;
}

export const EMPTY_SCOPE: ScopeState = { counters: {}, byKey: new Map() };

/** Key used to find an existing placeholder for a value. The vault passes an HMAC here. */
export type ValueKeyFn = (type: string, value: string) => string;

/**
 * The value alone: "the same original value always maps to the same placeholder" (PRD §
 * Detection taxonomy), even when detected as two types (POSTGRES_PASSWORD vs. the password
 * inside DATABASE_URL). The first occurrence's type names the placeholder, and the AI can
 * see that both places hold the same value.
 */
export const plainValueKey: ValueKeyFn = (_type, value) => value;

export interface RedactOptions {
  readonly rules: readonly CompiledRule[];
  readonly scope?: ScopeState;
  readonly keyOf?: ValueKeyFn;
  /** Spans the user marked for redaction (FR-UI-3). */
  readonly extra?: readonly ExtraSpan[];
}

export interface RedactResult {
  readonly sanitized: string;
  /** Sorted by start; offsets refer to the input text. */
  readonly findings: ResolvedFinding[];
  /** New scope state; the input state is not mutated. */
  readonly scope: ScopeState;
  /**
   * Where each finding's placeholder sits in `sanitized` (same index as `findings`);
   * undefined for flagged findings. Lets a review UI revert one finding exactly.
   */
  readonly placed: readonly (Span | undefined)[];
}

export interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/**
 * Everything `redact` decides before placeholders are assigned: literal escapes, counter
 * reservations and the final findings. Split out so the vault can compute value keys (an
 * HMAC, asynchronous in WebCrypto) between planning and assignment.
 */
export interface RedactionPlan {
  readonly text: string;
  /** Escape-char insertions for placeholder-shaped literals (FR-DET-5). */
  readonly escapes: readonly Edit[];
  /** Scope counters raised by user-text reservations (FR-RH-6). */
  readonly counters: Readonly<Record<string, number>>;
  /** Sorted by start, overlap-resolved, including propagated occurrences. */
  readonly findings: readonly Finding[];
}

/** A span the user marked for redaction in the review panel (FR-UI-3). */
export const USER_DETECTOR = "user";

/** Types a user-confirmed span may carry: their own marking (SECRET) or an accepted model suggestion. */
export const CONFIRMABLE_TYPES = ["SECRET", "PERSON", "ADDRESS"] as const;
export type ConfirmableType = (typeof CONFIRMABLE_TYPES)[number];

export interface ExtraSpan extends Span {
  /** Defaults to SECRET. */
  readonly type?: ConfirmableType;
}

export function planRedaction(
  text: string,
  rules: readonly CompiledRule[],
  scope: ScopeState = EMPTY_SCOPE,
  extra: readonly ExtraSpan[] = [],
): RedactionPlan {
  const counters: Record<string, number> = { ...scope.counters };
  const live = new Set(scope.byKey.values());

  // FR-DET-5: placeholder-shaped literals are never findings. Live placeholders of this scope
  // pass through; everything else is escaped so it cannot be confused with a real one.
  const literals = findPlaceholderLiterals(text);
  const escapes: Edit[] = [];
  for (const lit of literals) {
    const isLive = lit.escapes === 0 && live.has(text.slice(lit.start, lit.end));
    if (!isLive) escapes.push({ start: lit.start + 1, end: lit.start + 1, text: ESCAPE_CHAR });
  }

  // Reserve numbers used by user text so new placeholders never collide with it, even if
  // the AI later drops the escape char or the brackets (FR-RH-6).
  const knownTypes = new Set<string>([...ENTITY_TYPES, ...rules.map((r) => r.rule.type)]);
  for (const [type, n] of reservedNumbers(text, knownTypes)) {
    counters[type] = Math.max(counters[type] ?? 0, n);
  }

  // User-confirmed spans are High findings (SECRET unless an accepted suggestion says
  // PERSON / ADDRESS); they win overlaps by length like any other.
  const manual: Finding[] = extra
    .filter((x) => x.start >= 0 && x.end <= text.length && x.end > x.start)
    .map((x) => ({ start: x.start, end: x.end, type: x.type ?? "SECRET", severity: "high", detector: USER_DETECTOR, confidence: 1 }));
  const candidates = [...runRules(text, rules), ...manual].filter((f) => !literals.some((l) => overlaps(l, f)));
  const resolved = resolveOverlaps(candidates);
  const findings = resolveOverlaps([...resolved, ...propagate(text, resolved, literals)]);
  return { text, escapes, counters, findings };
}

/** Values that need a key from `keyOf` (redacting findings), deduplicated, in order. */
export function valuesToKey(plan: RedactionPlan): string[] {
  const out = new Set<string>();
  for (const f of plan.findings) {
    if (DEFAULT_ACTION[f.severity] === "redact") out.add(plan.text.slice(f.start, f.end));
  }
  return [...out];
}

/** Assigns placeholders (FR-RH-1) and builds the sanitized text. Pure. */
export function assignPlaceholders(
  plan: RedactionPlan,
  scope: ScopeState = EMPTY_SCOPE,
  keyOf: ValueKeyFn = plainValueKey,
): RedactResult {
  const { text } = plan;
  const counters: Record<string, number> = { ...plan.counters };
  const byKey = new Map(scope.byKey);
  const edits: Edit[] = [...plan.escapes];
  const findings: ResolvedFinding[] = [];
  const editOf: (Edit | undefined)[] = [];
  for (const f of plan.findings) {
    const action = DEFAULT_ACTION[f.severity];
    if (action === "flag") {
      findings.push({ ...f, action });
      editOf.push(undefined);
      continue;
    }
    const key = keyOf(f.type, text.slice(f.start, f.end));
    let placeholder = byKey.get(key);
    if (placeholder === undefined) {
      const n = (counters[f.type] ?? 0) + 1;
      counters[f.type] = n;
      placeholder = formatPlaceholder(f.type, n);
      byKey.set(key, placeholder);
    }
    findings.push({ ...f, action, placeholder });
    const edit = { start: f.start, end: f.end, text: placeholder };
    edits.push(edit);
    editOf.push(edit);
  }

  const { out, at } = applyEdits(text, edits);
  const placed = editOf.map((e) => {
    const start = e === undefined ? undefined : at.get(e);
    return e === undefined || start === undefined ? undefined : { start, end: start + e.text.length };
  });
  return { sanitized: out, findings, scope: { counters, byKey }, placed };
}

export function redact(text: string, options: RedactOptions): RedactResult {
  const { rules, scope = EMPTY_SCOPE, keyOf = plainValueKey, extra = [] } = options;
  return assignPlaceholders(planRedaction(text, rules, scope, extra), scope, keyOf);
}

/**
 * Shorter values (e.g. DB user "app", "admin") would also hit unrelated words and paths, so
 * they are only redacted where a rule found them. Known gap, measured by PasteBench.
 */
export const MIN_PROPAGATED_LENGTH = 6;
const WORD = /[A-Za-z0-9_]/;
const JOINER = /[.-]/;

/** True when the occurrence is glued to more of a token: `x_abc`, `npm.pkg.github.com`. */
function gluedAt(text: string, start: number, end: number): boolean {
  const before = text.charAt(start - 1);
  const after = text.charAt(end);
  return (
    WORD.test(before) ||
    WORD.test(after) ||
    (JOINER.test(before) && WORD.test(text.charAt(start - 2))) ||
    (JOINER.test(after) && WORD.test(text.charAt(end + 1)))
  );
}

/**
 * A value redacted in one place must not survive elsewhere in the same paste
 * (`POSTGRES_USER: svc_billing` next to a URI whose user was redacted). Every other
 * whole-token occurrence of a Critical or High value becomes a finding of the same type;
 * overlaps are resolved after. Medium values (internal hosts, private IPs) are found
 * wherever they occur by their own rules, and a public host redacted only because it sat
 * in a credentialed URL should not be scrubbed from every other mention.
 */
function propagate(
  text: string,
  findings: readonly Finding[],
  literals: readonly Span[],
): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (const f of findings) {
    if (SEVERITY_RANK[f.severity] < SEVERITY_RANK.high) continue;
    const value = text.slice(f.start, f.end);
    if (value.length < MIN_PROPAGATED_LENGTH || seen.has(value)) continue;
    seen.add(value);
    for (let i = text.indexOf(value); i !== -1; i = text.indexOf(value, i + 1)) {
      const span = { start: i, end: i + value.length };
      if (findings.some((g) => g.start === span.start && g.end === span.end)) continue;
      if (gluedAt(text, span.start, span.end)) continue;
      if (literals.some((l) => overlaps(l, span))) continue;
      out.push({ ...f, ...span, detector: `${f.detector}+propagated` });
    }
  }
  return out;
}

/** Applies non-overlapping edits (zero-width edits are insertions); `at` = output offset per edit. */
function applyEdits(text: string, edits: readonly Edit[]): { out: string; at: Map<Edit, number> } {
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  const at = new Map<Edit, number>();
  let out = "";
  let pos = 0;
  for (const e of sorted) {
    if (e.start < pos) throw new Error("redact: overlapping edits");
    out += text.slice(pos, e.start);
    at.set(e, out.length);
    out += e.text;
    pos = e.end;
  }
  return { out: out + text.slice(pos), at };
}
