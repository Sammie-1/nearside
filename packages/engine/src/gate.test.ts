import { describe, expect, it } from "vitest";
import { buildModelInput, gateLine, gateLines, lineWindows, toOriginalSpan } from "./gate.js";
import type { MaskSpan } from "./gate.js";

// Hand-written lines, independent of the PasteBench templates the gate was tuned on.
describe("gateLine (RQ6)", () => {
  it.each([
    ["My colleague Hiro Haddad saw the same error", "name"],
    ["Thanks, Sam", "name"],
    ["Sam", "name"],
    ["1,Zara Petrov, ,2024-03-23", "name"],
    ['WARN  sepa.payout iban=  holder="Farid Ferreira" amount=120.00 EUR', "name"],
    ["Their billing address is 1391 Willow Drive, Springfield, CA 25961.", "name"],
    ["  # ask Priya before rotating this", "name"],
    ['  "owner": "Dmitri Volkov",', "name"],
    ["assignee: Ana", "name"],
    ["the password for staging is hunter-two-three, do not share it", "prose"],
    ["it fails when the user logs in from a new device", "prose"],
  ] as const)("sends %j to the model (%s)", (line, reason) => {
    expect(gateLine(line)).toBe(reason);
  });

  it.each([
    "2024-03-01T12:00:00Z INFO Starting worker",
    "[2024-03-01 12:00:00] ERROR Connection refused",
    "    at Object.<anonymous> (/srv/app/index.js:12:5)",
    'File "/app/main.py", line 42, in <module>',
    "const user = new UserService(config);",
    "import { readFileSync } from 'node:fs';",
    "SELECT id, email FROM customers WHERE id = 42;",
    "  replicas: 3",
    "Content-Type: application/json",
    "a3f9c2d1e4b5a6978877665544332211ffeeddcc",
    `data:image/png;base64,${"SicLtU+Yb+TAXr3HCO1uDgf2gUBSOCEDm9Lcx/UneFsPLK".repeat(3)}`,
    "}",
    "",
  ])("skips %j", (line) => {
    expect(gateLine(line)).toBeUndefined();
  });

  // Known blind spots, kept visible: lower-case names carry no casing signal and the
  // line is not sentence-shaped. M1's trained gate should close these.
  it.each(["user=zara.petrov", "owner: dmitri"])("misses lower-case name-only line %j", (line) => {
    expect(gateLine(line)).toBeUndefined();
  });
});

describe("gateLines", () => {
  it("returns gated line ranges and ignores masked spans when classifying", () => {
    const text = "key=Abcdefgh123\nhello from Maria\r\nx=1\n";
    const masks: MaskSpan[] = [{ start: 4, end: 15, type: "API_KEY" }];
    const lines = gateLines(text, masks);
    expect(lines).toEqual([{ start: 16, end: 32, reason: "name" }]);
    expect(text.slice(16, 32)).toBe("hello from Maria");
  });

  it("handles a mask spanning several lines and a final line without newline", () => {
    const text = "-----BEGIN KEY-----\nAbc\nDef\n-----END KEY-----\nsigned by Olu";
    const lines = gateLines(text, [{ start: 0, end: 45, type: "PRIVATE_KEY" }]);
    expect(lines.map((l) => text.slice(l.start, l.end))).toEqual(["signed by Olu"]);
  });
});

describe("buildModelInput / toOriginalSpan", () => {
  const text = "skip me 42\nemail ann@x.dev to Ann Lee\nmore 7\nping Bo now\n";
  const masks: MaskSpan[] = [{ start: 17, end: 26, type: "EMAIL" }];
  const lines = gateLines(text, masks);
  const input = buildModelInput(text, lines, masks);

  it("joins gated lines and masks rule spans with <TYPE>", () => {
    expect(input.text).toBe("email <EMAIL> to Ann Lee\nping Bo now");
    expect(input.text).not.toContain("ann@x.dev");
  });

  it("maps model spans back to the original text", () => {
    const ann = input.text.indexOf("Ann Lee");
    const span = toOriginalSpan(input, ann, ann + 7);
    expect(span && text.slice(span.start, span.end)).toBe("Ann Lee");
    const bo = input.text.indexOf("Bo");
    const span2 = toOriginalSpan(input, bo, bo + 2);
    expect(span2 && text.slice(span2.start, span2.end)).toBe("Bo");
  });

  it("rejects spans that touch a mask or cross a line break", () => {
    const m = input.text.indexOf("<EMAIL>");
    expect(toOriginalSpan(input, m, m + 7)).toBeUndefined();
    expect(toOriginalSpan(input, m - 2, m + 2)).toBeUndefined();
    const nl = input.text.indexOf("\n");
    expect(toOriginalSpan(input, nl - 3, nl + 3)).toBeUndefined();
    expect(toOriginalSpan(input, 3, 3)).toBeUndefined();
  });

  it("is empty when nothing is gated", () => {
    expect(buildModelInput("x=1\ny=2", [], [])).toEqual({ text: "", pieces: [] });
  });
});

describe("lineWindows", () => {
  // One token per character, no whitespace tokens: starts = offsets of non-space chars.
  const startsOf = (t: string): Int32Array =>
    Int32Array.from(Array.from({ length: t.length }, (_, i) => i).filter((i) => !/\s/.test(t.charAt(i))));

  it("packs whole lines without overlap", () => {
    const text = "aaaa\nbbb\ncc\nd";
    // size = 6 - 2 = 4 tokens per window
    expect(lineWindows(text, startsOf(text), 6, 1)).toEqual([
      { start: 0, end: 4 }, // aaaa
      { start: 4, end: 7 }, // bbb
      { start: 7, end: 10 }, // cc d
    ]);
  });

  it("splits a line longer than a window with overlap", () => {
    const text = "ab\ncdefghij\nk";
    expect(lineWindows(text, startsOf(text), 6, 1)).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 6 },
      { start: 5, end: 9 },
      { start: 8, end: 10 },
      { start: 10, end: 11 },
    ]);
  });

  it("covers every token exactly once outside long lines", () => {
    const text = "one two\nthree\nfour five six\nseven";
    const starts = startsOf(text);
    const w = lineWindows(text, starts, 16, 2);
    expect(w.length).toBe(3);
    expect(w[0]?.start).toBe(0);
    expect(w.at(-1)?.end).toBe(starts.length);
    for (let k = 1; k < w.length; k++) expect(w[k]?.start).toBe(w[k - 1]?.end);
  });

  it("returns no windows for an empty input", () => {
    expect(lineWindows("", new Int32Array(0))).toEqual([]);
  });
});
