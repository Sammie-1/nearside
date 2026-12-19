import { describe, expect, it } from "vitest";
import { pythonEngine, translatePython, translatePythonReplacement } from "./regex-flavors.js";
import { loadRegexEngine } from "./regex-engines.js";
import type { RegexFlavor } from "./regex-flavors.js";

const matchTexts = async (flavor: RegexFlavor, source: string, flags: string, text: string): Promise<string[]> => {
  const engine = await loadRegexEngine(flavor);
  const r = engine.run(source, flags, text, 1000).result;
  if (!r.ok) throw new Error(r.error);
  return r.matches.map((m) => m.text);
};

describe("translatePython (FR-TB-3, emulated)", () => {
  it.each([
    ["(?P<year>\\d{4})-(?P=year)", "(?<year>\\p{Nd}{4})-\\k<year>"],
    ["\\Aabc\\Z", "(?<![\\s\\S])abc(?![\\s\\S])"],
    ["a{,3}", "a{0,3}"],
    ["a{x}", "a\\{x\\}"],
    ["ab(?#a comment)c", "abc"],
    ["[]a]", "[\\]a]"],
    ["\\#\\-\\@", "#-@"],
    ["\\w+", "[\\p{L}\\p{N}_]+"],
    ["[\\w-]", "[\\p{L}\\p{N}_-]"],
  ])("%s → %s", (py, js) => {
    const t = translatePython(py);
    expect(t.ok && t.source).toBe(js);
  });

  it("moves leading inline flags to JS flags and keeps ASCII classes under (?a)", () => {
    expect(translatePython("(?i)abc")).toMatchObject({ ok: true, source: "abc", flags: "ui" });
    expect(translatePython("(?a)\\w\\d")).toMatchObject({ ok: true, source: "\\w\\d" });
  });

  it("strips verbose-mode whitespace and comments outside classes", () => {
    const t = translatePython("\\d+  # digits\n [ ]x", "x");
    expect(t.ok && t.source).toBe("\\p{Nd}+[ ]x");
  });

  it("translates Python's $ (also before a final newline) unless multiline", () => {
    expect(translatePython("a$")).toMatchObject({ source: "a(?=\\n?(?![\\s\\S]))" });
    expect(translatePython("a$", "m")).toMatchObject({ source: "a$" });
  });

  it.each([
    ["(?>a)", /Atomic groups/],
    ["a++", /Possessive/],
    ["(a)?(?(1)b|c)", /Conditional/],
    ["a(?i)b", /must be at the start/],
    ["[\\W]", /cannot be emulated/],
    ["\\N{DASH}", /Named Unicode/],
    ["[abc", /Unterminated character class/],
  ])("refuses %s rather than mistranslating", (py, err) => {
    const t = translatePython(py);
    expect(t.ok).toBe(false);
    if (!t.ok) expect(t.error).toMatch(err);
  });

  it("rejects the bytes-only L flag and unknown flags", () => {
    expect(translatePython("a", "L").ok).toBe(false);
    expect(translatePython("a", "q").ok).toBe(false);
  });
});

describe("Python engine behaviour (emulated)", () => {
  it("matches Unicode word characters and digits like Python 3", async () => {
    expect(await matchTexts("python", "\\w+", "", "café ٣٤ x_1")).toEqual(["café", "٣٤", "x_1"]);
    expect(await matchTexts("python", "\\d+", "", "٣٤ and 56")).toEqual(["٣٤", "56"]);
    expect(await matchTexts("python", "\\w+", "a", "café")).toEqual(["caf"]);
  });

  it("$ matches before a trailing newline, as in Python", async () => {
    expect(await matchTexts("python", "end$", "", "the end\n")).toEqual(["end"]);
  });

  it("named groups and backreferences", async () => {
    expect(await matchTexts("python", "(?P<w>\\w)(?P=w)", "", "abccd")).toEqual(["cc"]);
  });

  it("translates replacement syntax and replaces every match (re.sub)", () => {
    expect(translatePythonReplacement("\\g<y>/\\1 $5 \\\\ \\g<2>")).toBe("$<y>/$1 $$5 \\ $2");
    const run = pythonEngine.run("(?P<y>\\d{4})-(\\d{2})", "", "2026-11, 2027-02", 100, "\\2/\\g<y>");
    expect(run.result.ok && run.result.replaced).toBe("11/2026, 02/2027");
  });

  it("explains in JS syntax and lists emulation notes", () => {
    const run = pythonEngine.run("\\bword\\b", "", "a word", 100);
    expect(run.explainSource).toBe("\\bword\\b");
    expect(run.notes.join(" ")).toMatch(/Emulated/);
    expect(run.notes.join(" ")).toMatch(/ASCII word characters/);
  });
});

describe("PCRE2 engine (WebAssembly)", () => {
  it("matches with groups and named groups", async () => {
    const engine = await loadRegexEngine("pcre");
    const r = engine.run("(?<y>\\d{4})-(\\d{2})", "g", "x 2026-11 y 2027-02", 100).result;
    expect(r.ok && r.matches.map((m) => [m.index, m.text, m.named.y])).toEqual([
      [2, "2026-11", "2026"],
      [12, "2027-02", "2027"],
    ]);
  });

  it("supports PCRE-only syntax: possessive quantifiers, atomic groups, \\K", async () => {
    expect(await matchTexts("pcre", "a++b", "", "aaab")).toEqual(["aaab"]);
    expect(await matchTexts("pcre", "(?>ab|a)c", "", "abc ac")).toEqual(["abc", "ac"]);
    expect(await matchTexts("pcre", "foo\\Kbar", "", "foobar")).toEqual(["bar"]);
  });

  it("maps flags and reports compile errors with their position", async () => {
    expect(await matchTexts("pcre", "ABC", "i", "abc")).toEqual(["abc"]);
    const engine = await loadRegexEngine("pcre");
    const r = engine.run("(a", "", "a", 100).result;
    expect(!r.ok && r.error).toMatch(/offset 2: missing closing parenthesis/);
    expect(engine.run("a", "z", "a", 100).result.ok).toBe(false);
  });

  it("indexes non-ASCII text by UTF-16 code unit, like JavaScript", async () => {
    const engine = await loadRegexEngine("pcre");
    const r = engine.run("é+", "", "café éé", 100).result;
    expect(r.ok && r.matches.map((m) => [m.index, m.end])).toEqual([
      [3, 4],
      [5, 7],
    ]);
  });

  it("replaces with $1 / ${name}", async () => {
    const engine = await loadRegexEngine("pcre");
    const r = engine.run("(?<y>\\d{4})-(\\d{2})", "g", "2026-11 2027-02", 100, "$2/${y}").result;
    expect(r.ok && r.replaced).toBe("11/2026 02/2027");
  });
});

describe("RE2 engine (WebAssembly)", () => {
  it("matches in linear time, including patterns that backtrack catastrophically elsewhere", async () => {
    const engine = await loadRegexEngine("re2");
    const run = engine.run("^(a+)+$", "", `${"a".repeat(5000)}b`, 100);
    expect(run.result.ok && run.result.matches).toEqual([]);
    expect(run.notes.join(" ")).toMatch(/linear time/);
  });

  it("supports Python-style named groups and rejects backreferences and lookaround", async () => {
    const engine = await loadRegexEngine("re2");
    const r = engine.run("(?P<y>\\d{4})", "g", "2026 2027", 100).result;
    expect(r.ok && r.matches.map((m) => m.named.y)).toEqual(["2026", "2027"]);
    for (const bad of ["(a)\\1", "(?<=a)b", "a(?=b)"]) {
      expect(engine.run(bad, "", "ab", 100).result.ok, bad).toBe(false);
    }
  });

  it("steps over empty matches and honours the limit", async () => {
    expect(await matchTexts("re2", "x*", "", "ab")).toEqual(["", "", ""]);
    const engine = await loadRegexEngine("re2");
    const r = engine.run("a", "", "a".repeat(20), 5).result;
    expect(r.ok && [r.matches.length, r.truncated]).toEqual([5, true]);
  });

  it("replaces the first match without g, all with g", async () => {
    const engine = await loadRegexEngine("re2");
    expect(engine.run("o", "", "foo", 10, "0").result).toMatchObject({ replaced: "f0o" });
    expect(engine.run("o", "g", "foo", 10, "0").result).toMatchObject({ replaced: "f00" });
  });
});
