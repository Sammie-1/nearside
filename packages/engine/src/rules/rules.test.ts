import { describe, expect, it } from "vitest";
import { findRe2Issues } from "../re2.js";
import { compileRule, compileRules, runRules } from "../rule-engine.js";
import { RULE_CASES } from "./__cases__/index.js";
import { BUILTIN_RULES } from "./index.js";

describe("built-in rules", () => {
  it("compile as a set (unique kebab-case IDs, known types, valid flags)", () => {
    expect(() => compileRules(BUILTIN_RULES)).not.toThrow();
  });

  it.each(BUILTIN_RULES.map((r) => [r.id, r] as const))("%s is RE2-compatible", (_id, rule) => {
    expect(findRe2Issues(rule.pattern)).toEqual([]);
  });

  it("have no orphan case tables", () => {
    const ids = new Set(BUILTIN_RULES.map((r) => r.id));
    expect(Object.keys(RULE_CASES).filter((id) => !ids.has(id))).toEqual([]);
  });
});

describe.each(BUILTIN_RULES.map((r) => [r.id, r] as const))("rule %s", (id, rule) => {
  const cases = RULE_CASES[id];
  const compiled = [compileRule(rule)];

  it("has ≥ 5 positive and ≥ 5 near-miss negative cases", () => {
    expect(cases).toBeDefined();
    expect(cases?.positives.length ?? 0).toBeGreaterThanOrEqual(5);
    expect(cases?.negatives.length ?? 0).toBeGreaterThanOrEqual(5);
  });

  it.each(cases?.positives ?? [])("flags $match", ({ text, match }) => {
    const found = runRules(text, compiled)
      .sort((a, b) => a.start - b.start)
      .map((f) => text.slice(f.start, f.end));
    expect(found).toEqual(typeof match === "string" ? [match] : match);
  });

  it.each(cases?.negatives ?? [])("ignores %s", (text) => {
    expect(runRules(text, compiled)).toEqual([]);
  });
});
