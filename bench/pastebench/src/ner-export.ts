// NER training/evaluation data for model v1 (FR-DET-2, RQ6). Each record is exactly what the
// model sees at runtime: the paste after the rules, the line gate and `<TYPE>` masking
// (packages/engine gate.ts), with gold model-type spans mapped into that text. Producing it
// here, with the engine itself, keeps training and inference preprocessing identical.

import { buildModelInput, gateLines } from "@nearside/engine";
import type { MaskSpan, ModelInput } from "@nearside/engine";
import type { PasteDoc } from "./schema.js";

/** Types the model learns in v1: what rules cannot see and PasteBench labels. */
export const MODEL_TYPES = ["PERSON", "ADDRESS"] as const;
const MODEL_TYPE_SET: ReadonlySet<string> = new Set(MODEL_TYPES);

/**
 * Hard-negative templates left out of training: they contain names PasteBench does not label
 * (git authors), so as negatives they would teach the model to ignore real names.
 */
export const EXCLUDED_NEGATIVE_TEMPLATES: ReadonlySet<string> = new Set(["git-log"]);

export interface NerSpan {
  readonly start: number;
  readonly end: number;
  readonly type: string;
}

export interface NerRecord {
  readonly id: string;
  readonly split: PasteDoc["split"];
  readonly template: string;
  /** Model input: gated lines joined by "\n", rule findings masked as `<TYPE>`. */
  readonly text: string;
  readonly spans: readonly NerSpan[];
  /** Lines in the original paste (for false positives per 1,000 lines). */
  readonly lines: number;
}

export interface ExportStats {
  readonly records: number;
  readonly spans: number;
  /** Gold model-type spans the gate or a mask hid from the model (not exportable). */
  readonly unreachable: number;
}

/** Original span → model-input span, if it lies inside one unmasked piece. */
function toInput(input: ModelInput, start: number, end: number): { start: number; end: number } | undefined {
  for (const p of input.pieces) {
    if (!p.masked && p.origStart <= start && end <= p.origEnd) {
      return { start: p.inStart + start - p.origStart, end: p.inStart + end - p.origStart };
    }
  }
  return undefined;
}

export function toNerRecords(
  docs: readonly PasteDoc[],
  masksOf: (doc: PasteDoc) => readonly MaskSpan[],
  options: { readonly forTraining: boolean },
): { records: NerRecord[]; stats: ExportStats } {
  const records: NerRecord[] = [];
  let spans = 0;
  let unreachable = 0;
  for (const doc of docs) {
    if (options.forTraining && doc.split === "hard-negative" && EXCLUDED_NEGATIVE_TEMPLATES.has(doc.template)) continue;
    const masks = masksOf(doc);
    const input = buildModelInput(doc.text, gateLines(doc.text, masks), masks);
    const out: NerSpan[] = [];
    for (const g of doc.spans) {
      if (!MODEL_TYPE_SET.has(g.type)) continue;
      const at = toInput(input, g.start, g.end);
      if (at === undefined) {
        unreachable++;
        continue;
      }
      out.push({ ...at, type: g.type });
    }
    spans += out.length;
    // Evaluation keeps empty inputs so false positives per 1,000 lines use every line.
    if (input.text === "" && options.forTraining) continue;
    records.push({
      id: doc.id,
      split: doc.split,
      template: doc.template,
      text: input.text,
      spans: out,
      lines: doc.text.replace(/\n$/, "").split("\n").length,
    });
  }
  return { records, stats: { records: records.length, spans, unreachable } };
}
