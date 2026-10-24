// Gated model pass (FR-DET-2, RQ6; PRD § Detection engine decision): runs after rules-first
// insertion and returns model findings as *suggestions* (docs/model/ner-v1.md: v1 is not
// accurate enough to redact on its own). Pipeline: rule masks → line gate → `<TYPE>` masking
// → WordPiece → 256-token line windows → model → decodeNer → back to paste offsets.
// The model itself is injected (ONNX Runtime Web in the extension), so this stays pure.

import { buildModelInput, gateLines, lineWindows, toOriginalSpan } from "./gate.js";
import type { MaskSpan } from "./gate.js";
import { argmaxLabels, decodeNer, NER_LABELS } from "./ner.js";
import type { NerType } from "./ner.js";
import type { WordPieceTokenizer } from "./tokenizer.js";

export const MODEL_DETECTOR = "model:ner-v1";
/** Window length the model was trained with (train_ner.py --max-len). */
export const MODEL_WINDOW = 256;
/** FR-INT-5: pastes this short with no rule match skip the model entirely. */
export const MIN_MODEL_CHARS = 12;

/**
 * Runs the model on one window: `ids` are [CLS] tokens… [SEP]; returns logits, row-major
 * [ids.length × NER_LABELS.length].
 */
export type ModelRunner = (ids: Int32Array) => Promise<Float32Array>;

export interface ModelSuggestion {
  readonly start: number;
  readonly end: number;
  readonly type: NerType;
}

export interface ModelPassResult {
  readonly suggestions: readonly ModelSuggestion[];
  /** Tokens sent to the model (after gating and masking). */
  readonly tokens: number;
  readonly windows: number;
}

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }): boolean =>
  a.start < b.end && b.start < a.end;

export async function runModelPass(
  text: string,
  masks: readonly MaskSpan[],
  tokenizer: WordPieceTokenizer,
  run: ModelRunner,
): Promise<ModelPassResult> {
  if (text.length < MIN_MODEL_CHARS && masks.length === 0) return { suggestions: [], tokens: 0, windows: 0 };
  const input = buildModelInput(text, gateLines(text, masks), masks);
  if (input.text === "") return { suggestions: [], tokens: 0, windows: 0 };
  const enc = tokenizer.encode(input.text);
  const windows = lineWindows(input.text, enc.starts, MODEL_WINDOW);
  const out: ModelSuggestion[] = [];
  for (const w of windows) {
    const n = w.end - w.start;
    const ids = new Int32Array(n + 2);
    ids[0] = tokenizer.clsId;
    ids.set(enc.ids.subarray(w.start, w.end), 1);
    ids[n + 1] = tokenizer.sepId;
    const logits = await run(ids);
    if (logits.length !== ids.length * NER_LABELS.length) throw new Error("model output has the wrong shape");
    // Drop the [CLS]/[SEP] rows; offsets are positions in the model input text.
    const labels = argmaxLabels(logits.subarray(NER_LABELS.length, (n + 1) * NER_LABELS.length), n);
    const spans = decodeNer(input.text, enc.starts.subarray(w.start, w.end), enc.ends.subarray(w.start, w.end), labels);
    for (const sp of spans) {
      const at = toOriginalSpan(input, sp.start, sp.end);
      if (at === undefined || masks.some((m) => overlaps(m, at)) || out.some((o) => overlaps(o, at))) continue;
      out.push({ start: at.start, end: at.end, type: sp.type });
    }
  }
  out.sort((a, b) => a.start - b.start);
  return { suggestions: out, tokens: enc.ids.length, windows: windows.length };
}
