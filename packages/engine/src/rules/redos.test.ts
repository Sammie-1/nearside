import { describe, expect, it } from "vitest";
import { compileRules, runRules } from "../rule-engine.js";
import { B64, fake } from "./__cases__/fake.js";
import { BUILTIN_RULES } from "./index.js";

// Guards against super-linear backtracking (V8 is a backtracking engine; RE2 is not yet in
// the loop). Inputs are 64 KB, the PRD's large-paste size. The bound is deliberately loose:
// this catches quadratic blow-ups (seconds to minutes), not latency regressions, which
// belong to the benchmark harness.
const SIZE = 64 * 1024;
const LIMIT_MS = 1500;

const repeat = (unit: string): string => unit.repeat(Math.ceil(SIZE / unit.length)).slice(0, SIZE);

const INPUTS: Readonly<Record<string, string>> = {
  "letters": repeat("a"),
  "base64 blob": `data:image/png;base64,${fake(SIZE, B64, 1)}`,
  "snake_case run": repeat("a_"),
  "dotted run": repeat("a."),
  "dashed run": repeat("a-"),
  "digits": repeat("1"),
  "digit groups": repeat("1234 "),
  "at signs": repeat("a@"),
  "colons": repeat("f:"),
  "key=value run": repeat("token="),
  "quotes": repeat('password="'),
  "pem header, no end": `-----BEGIN PRIVATE KEY-----\n${repeat("A")}`,
  "url-ish": repeat("postgres://a:"),
  "flags": repeat("--a-"),
};

const rules = compileRules(BUILTIN_RULES);

describe("rules on 64 KB pathological input", () => {
  it.each(Object.entries(INPUTS))("%s finishes in linear-ish time", (_name, text) => {
    const t0 = Date.now();
    runRules(text, rules);
    expect(Date.now() - t0).toBeLessThan(LIMIT_MS);
  });
});
