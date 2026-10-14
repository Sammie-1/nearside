// Fail-closed fallback (NFR-11, FR-INT-4) when the engine worker errors or misses the
// deadline: rules run locally in the content script and every redacting finding becomes a
// non-restorable marker `[redacted TYPE]`.
//
// Why not `<TYPE_N>`: these values never reach the vault, so a numbered placeholder could
// collide with one the vault already holds for this conversation and later "restore" the
// wrong value. A marker the AI can read but rehydration never matches avoids that. Rules
// compile lazily on first use: the fallback is rare and must not cost every page load.

import { BUILTIN_RULES, compileRules, DEFAULT_ACTION, planRedaction } from "@nearside/engine";
import type { CompiledRule } from "@nearside/engine";

let rules: readonly CompiledRule[] | undefined;

export interface FallbackResult {
  readonly text: string;
  readonly redacted: number;
}

export function fallbackRedact(text: string): FallbackResult {
  rules ??= compileRules(BUILTIN_RULES);
  const plan = planRedaction(text, rules);
  // Placeholder-shaped literals keep their escape (FR-DET-5), as on the normal path.
  const edits = [...plan.escapes];
  for (const f of plan.findings) {
    if (DEFAULT_ACTION[f.severity] === "redact") edits.push({ start: f.start, end: f.end, text: `[redacted ${f.type}]` });
  }
  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  let out = "";
  let pos = 0;
  for (const e of edits) {
    out += text.slice(pos, e.start) + e.text;
    pos = e.end;
  }
  return { text: out + text.slice(pos), redacted: edits.length - plan.escapes.length };
}
