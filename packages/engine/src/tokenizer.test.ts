import { describe, expect, it } from "vitest";
import { chunkTokens, WordPieceTokenizer } from "./tokenizer.js";

// Tiny hand-made vocabulary; parity with the real BERT vocabulary is checked against
// Hugging Face output in bench/harness (needs the exported model artifacts).
const VOCAB = [
  "[PAD]", "[UNK]", "[CLS]", "[SEP]",
  "hello", "world", ",", "!", "un", "##aff", "##able", "cafe", "東", "京", "=", "key", "a", "##b",
];
const tok = new WordPieceTokenizer(VOCAB);

function decode(text: string): [string, string][] {
  const e = tok.encode(text);
  return Array.from(e.ids, (id, i) => [VOCAB[id] ?? "?", text.slice(e.starts[i], e.ends[i])]);
}

describe("WordPieceTokenizer", () => {
  it("lowercases, splits punctuation and keeps original offsets", () => {
    expect(decode("Hello, World!")).toEqual([
      ["hello", "Hello"],
      [",", ","],
      ["world", "World"],
      ["!", "!"],
    ]);
  });

  it("splits words greedily into ## pieces with per-piece offsets", () => {
    expect(decode("unaffable")).toEqual([
      ["un", "un"],
      ["##aff", "aff"],
      ["##able", "able"],
    ]);
  });

  it("maps a word with an unknown piece, or over 100 chars, to one [UNK]", () => {
    expect(decode("unzzz hello")).toEqual([
      ["[UNK]", "unzzz"],
      ["hello", "hello"],
    ]);
    expect(decode(`${"a".repeat(101)} hello`)[0]).toEqual(["[UNK]", "a".repeat(101)]);
  });

  it("strips accents and keeps offsets on the accented original", () => {
    expect(decode("Café")).toEqual([["cafe", "Café"]]);
  });

  it("isolates CJK ideographs and drops control / zero-width characters", () => {
    expect(decode("東京")).toEqual([
      ["東", "東"],
      ["京", "京"],
    ]);
    expect(decode("hel\u200blo\u0000")).toEqual([["hello", "hel\u200blo"]]);
  });

  it("treats ASCII symbols as punctuation and astral characters by code point", () => {
    expect(decode("key=a")).toEqual([
      ["key", "key"],
      ["=", "="],
      ["a", "a"],
    ]);
    expect(decode("🙂 hello")).toEqual([
      ["[UNK]", "🙂"],
      ["hello", "hello"],
    ]);
  });

  it("requires the special tokens in the vocabulary", () => {
    expect(() => new WordPieceTokenizer(["hello"])).toThrow(/lacks/);
  });
});

describe("chunkTokens (FR-DET-2)", () => {
  it("returns one chunk for short input, including empty", () => {
    expect(chunkTokens(0)).toEqual([{ start: 0, end: 0 }]);
    expect(chunkTokens(510)).toEqual([{ start: 0, end: 510 }]);
  });

  it("windows of 510 content tokens overlapping by 64", () => {
    expect(chunkTokens(1000)).toEqual([
      { start: 0, end: 510 },
      { start: 446, end: 956 },
      { start: 892, end: 1000 },
    ]);
  });

  it("covers every token, and every pair of neighbours shares the overlap", () => {
    for (const n of [511, 2000, 3990]) {
      const c = chunkTokens(n);
      expect(c[0]?.start).toBe(0);
      expect(c.at(-1)?.end).toBe(n);
      for (let i = 1; i < c.length; i++) expect((c[i - 1]?.end ?? 0) - (c[i]?.start ?? 0)).toBe(64);
    }
  });
});
