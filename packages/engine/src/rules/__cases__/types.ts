// Test-only case tables for built-in rules (excluded from the build).
// CLAUDE.md: every rule needs ≥ 5 positives and ≥ 5 near-miss negatives.
// All values are generated fakes; never paste a real credential here.

export interface PositiveCase {
  readonly text: string;
  /** The exact substring(s) the rule must flag, in text order. */
  readonly match: string | readonly string[];
}

export interface RuleCases {
  readonly positives: readonly PositiveCase[];
  /** Texts on which the rule must produce no finding. */
  readonly negatives: readonly string[];
}
