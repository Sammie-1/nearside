import { describe, expect, it } from "vitest";
import { checkJson, formatJson, minifyJson } from "./json.js";

describe("checkJson", () => {
  it("accepts valid JSON and reports keys and depth", () => {
    const r = checkJson('{"a": [1, 2, {"b": null}], "c": "x"}');
    expect(r).toEqual({ ok: true, warnings: [], stats: { keys: 3, maxDepth: 3 } });
  });

  it.each([
    ['{"a": 1,}', 1, 9, /trailing comma/],
    ["[1, 2,]", 1, 7, /trailing comma/],
    ['{"a" 1}', 1, 6, /expected ":"/],
    ["{'a': 1}", 1, 2, /string key/],
    ['{"a": 1 "b": 2}', 1, 9, /expected "," or "}"/],
    ['{\n  "a": [1, 2\n}', 3, 1, /expected "," or "]"/],
    ['{"a": "line\nbreak"}', 1, 12, /control character/],
    ['{"a": "\\x"}', 1, 8, /bad escape/],
    ["// note\n{}", 1, 1, /comments/],
    ["01", 1, 2, /after the end/],
    ['{"a": tru}', 1, 7, /expected a value/],
    ['{"a": 1', 1, 8, /"}" missing/],
    ["", 1, 1, /empty input/],
    ['{"a": "open', 1, 7, /unterminated/],
  ])("locates the error in %j at line %i, column %i", (text, line, column, msg) => {
    const r = checkJson(text);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.message).toMatch(msg);
      expect([r.error.line, r.error.column]).toEqual([line, column]);
    }
  });

  it("warns about duplicate keys with their path", () => {
    const r = checkJson('{"users": [{"id": 1, "id": 2}], "x": {"id": 3}}');
    expect(r.ok && r.warnings).toEqual([
      { kind: "duplicate-key", path: "$.users[0].id", line: 1, message: 'Duplicate key "id": most parsers keep only the last value.' },
    ]);
  });

  it("warns about integers that lose precision as doubles", () => {
    const r = checkJson('{"orders": [{"id": 1}, {"id": 12345678901234567890}]}');
    expect(r.ok && r.warnings.map((w) => [w.kind, w.path])).toEqual([["unsafe-integer", "$.orders[1].id"]]);
    expect(checkJson("[9007199254740991, 123456789012345]").ok && checkJson("[9007199254740991]")).toMatchObject({ warnings: [] });
  });
});

describe("formatJson / minifyJson", () => {
  const ugly = '{"id":12345678901234567890,"name":"Ann \\u00e9","tags":[],"meta":{},"list":[1,2.50,{"x":true}]}';

  it("pretty-prints without touching values (big integers, escapes, number text)", () => {
    const r = formatJson(ugly, 2);
    expect(r.ok && r.text).toBe(
      [
        "{",
        '  "id": 12345678901234567890,',
        '  "name": "Ann \\u00e9",',
        '  "tags": [],',
        '  "meta": {},',
        '  "list": [',
        "    1,",
        "    2.50,",
        "    {",
        '      "x": true',
        "    }",
        "  ]",
        "}",
      ].join("\n"),
    );
  });

  it("indents with tabs and minifies back to the original", () => {
    const pretty = formatJson(ugly, "\t");
    expect(pretty.ok && pretty.text.split("\n")[1]).toBe('\t"id": 12345678901234567890,');
    const min = pretty.ok ? minifyJson(pretty.text) : undefined;
    expect(min?.ok && min.text).toBe(ugly);
  });

  it("keeps duplicate keys and their order", () => {
    const r = minifyJson('{ "b": 1, "a": 2, "b": 3 }');
    expect(r.ok && r.text).toBe('{"b":1,"a":2,"b":3}');
  });

  it("returns the located error for invalid input", () => {
    const r = formatJson('{"a": 1,}');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(/trailing comma/);
  });

  it("formats ~0.8 MB in well under a second (NFR-17 sanity check, dev machine)", () => {
    const big = JSON.stringify(Array.from({ length: 12_000 }, (_, i) => ({ id: i, name: `item-${String(i)}`, tags: ["a", "b"], ok: i % 2 === 0 })));
    expect(big.length).toBeGreaterThan(700_000);
    const t0 = Date.now();
    const r = formatJson(big, 2);
    expect(r.ok).toBe(true);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});
