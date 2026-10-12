import { describe, expect, it } from "vitest";
import { compileRule, compileRules, RuleCompileError, runRules } from "./rule-engine.js";
import type { Rule } from "./types.js";

const base: Rule = {
  id: "test-password",
  type: "PASSWORD",
  severity: "critical",
  description: "test",
  pattern: "password=(?<secret>[^\\s]+)",
  group: "secret",
  confidence: 0.9,
};

describe("compileRule", () => {
  it.each<[string, Partial<Rule>]>([
    ["non-kebab id", { id: "Bad_ID" }],
    ["unknown type", { type: "NOT_A_TYPE" as Rule["type"] }],
    ["zero confidence", { confidence: 0 }],
    ["confidence above 1", { confidence: 1.5 }],
    ["disallowed flag", { flags: "g" }],
    ["lookbehind", { pattern: "(?<=password=)(?<secret>\\S+)" }],
    ["invalid regex", { pattern: "(?<secret>" }],
    ["missing named group", { group: "nope" }],
  ])("rejects %s", (_name, patch) => {
    expect(() => compileRule({ ...base, ...patch })).toThrow(RuleCompileError);
  });

  it("accepts custom types", () => {
    expect(() => compileRule({ ...base, type: "CUSTOM_EMPLOYEE_ID" })).not.toThrow();
  });

  it("rejects duplicate IDs in a set", () => {
    expect(() => compileRules([base, base])).toThrow(/duplicate id/);
  });
});

describe("runRules (FR-DET-1)", () => {
  it("emits the named group's span with rule metadata", () => {
    const text = "user=dev password=hunter2-fake next";
    const [f, ...rest] = runRules(text, [compileRule({ ...base, subtype: "cli" })]);
    expect(rest).toEqual([]);
    expect(f).toEqual({
      start: 18,
      end: 30,
      type: "PASSWORD",
      severity: "critical",
      detector: "rule:test-password",
      confidence: 0.9,
      subtype: "cli",
    });
    expect(text.slice(f?.start, f?.end)).toBe("hunter2-fake");
  });

  it("uses the whole match without a group and finds every occurrence", () => {
    const rule = compileRule({
      id: "test-fake",
      type: "SECRET",
      severity: "high",
      description: "test",
      pattern: "\\bfake-[0-9]+\\b",
      confidence: 0.5,
    });
    const text = "fake-1 x fake-22 y notfake-3";
    expect(runRules(text, [rule]).map((f) => text.slice(f.start, f.end))).toEqual([
      "fake-1",
      "fake-22",
    ]);
  });

  it("drops candidates the validator rejects", () => {
    const rule = compileRule({ ...base, validate: (v) => v !== "skip" });
    expect(runRules("password=skip password=keep", [rule])).toHaveLength(1);
  });

  it("is reusable: repeated runs give identical results", () => {
    const rule = compileRule(base);
    const text = "password=a password=b";
    expect(runRules(text, [rule])).toEqual(runRules(text, [rule]));
  });
});
