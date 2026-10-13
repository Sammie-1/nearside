// RQ6 experiment: how much model input does the gate (packages/engine/src/gate.ts) remove,
// and which spans the model would have needed does it hide? A gold span "needs the model"
// when no rule finding overlaps it; it is reachable when it lies wholly inside a gated line
// and outside every mask. Never reports span text.

import { buildModelInput, gateLines } from "@nearside/engine";
import type { MaskSpan } from "@nearside/engine";
import type { PasteDoc } from "./schema.js";

export interface GateDocStats {
  readonly chars: number;
  readonly modelChars: number;
  readonly tokens?: number;
  readonly modelTokens?: number;
  readonly lines: number;
  readonly gatedLines: number;
}

export interface Reach {
  total: number;
  reached: number;
  recall: number;
}

export interface GateReport {
  readonly documents: number;
  /** Totals over the documents. */
  readonly input: GateDocStats;
  /** modelTokens / tokens (chars when no tokenizer). */
  readonly keptShare: number;
  /** Gold spans with no overlapping rule finding: what only the model can catch. */
  readonly modelNeeded: { overall: Reach; byType: Record<string, Reach> };
  /** Lines sent to the model, by gate reason. */
  readonly byReason: Record<string, number>;
}

/** Counts tokens of a string (the model's WordPiece tokenizer), or undefined if unavailable. */
export type TokenCounter = (text: string) => number;

const overlap = (a: { start: number; end: number }, b: { start: number; end: number }): boolean =>
  a.start < b.end && b.start < a.end;

const lineCount = (text: string): number => text.replace(/\n$/, "").split("\n").length;

function finish(r: Reach): Reach {
  r.recall = r.total === 0 ? 1 : r.reached / r.total;
  return r;
}

export function evaluateGate(
  docs: readonly PasteDoc[],
  rulesOf: (doc: PasteDoc) => readonly MaskSpan[],
  countTokens?: TokenCounter,
): GateReport {
  let chars = 0;
  let modelChars = 0;
  let tokens = 0;
  let modelTokens = 0;
  let lines = 0;
  let gated = 0;
  const overall: Reach = { total: 0, reached: 0, recall: 0 };
  const byType: Record<string, Reach> = {};
  const byReason: Record<string, number> = {};

  for (const doc of docs) {
    const masks = rulesOf(doc);
    const gl = gateLines(doc.text, masks);
    const input = buildModelInput(doc.text, gl, masks);
    chars += doc.text.length;
    modelChars += input.text.length;
    if (countTokens) {
      tokens += countTokens(doc.text);
      modelTokens += input.text.length === 0 ? 0 : countTokens(input.text);
    }
    lines += lineCount(doc.text);
    gated += gl.length;
    for (const l of gl) byReason[l.reason] = (byReason[l.reason] ?? 0) + 1;

    for (const g of doc.spans) {
      if (masks.some((m) => overlap(m, g))) continue;
      const r = (byType[g.type] ??= { total: 0, reached: 0, recall: 0 });
      r.total++;
      overall.total++;
      if (gl.some((l) => l.start <= g.start && g.end <= l.end)) {
        r.reached++;
        overall.reached++;
      }
    }
  }
  finish(overall);
  Object.values(byType).forEach(finish);
  const input: GateDocStats = {
    chars,
    modelChars,
    lines,
    gatedLines: gated,
    ...(countTokens ? { tokens, modelTokens } : {}),
  };
  const keptShare = countTokens ? modelTokens / Math.max(1, tokens) : modelChars / Math.max(1, chars);
  return { documents: docs.length, input, keptShare, modelNeeded: { overall, byType }, byReason };
}

/**
 * Concatenates documents (cycling, "\n"-separated) into one paste of exactly `bytes` UTF-16
 * units, keeping the gold spans that fit. Used for the 8 KB Gate 1 measurements.
 */
export function compose(docs: readonly PasteDoc[], bytes: number, id: string): PasteDoc {
  if (docs.length === 0) throw new Error("compose: no documents");
  let text = "";
  const spans: PasteDoc["spans"][number][] = [];
  for (let i = 0; text.length < bytes; i++) {
    const d = docs[i % docs.length] as PasteDoc;
    const offset = text.length;
    for (const s of d.spans) spans.push({ start: s.start + offset, end: s.end + offset, type: s.type });
    text += `${d.text}\n`;
  }
  text = text.slice(0, bytes);
  const first = docs[0] as PasteDoc;
  return {
    schemaVersion: first.schemaVersion,
    id,
    split: first.split,
    template: "composite",
    contentKind: "mixed",
    text,
    spans: spans.filter((s) => s.end <= bytes),
  };
}

/** Alternates documents from two lists: a, b, a, b, … (stops at the shorter one). */
export function interleave<T>(a: readonly T[], b: readonly T[]): T[] {
  const n = Math.min(a.length, b.length);
  return Array.from({ length: 2 * n }, (_, i) => (i % 2 === 0 ? a[i >> 1] : b[i >> 1]) as T);
}
