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
import { DEFAULT_ACTION, ENTITY_TYPES } from "./types.js";
import type { ResolvedFinding } from "./types.js";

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

export const plainValueKey: ValueKeyFn = (type, value) => `${type}\u0000${value}`;

export interface RedactOptions {
  readonly rules: readonly CompiledRule[];
  readonly scope?: ScopeState;
  readonly keyOf?: ValueKeyFn;
}

export interface RedactResult {
  readonly sanitized: string;
  /** Sorted by start; offsets refer to the input text. */
  readonly findings: ResolvedFinding[];
  /** New scope state; the input state is not mutated. */
  readonly scope: ScopeState;
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export function redact(text: string, options: RedactOptions): RedactResult {
  const { rules, scope = EMPTY_SCOPE, keyOf = plainValueKey } = options;
  const counters: Record<string, number> = { ...scope.counters };
  const byKey = new Map(scope.byKey);
  const live = new Set(byKey.values());

  // FR-DET-5: placeholder-shaped literals are never findings. Live placeholders of this scope
  // pass through; everything else is escaped so it cannot be confused with a real one.
  const literals = findPlaceholderLiterals(text);
  const edits: Edit[] = [];
  for (const lit of literals) {
    const isLive = lit.escapes === 0 && live.has(text.slice(lit.start, lit.end));
    if (!isLive) edits.push({ start: lit.start + 1, end: lit.start + 1, text: ESCAPE_CHAR });
  }

  // Reserve numbers used by user text so new placeholders never collide with it, even if
  // the AI later drops the escape char or the brackets (FR-RH-6).
  const knownTypes = new Set<string>([...ENTITY_TYPES, ...rules.map((r) => r.rule.type)]);
  for (const [type, n] of reservedNumbers(text, knownTypes)) {
    counters[type] = Math.max(counters[type] ?? 0, n);
  }

  const candidates = runRules(text, rules).filter((f) => !literals.some((l) => overlaps(l, f)));

  const findings: ResolvedFinding[] = [];
  for (const f of resolveOverlaps(candidates)) {
    const action = DEFAULT_ACTION[f.severity];
    if (action === "flag") {
      findings.push({ ...f, action });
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
    edits.push({ start: f.start, end: f.end, text: placeholder });
  }

  return { sanitized: applyEdits(text, edits), findings, scope: { counters, byKey } };
}

/** Applies non-overlapping edits; zero-width edits are insertions. */
function applyEdits(text: string, edits: readonly Edit[]): string {
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  let out = "";
  let pos = 0;
  for (const e of sorted) {
    if (e.start < pos) throw new Error("redact: overlapping edits");
    out += text.slice(pos, e.start) + e.text;
    pos = e.end;
  }
  return out + text.slice(pos);
}
