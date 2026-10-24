import { describe, expect, it } from "vitest";
import { MIN_MODEL_CHARS, runModelPass } from "./model-pass.js";
import type { ModelRunner } from "./model-pass.js";
import { NER_LABELS } from "./ner.js";
import { WordPieceTokenizer } from "./tokenizer.js";

const VOCAB = [
  "[PAD]", "[UNK]", "[CLS]", "[SEP]",
  "customer", "ann", "lee", "called", "about", "the", "invoice", "key", "=", "<", ">", "_",
  "api", "please", "ask", "bob", "x", "1", "call", "me",
];
const tok = new WordPieceTokenizer(VOCAB);
const NAMES = new Set(["ann", "lee", "bob"].map((w) => VOCAB.indexOf(w)));
const B = NER_LABELS.indexOf("B-PERSON");
const I = NER_LABELS.indexOf("I-PERSON");

/** Fake model: first name token after a non-name → B-PERSON, following name tokens → I. */
const fakeRunner =
  (calls: Int32Array[] = []): ModelRunner =>
  (ids) => {
    calls.push(ids);
    const out = new Float32Array(ids.length * NER_LABELS.length);
    let prevName = false;
    ids.forEach((id, t) => {
      const name = NAMES.has(id);
      out[t * NER_LABELS.length + (name ? (prevName ? I : B) : 0)] = 1;
      prevName = name;
    });
    return Promise.resolve(out);
  };

describe("runModelPass (FR-DET-2, RQ6)", () => {
  it("suggests spans in paste offsets, from gated lines only", async () => {
    const text = "x=1\ncustomer Ann Lee called about the invoice\nx=1\nplease ask Bob";
    const calls: Int32Array[] = [];
    const r = await runModelPass(text, [], tok, fakeRunner(calls));
    expect(r.suggestions.map((s) => [s.type, text.slice(s.start, s.end)])).toEqual([
      ["PERSON", "Ann Lee"],
      ["PERSON", "Bob"],
    ]);
    // "x=1" lines are not prose-like: the gate keeps them from the model.
    expect(calls).toHaveLength(1);
    expect(Array.from(calls[0] ?? []).includes(VOCAB.indexOf("x"))).toBe(false);
    expect(r.windows).toBe(1);
  });

  it("never suggests inside a rule finding (masked as <TYPE>)", async () => {
    const text = "customer Ann Lee called about key=Bob";
    const b = text.lastIndexOf("Bob");
    const r = await runModelPass(text, [{ start: b, end: b + 3, type: "API_KEY" }], tok, fakeRunner());
    expect(r.suggestions.map((s) => text.slice(s.start, s.end))).toEqual(["Ann Lee"]);
  });

  it("skips short pastes without rule matches (FR-INT-5)", async () => {
    const calls: Int32Array[] = [];
    const text = "call me Bob";
    expect(text.length).toBeLessThan(MIN_MODEL_CHARS);
    expect((await runModelPass(text, [], tok, fakeRunner(calls))).suggestions).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("frames each window with [CLS] … [SEP]", async () => {
    const calls: Int32Array[] = [];
    await runModelPass("customer Ann Lee called about the invoice", [], tok, fakeRunner(calls));
    const ids = Array.from(calls[0] ?? []);
    expect(ids[0]).toBe(tok.clsId);
    expect(ids.at(-1)).toBe(tok.sepId);
  });

  it("rejects model output of the wrong shape (fails closed)", async () => {
    const bad: ModelRunner = () => Promise.resolve(new Float32Array(3));
    await expect(runModelPass("customer Ann Lee called about the invoice", [], tok, bad)).rejects.toThrow(/shape/);
  });
});
