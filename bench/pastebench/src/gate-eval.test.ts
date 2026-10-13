import { describe, expect, it } from "vitest";
import { compose, evaluateGate, interleave } from "./gate-eval.js";
import type { PasteDoc } from "./schema.js";
import { SCHEMA_VERSION } from "./schema.js";

const doc = (id: string, text: string, spans: PasteDoc["spans"] = []): PasteDoc => ({
  schemaVersion: SCHEMA_VERSION,
  id,
  split: "synthetic",
  template: "t",
  contentKind: "mixed",
  text,
  spans,
});

describe("evaluateGate (RQ6)", () => {
  const text = "x=1\ncall Ann Lee today\nkey=zz-secret-zz\n";
  const ann = text.indexOf("Ann Lee");
  const key = text.indexOf("zz-secret-zz");
  const d = doc("a", text, [
    { start: ann, end: ann + 7, type: "PERSON" },
    { start: key, end: key + 12, type: "API_KEY" },
  ]);
  const masks = [{ start: key, end: key + 12, type: "API_KEY" as const }];

  it("counts only spans without a rule finding as model-needed, and their reach", () => {
    const r = evaluateGate([d], () => masks);
    expect(r.modelNeeded.overall).toEqual({ total: 1, reached: 1, recall: 1 });
    expect(r.modelNeeded.byType.API_KEY).toBeUndefined();
    expect(r.input.gatedLines).toBe(1);
    expect(r.input.lines).toBe(3);
    expect(r.keptShare).toBeCloseTo("call Ann Lee today".length / text.length);
  });

  it("uses the token counter when given", () => {
    const words = (t: string): number => t.split(/\s+/).filter(Boolean).length;
    const r = evaluateGate([d], () => masks, words);
    expect(r.input.tokens).toBe(6);
    expect(r.input.modelTokens).toBe(4);
  });

  it("reports a hidden span as unreached", () => {
    const hidden = doc("b", "id=42 ann\n", [{ start: 6, end: 9, type: "PERSON" }]);
    expect(evaluateGate([hidden], () => []).modelNeeded.overall.recall).toBe(0);
  });
});

describe("compose / interleave", () => {
  it("builds a paste of exactly the requested size with shifted spans that fit", () => {
    const a = doc("a", "hi Bo", [{ start: 3, end: 5, type: "PERSON" }]);
    const p = compose([a], 14, "c");
    expect(p.text).toBe("hi Bo\nhi Bo\nhi");
    expect(p.spans).toEqual([
      { start: 3, end: 5, type: "PERSON" },
      { start: 9, end: 11, type: "PERSON" },
    ]);
  });

  it("interleaves two lists", () => {
    expect(interleave(["a", "b", "c"], ["x", "y"])).toEqual(["a", "x", "b", "y"]);
  });
});
