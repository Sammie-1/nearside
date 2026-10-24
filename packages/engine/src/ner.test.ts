import { describe, expect, it } from "vitest";
import fixture from "./__cases__/ner-decode.json" with { type: "json" };
import { argmaxLabels, decodeNer, NER_LABELS, trimSpan, wordStarts } from "./ner.js";

const L = (label: (typeof NER_LABELS)[number]): number => NER_LABELS.indexOf(label);
const O = L("O");
const BP = L("B-PERSON");
const IP = L("I-PERSON");
const BA = L("B-ADDRESS");
const IA = L("I-ADDRESS");

describe("wordStarts", () => {
  it("treats touching alphanumeric pieces as one word", () => {
    expect(wordStarts("to Moreau ok", [0, 3, 7, 10], [2, 7, 9, 12])).toEqual([true, true, false, true]);
    // Punctuation touching a word starts a new word.
    expect(wordStarts("St, Bristol", [0, 2, 4], [2, 3, 11])).toEqual([true, true, true]);
  });
});

describe("decodeNer (matches train_ner.decode_spans)", () => {
  it("decodes word-level BIO and merges a split name", () => {
    expect(decodeNer("Hiro Haddad", [0, 5], [4, 11], [BP, BP])).toEqual([{ start: 0, end: 11, type: "PERSON" }]);
  });

  it("extends a span over word pieces whatever their label", () => {
    expect(decodeNer("to Moreau ok", [0, 3, 7, 10], [2, 7, 9, 12], [O, BP, BP, O])).toEqual([
      { start: 3, end: 9, type: "PERSON" },
    ]);
  });

  it("keeps comma-separated names apart and merges an address split at the ZIP", () => {
    expect(decodeNer("Ann, Bob", [0, 3, 5], [3, 4, 8], [BP, O, BP])).toEqual([
      { start: 0, end: 3, type: "PERSON" },
      { start: 5, end: 8, type: "PERSON" },
    ]);
    const text = "at 5 Elm St, Bristol, OR 13610.";
    const starts = [0, 3, 5, 9, 11, 13, 20, 22, 25, 30];
    const ends = [2, 4, 8, 11, 12, 20, 21, 24, 30, 31];
    expect(decodeNer(text, starts, ends, [O, BA, IA, IA, IA, IA, IA, IA, BA, O])).toEqual([
      { start: 3, end: 30, type: "ADDRESS" },
    ]);
  });

  it("starts a new span on an I- of another type", () => {
    expect(decodeNer("Ann Lee 5 Elm St", [0, 4, 8, 10, 14], [3, 7, 9, 13, 16], [BP, IP, IA, IA, IA])).toEqual([
      { start: 0, end: 7, type: "PERSON" },
      { start: 8, end: 16, type: "ADDRESS" },
    ]);
  });
});

describe("trimSpan", () => {
  const t = (text: string, type: "PERSON" | "ADDRESS"): string | undefined => {
    const r = trimSpan(text, { start: 0, end: text.length, type });
    return r && text.slice(r.start, r.end);
  };

  it.each([
    ["to Daniela Okonkwo-Reyes in accounting", "Daniela Okonkwo-Reyes"],
    [": Priyanka.", "Priyanka"],
    ["Ludwig van Beethoven", "Ludwig van Beethoven"],
    ["TODO", undefined],
    ["she lives", undefined],
    ["and Alex", "Alex"],
  ])("PERSON %j -> %j", (text, out) => {
    expect(t(text, "PERSON")).toBe(out);
  });

  it.each([
    ["to 88 Beacon Hill Rd, Cambridge, MA 02139 attn", "88 Beacon Hill Rd, Cambridge, MA 02139"],
    ["4471", undefined],
    ["at 12 Rue", "12 Rue"],
  ])("ADDRESS %j -> %j", (text, out) => {
    expect(t(text, "ADDRESS")).toBe(out);
  });
});

describe("argmaxLabels", () => {
  it("picks the highest logit per token", () => {
    const logits = [0, 5, 0, 0, 0, /* t1 */ 9, 1, 1, 1, 1, /* t2 */ 0, 0, 0, 0, 2];
    expect(Array.from(argmaxLabels(logits, 3))).toEqual([BP, O, IA]);
  });
});

describe("parity with the Python decoder (__cases__/ner-decode.json)", () => {
  it("uses the same label order", () => {
    expect(fixture.labels).toEqual([...NER_LABELS]);
  });

  it.each(fixture.cases.map((c, i) => [i, c] as const))("case %i", (_i, c) => {
    expect(decodeNer(c.text, c.starts, c.ends, c.labels)).toEqual(c.spans);
  });
});
