import { describe, expect, it } from "vitest";
import { checkRedos, explainRegex, findMatches, parseRegex } from "./regex.js";
import type { Node } from "./regex.js";

const ast = (source: string): Node => {
  const r = parseRegex(source);
  if (!r.ok) throw new Error(r.error);
  return r.ast;
};
const explain = (source: string): string[] => explainRegex(ast(source)).map((l) => `${"  ".repeat(l.depth)}${l.text}`);

describe("parseRegex", () => {
  it("counts capture groups including named ones", () => {
    const r = parseRegex("(?<year>\\d{4})-(\\d{2})(?:-(\\d{2}))?");
    expect(r.ok && r.groups).toBe(3);
  });

  it.each([
    ["(abc", /unterminated group/, 0],
    ["abc)", /unmatched/, 3],
    ["[a-z", /unterminated character class/, 0],
    ["*a", /nothing to repeat/, 0],
    ["a**", /nothing to repeat/, 2],
    ["a{3,1}", /out of order/, 1],
    ["(?<1x>a)", /group name/, 1],
    ["abc\\", /end of pattern/, 3],
  ])("rejects %j", (source, msg, offset) => {
    const r = parseRegex(source);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toMatch(msg);
      expect(r.offset).toBe(offset);
    }
  });

  it("parses every construct the explainer covers without error", () => {
    for (const s of ["^\\bfoo\\B$", "a|b|c", "(?=x)(?!y)(?<=z)(?<!w)", "\\p{Lu}\\u00e9\\x41\\k<n>(?<n>a)\\1", "[^\\]a-z]+?", "a{2}b{2,}c{1,3}?", ".\\s\\S\\w\\W\\d\\D"]) {
      expect(parseRegex(s).ok).toBe(true);
    }
  });
});

describe("explainRegex (one line per node: model grounding, FR-TB-9)", () => {
  it("explains an ISO date pattern", () => {
    expect(explain("^(?<year>\\d{4})-(\\d{2})$")).toEqual([
      "the start of the input (or line, with the m flag)",
      'capture group "year" (1):',
      "  exactly 4 times:",
      "    a digit (0–9)",
      'the character "-"',
      "capture group 2:",
      "  exactly 2 times:",
      "    a digit (0–9)",
      "the end of the input (or line, with the m flag)",
    ]);
  });

  it("explains alternation, lazy quantifiers, lookarounds and classes", () => {
    expect(explain("(?:cat|dog)s?")).toEqual([
      "group (not captured):",
      "  one of 2 alternatives:",
      "    alternative 1:",
      '      the character "c"',
      '      the character "a"',
      '      the character "t"',
      "    alternative 2:",
      '      the character "d"',
      '      the character "o"',
      '      the character "g"',
      "optionally:",
      '  the character "s"',
    ]);
    expect(explain("[^0-9]+?(?!x)")).toEqual([
      "one or more times (as few as possible):",
      "  any character not in the set [^0-9]",
      "not followed by:",
      '  the character "x"',
    ]);
  });

  it("covers every node with at least one line", () => {
    const source = "^a(b|c)*\\d+(?=e)[f-h]\\1$";
    const lines = explainRegex(ast(source));
    expect(lines.length).toBeGreaterThanOrEqual(10);
    for (const l of lines) expect(l.text).not.toBe("");
  });
});

describe("checkRedos (static)", () => {
  it.each([
    ["(a+)+", "high", /Nested quantifier/],
    ["(\\w*)*$", "high", /Nested quantifier/],
    ["(\\w|\\d)+x", "high", /alternation/],
    ["(a|a)*", "high", /alternation/],
    ["\\d+\\d+x", "medium", /Adjacent/],
    ["^.*.*=$", "medium", /Adjacent/],
  ])("flags %j", (source, severity, msg) => {
    const w = checkRedos(ast(source));
    expect(w.length).toBeGreaterThan(0);
    expect(w[0]?.severity).toBe(severity);
    expect(w[0]?.message).toMatch(msg);
  });

  it.each(["^\\d{4}-\\d{2}-\\d{2}$", "[a-z]+@[a-z]+\\.com", "(cat|dog)+", "^[^@]+@[^@]+$", "a+b+"])(
    "does not flag %j",
    (source) => {
      expect(checkRedos(ast(source))).toEqual([]);
    },
  );
});

describe("findMatches", () => {
  it("lists matches with numbered and named groups", () => {
    const r = findMatches("(?<k>\\w+)=(\\d+)", "", "a=1, bb=22, c=x");
    expect(r.ok && r.matches).toEqual([
      { index: 0, end: 3, text: "a=1", groups: ["a", "1"], named: { k: "a" } },
      { index: 5, end: 10, text: "bb=22", groups: ["bb", "22"], named: { k: "bb" } },
    ]);
  });

  it("previews a substitution (all matches with g, the first without)", () => {
    expect(findMatches("(\\w+)@", "g", "ann@ bob@", 10, "<$1>")).toMatchObject({ replaced: "<ann> <bob>" });
    expect(findMatches("(\\w+)@", "", "ann@ bob@", 10, "<$1>")).toMatchObject({ replaced: "<ann> bob@" });
  });

  it("truncates at the limit and handles empty matches", () => {
    const r = findMatches("a*", "", "bbb", 2);
    expect(r.ok && r.truncated).toBe(true);
    expect(r.ok && r.matches.length).toBe(2);
  });

  it("reports bad patterns and flags", () => {
    expect(findMatches("(", "", "x")).toMatchObject({ ok: false });
    expect(findMatches("a", "gx", "x")).toEqual({ ok: false, error: 'invalid flags "gx"' });
    expect(findMatches("a", "gg", "x")).toEqual({ ok: false, error: 'invalid flags "gg"' });
  });
});
