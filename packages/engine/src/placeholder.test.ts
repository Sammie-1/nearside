import { describe, expect, it } from "vitest";
import {
  ESCAPE_CHAR as E,
  escapeLiterals,
  findPlaceholderLiterals,
  formatPlaceholder,
  parsePlaceholder,
  reservedNumbers,
  unescapeLiterals,
} from "./placeholder.js";

describe("formatPlaceholder / parsePlaceholder (FR-RH-1)", () => {
  it("formats <TYPE_N>", () => {
    expect(formatPlaceholder("EMAIL", 1)).toBe("<EMAIL_1>");
    expect(formatPlaceholder("CUSTOM_EMPLOYEE_ID", 12)).toBe("<CUSTOM_EMPLOYEE_ID_12>");
  });

  it("parses canonical placeholders", () => {
    expect(parsePlaceholder("<EMAIL_1>")).toEqual({ type: "EMAIL", n: 1 });
    expect(parsePlaceholder("<CUSTOM_EMP_ID_3>")).toEqual({ type: "CUSTOM_EMP_ID", n: 3 });
  });

  it.each(["<EMAIL_0>", "<EMAIL_01>", "<email_1>", "EMAIL_1", "<EMAIL>", `<${E}EMAIL_1>`])(
    "rejects %s",
    (text) => {
      expect(parsePlaceholder(text)).toBeUndefined();
    },
  );
});

describe("findPlaceholderLiterals", () => {
  it("finds live-looking and escaped literals with spans", () => {
    const text = `a <EMAIL_1> b <${E}API_KEY_2>`;
    expect(findPlaceholderLiterals(text)).toEqual([
      { start: 2, end: 11, type: "EMAIL", n: 1, escapes: 0 },
      { start: 14, end: 26, type: "API_KEY", n: 2, escapes: 1 },
    ]);
  });

  it("ignores ordinary angle-bracket text", () => {
    expect(findPlaceholderLiterals("<div> List<String> a<b && c>d <T>")).toEqual([]);
  });
});

describe("escapeLiterals / unescapeLiterals", () => {
  const samples = [
    "",
    "plain text",
    "<EMAIL_1>",
    "x <API_KEY_2> y <EMAIL_10>",
    `<${E}EMAIL_1>`,
    `<${E}${E}EMAIL_1> and <EMAIL_1>`,
    "<div>List<String></div>",
    `${E}<EMAIL_1>${E}`,
  ];

  it("escapes every live-looking literal", () => {
    expect(escapeLiterals("see <EMAIL_1>")).toBe(`see <${E}EMAIL_1>`);
    for (const s of samples) {
      expect(findPlaceholderLiterals(escapeLiterals(s)).every((l) => l.escapes > 0)).toBe(true);
    }
  });

  it.each(samples)("round-trips %j exactly", (s) => {
    expect(unescapeLiterals(escapeLiterals(s))).toBe(s);
  });

  it("leaves non-placeholder text untouched", () => {
    expect(escapeLiterals("<div>List<String></div>")).toBe("<div>List<String></div>");
  });
});

describe("reservedNumbers", () => {
  const types = new Set(["EMAIL", "API_KEY"]);

  it("takes the max N per known type across bare, bracketed and lower-case forms", () => {
    const text = "API_KEY_4, <email_2>, <EMAIL_7>, `EMAIL_3`";
    expect(Object.fromEntries(reservedNumbers(text, types))).toEqual({ API_KEY: 4, EMAIL: 7 });
  });

  it("ignores unknown types, embedded words and absurd numbers", () => {
    const text = "FOO_9 MY_EMAIL_5 EMAIL_99999999 user_1";
    expect(reservedNumbers(text, types).size).toBe(0);
  });
});
