// Overlap resolution from the v1 fusion policy (FR-DET-3, PRD § Fusion policy):
// higher severity wins; ties go to the longer span. Remaining ties keep the earlier span,
// then the earlier detector, so output is deterministic.
// Model/entropy thresholds and allowlists join this module when those detectors land.

import { SEVERITY_RANK } from "./types.js";
import type { Finding, Span } from "./types.js";

export function overlaps(a: Span, b: Span): boolean {
  return a.start < b.end && b.start < a.end;
}

export function resolveOverlaps<T extends Finding>(findings: readonly T[]): T[] {
  const ranked = findings
    .map((f, order) => ({ f, order }))
    .sort(
      (a, b) =>
        SEVERITY_RANK[b.f.severity] - SEVERITY_RANK[a.f.severity] ||
        b.f.end - b.f.start - (a.f.end - a.f.start) ||
        a.f.start - b.f.start ||
        a.order - b.order,
    );
  const kept: T[] = [];
  for (const { f } of ranked) {
    if (!kept.some((k) => overlaps(k, f))) kept.push(f);
  }
  return kept.sort((a, b) => a.start - b.start);
}
