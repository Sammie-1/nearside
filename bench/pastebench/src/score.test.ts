import { describe, expect, it } from "vitest";
import type { GoldSpan, PasteDoc } from "./schema.js";
import { score } from "./score.js";
import type { Prediction } from "./score.js";

function doc(id: string, text: string, spans: GoldSpan[], split: PasteDoc["split"] = "synthetic"): PasteDoc {
  return { schemaVersion: 1, id, split, template: "t", contentKind: "log", text, spans };
}

const pred = (start: number, end: number, type: Prediction["type"], action: Prediction["action"] = "redact"): Prediction => ({
  start,
  end,
  type,
  action,
  detector: "rule:test",
});

describe("score", () => {
  const text = "pw=hunter2-fake mail=a@b.io";
  const gold: GoldSpan[] = [
    { start: 3, end: 15, type: "PASSWORD" },
    { start: 21, end: 27, type: "EMAIL" },
  ];

  it("counts strict TP/FP/FN per type and severity", () => {
    const d = doc("d1", text, gold);
    const r = score([d], () => [pred(3, 15, "PASSWORD"), pred(0, 2, "SECRET")]);
    expect(r.synthetic.strict.byType.PASSWORD).toMatchObject({ tp: 1, fp: 0, fn: 0 });
    expect(r.synthetic.strict.byType.EMAIL).toMatchObject({ tp: 0, fn: 1, recall: 0 });
    expect(r.synthetic.strict.byType.SECRET).toMatchObject({ fp: 1, precision: 0 });
    expect(r.synthetic.strict.bySeverity.critical).toMatchObject({ tp: 1, fn: 0 });
    expect(r.synthetic.strict.overall).toMatchObject({ tp: 1, fp: 1, fn: 1 });
  });

  it("partial match needs the same type and ≥ 50% overlap of the longer span", () => {
    const d = doc("d1", text, gold);
    const r = score([d], () => [pred(3, 12, "PASSWORD"), pred(21, 23, "EMAIL")]);
    expect(r.synthetic.strict.overall.tp).toBe(0);
    expect(r.synthetic.partial.byType.PASSWORD?.tp).toBe(1); // 9/12 overlap
    expect(r.synthetic.partial.byType.EMAIL?.tp).toBe(0); // 2/6 overlap
    const wrongType = score([d], () => [pred(3, 15, "SECRET")]);
    expect(wrongType.synthetic.partial.byType.PASSWORD?.tp ?? 0).toBe(0);
  });

  it("matches one prediction to at most one gold span", () => {
    const d = doc("d2", "aaaa aaaa", [
      { start: 0, end: 4, type: "SECRET" },
      { start: 5, end: 9, type: "SECRET" },
    ]);
    const r = score([d], () => [pred(0, 9, "SECRET")]);
    expect(r.synthetic.partial.overall).toMatchObject({ tp: 0, fn: 2, fp: 1 });
  });

  it("leak rate: a Critical value leaks unless redacting findings cover it entirely", () => {
    const d = doc("d1", text, gold);
    const covered = score([d], () => [pred(0, 15, "SECRET")]); // wrong type, still covered
    expect(covered.synthetic.leak).toMatchObject({ docsWithCritical: 1, docsLeaking: 0 });
    const partial = score([d], () => [pred(3, 10, "PASSWORD")]);
    expect(partial.synthetic.leak.docsLeaking).toBe(1);
    const flaggedOnly = score([d], () => [pred(3, 15, "PASSWORD", "flag")]);
    expect(flaggedOnly.synthetic.leak.docsLeaking).toBe(1);
    const noCritical = score([doc("d3", "mail=a@b.io", [{ start: 5, end: 11, type: "EMAIL" }])], () => []);
    expect(noCritical.synthetic.leak.docsWithCritical).toBe(0);
  });

  it("hard negatives: every finding is a false positive, reported per 1,000 lines", () => {
    const neg = doc("n1", "line one\nline two\n", [], "hard-negative");
    const r = score([neg], () => [pred(0, 4, "SECRET"), pred(9, 13, "IP_ADDRESS", "flag")]);
    expect(r.hardNegative).toMatchObject({
      documents: 1,
      lines: 2,
      findings: 2,
      redactedFindings: 1,
      fpPer1kLines: 1000,
      redactedFpPer1kLines: 500,
      byDetector: { "rule:test": 2 },
    });
    expect(r.synthetic.documents).toBe(0);
  });
});
