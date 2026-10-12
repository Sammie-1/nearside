// Span-level scoring (PRD § Metrics): precision / recall / F1 per type and per severity,
// strict (exact span + type) and partial (same type, overlap ≥ 50% of the longer span);
// leak rate on Critical values; false positives per 1,000 clean lines.

import type { Action, EntityType, Severity } from "@nearside/engine";
import { SEVERITIES } from "@nearside/engine";
import type { PasteDoc } from "./schema.js";
import { severityOf } from "./schema.js";

export interface Prediction {
  readonly start: number;
  readonly end: number;
  readonly type: EntityType;
  readonly action: Action;
  readonly detector: string;
}

export interface Prf {
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
  f1: number;
}

export interface MatchReport {
  overall: Prf;
  byType: Record<string, Prf>;
  bySeverity: Record<Severity, Prf>;
}

export interface ErrorSample {
  readonly docId: string;
  readonly template: string;
  readonly kind: "fn" | "fp";
  readonly type: EntityType;
  readonly detector?: string;
  /** Synthetic text only: PasteBench values are generated fakes. */
  readonly text: string;
}

export interface ScoreReport {
  synthetic: {
    documents: number;
    strict: MatchReport;
    partial: MatchReport;
    leak: { docsWithCritical: number; docsLeaking: number; rate: number };
  };
  hardNegative: {
    documents: number;
    lines: number;
    findings: number;
    redactedFindings: number;
    fpPer1kLines: number;
    redactedFpPer1kLines: number;
    byDetector: Record<string, number>;
  };
  errors: ErrorSample[];
}

type Mode = "strict" | "partial";

const overlapLen = (a: { start: number; end: number }, b: { start: number; end: number }): number =>
  Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

function matches(mode: Mode, g: { start: number; end: number }, p: Prediction): boolean {
  if (mode === "strict") return g.start === p.start && g.end === p.end;
  const longest = Math.max(g.end - g.start, p.end - p.start);
  return overlapLen(g, p) / longest >= 0.5;
}

const emptyPrf = (): Prf => ({ tp: 0, fp: 0, fn: 0, precision: 0, recall: 0, f1: 0 });

function finish(c: Prf): Prf {
  // Undefined ratios (no predictions / no gold) are reported as 1: nothing was wrong.
  c.precision = c.tp + c.fp === 0 ? 1 : c.tp / (c.tp + c.fp);
  c.recall = c.tp + c.fn === 0 ? 1 : c.tp / (c.tp + c.fn);
  c.f1 = c.precision + c.recall === 0 ? 0 : (2 * c.precision * c.recall) / (c.precision + c.recall);
  return c;
}

function newReport(): MatchReport {
  return {
    overall: emptyPrf(),
    byType: {},
    bySeverity: Object.fromEntries(SEVERITIES.map((s) => [s, emptyPrf()])) as Record<Severity, Prf>,
  };
}

function bump(r: MatchReport, type: EntityType, field: "tp" | "fp" | "fn"): void {
  r.overall[field]++;
  (r.byType[type] ??= emptyPrf())[field]++;
  r.bySeverity[severityOf(type)][field]++;
}

/** One-to-one matching of gold spans to same-type predictions; records into `report`. */
function matchDoc(
  mode: Mode,
  doc: PasteDoc,
  preds: readonly Prediction[],
  report: MatchReport,
  errors: ErrorSample[] | undefined,
): void {
  const used = new Set<number>();
  for (const g of doc.spans) {
    let best = -1;
    let bestOverlap = 0;
    preds.forEach((p, i) => {
      if (used.has(i) || p.type !== g.type || !matches(mode, g, p)) return;
      const o = overlapLen(g, p);
      if (o > bestOverlap) [best, bestOverlap] = [i, o];
    });
    if (best >= 0) {
      used.add(best);
      bump(report, g.type, "tp");
    } else {
      bump(report, g.type, "fn");
      errors?.push({ docId: doc.id, template: doc.template, kind: "fn", type: g.type, text: doc.text.slice(g.start, g.end) });
    }
  }
  preds.forEach((p, i) => {
    if (used.has(i)) return;
    bump(report, p.type, "fp");
    errors?.push({
      docId: doc.id,
      template: doc.template,
      kind: "fp",
      type: p.type,
      detector: p.detector,
      text: doc.text.slice(p.start, p.end),
    });
  });
}

/** A Critical gold value leaks unless redacting findings cover every one of its characters. */
function leaks(doc: PasteDoc, preds: readonly Prediction[]): boolean | undefined {
  const critical = doc.spans.filter((s) => severityOf(s.type) === "critical");
  if (critical.length === 0) return undefined;
  const redacted = preds.filter((p) => p.action === "redact");
  return critical.some((g) => {
    for (let i = g.start; i < g.end; i++) {
      if (!redacted.some((p) => p.start <= i && i < p.end)) return true;
    }
    return false;
  });
}

const lineCount = (text: string): number => text.replace(/\n$/, "").split("\n").length;

export function score(
  docs: readonly PasteDoc[],
  predict: (doc: PasteDoc) => readonly Prediction[],
): ScoreReport {
  const strict = newReport();
  const partial = newReport();
  const errors: ErrorSample[] = [];
  let synDocs = 0;
  let withCritical = 0;
  let leaking = 0;
  const neg = { documents: 0, lines: 0, findings: 0, redactedFindings: 0 };
  const byDetector: Record<string, number> = {};

  for (const doc of docs) {
    const preds = predict(doc);
    if (doc.split === "hard-negative") {
      neg.documents++;
      neg.lines += lineCount(doc.text);
      for (const p of preds) {
        neg.findings++;
        if (p.action === "redact") neg.redactedFindings++;
        byDetector[p.detector] = (byDetector[p.detector] ?? 0) + 1;
        errors.push({ docId: doc.id, template: doc.template, kind: "fp", type: p.type, detector: p.detector, text: doc.text.slice(p.start, p.end) });
      }
      continue;
    }
    synDocs++;
    matchDoc("strict", doc, preds, strict, errors);
    matchDoc("partial", doc, preds, partial, undefined);
    const leak = leaks(doc, preds);
    if (leak !== undefined) {
      withCritical++;
      if (leak) leaking++;
    }
  }

  for (const r of [strict, partial]) {
    finish(r.overall);
    Object.values(r.byType).forEach(finish);
    Object.values(r.bySeverity).forEach(finish);
  }
  const per1k = (n: number): number => (neg.lines === 0 ? 0 : (n / neg.lines) * 1000);
  return {
    synthetic: {
      documents: synDocs,
      strict,
      partial,
      leak: { docsWithCritical: withCritical, docsLeaking: leaking, rate: withCritical === 0 ? 0 : leaking / withCritical },
    },
    hardNegative: {
      ...neg,
      fpPer1kLines: per1k(neg.findings),
      redactedFpPer1kLines: per1k(neg.redactedFindings),
      byDetector,
    },
    errors,
  };
}
