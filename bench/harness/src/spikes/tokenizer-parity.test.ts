// Parity of the engine's WordPiece tokenizer with Hugging Face's BertTokenizerFast, on the
// fixture written by packages/model/export_onnx.py. Runs only when the (git-ignored) model
// artifacts exist: `cd packages/model && uv run python export_onnx.py --model bert-mini`.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { WordPieceTokenizer } from "@nearside/engine";

const DIR = fileURLToPath(new URL("../../../../packages/model/artifacts/bert-mini/", import.meta.url));
const present = existsSync(`${DIR}vocab.txt`) && existsSync(`${DIR}tokenizer-fixture.json`);

interface FixtureRow {
  text: string;
  ids: number[];
  offsets: [number, number][];
}

/** Python offsets count code points; the engine counts UTF-16 units. */
function toCodePointIndex(text: string, utf16: number): number {
  return Array.from(text.slice(0, utf16)).length;
}

describe.skipIf(!present)("WordPiece parity with Hugging Face (bert-mini vocab)", () => {
  const vocab = present ? readFileSync(`${DIR}vocab.txt`, "utf8").split(/\r?\n/).slice(0, -1) : [];
  const fixture = present ? (JSON.parse(readFileSync(`${DIR}tokenizer-fixture.json`, "utf8")) as FixtureRow[]) : [];
  const tok = present ? new WordPieceTokenizer(vocab) : undefined;

  it.each(fixture.map((r) => [r.text.slice(0, 40), r] as const))("%j", (_label, row) => {
    if (!tok) return;
    const e = tok.encode(row.text);
    const ids = [tok.clsId, ...e.ids, tok.sepId];
    expect(ids).toEqual(row.ids);
    const offsets = [
      [0, 0],
      ...Array.from(e.ids, (_, i) => [
        toCodePointIndex(row.text, e.starts[i] ?? 0),
        toCodePointIndex(row.text, e.ends[i] ?? 0),
      ]),
      [0, 0],
    ];
    expect(offsets).toEqual(row.offsets);
  });
});
