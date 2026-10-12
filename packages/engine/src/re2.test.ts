import { describe, expect, it } from "vitest";
import { findRe2Issues } from "./re2.js";

describe("findRe2Issues", () => {
  it.each([
    "\\b(?:AKIA|ASIA)[A-Z2-7]{16}\\b",
    "password=(?<secret>[^\\s]+)",
    "[(?=)]+", // lookahead syntax inside a class is literal
    "\\(?=", // escaped paren
    "a\\\\1", // escaped backslash then a literal 1
    "\\0",
  ])("accepts %s", (source) => {
    expect(findRe2Issues(source)).toEqual([]);
  });

  it.each([
    ["(a)\\1", "backreference"],
    ["(?<n>a)\\k<n>", "named backreference"],
    ["a(?=b)", "lookahead"],
    ["a(?!b)", "lookahead"],
    ["(?<=a)b", "lookbehind"],
    ["(?<!a)b", "lookbehind"],
    ["[]a]", "[] / [^]"],
    ["[^]", "[] / [^]"],
  ])("rejects %s (%s)", (source, kind) => {
    const issues = findRe2Issues(source);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0]?.message).toContain(kind);
  });
});
