// BERT uncased WordPiece tokenizer with offsets (FR-DET-2), matching Hugging Face's
// BertNormalizer + BertPreTokenizer + WordPiece. Offsets are UTF-16 code-unit ranges into the
// ORIGINAL text, so model spans map straight onto engine Spans. Pure and DOM-free.

export interface TokenizerOptions {
  readonly lowercase?: boolean;
  readonly unkToken?: string;
  readonly maxCharsPerWord?: number;
}

export interface Encoding {
  readonly ids: Int32Array;
  /** Start offset of each token in the original text (UTF-16). */
  readonly starts: Int32Array;
  /** End offset (exclusive) of each token in the original text (UTF-16). */
  readonly ends: Int32Array;
}

const CONTROL = /\p{C}/u;
// Rust char::is_whitespace (Unicode White_Space); \t \n \r are whitespace, not control.
const WHITESPACE = /[\t\n\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;
const MARK = /\p{Mn}/u;
// BERT treats all ASCII punctuation (including $+<=>^`|~) and Unicode P* as punctuation.
const PUNCT = /[!-/:-@[-`{-~]|\p{P}/u;

function isCjk(cp: number): boolean {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x20000 && cp <= 0x2a6df) ||
    (cp >= 0x2a700 && cp <= 0x2b73f) ||
    (cp >= 0x2b740 && cp <= 0x2b81f) ||
    (cp >= 0x2b820 && cp <= 0x2ceaf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x2f800 && cp <= 0x2fa1f)
  );
}

interface TrieNode {
  /** Vocabulary id when a token ends here, else -1. */
  id: number;
  next: Map<number, TrieNode> | undefined;
}

const newNode = (): TrieNode => ({ id: -1, next: undefined });

function insert(root: TrieNode, token: string, id: number): void {
  let node = root;
  for (let k = 0; k < token.length; k++) {
    const code = token.charCodeAt(k);
    node.next ??= new Map();
    let child = node.next.get(code);
    if (child === undefined) {
      child = newNode();
      node.next.set(code, child);
    }
    node = child;
  }
  node.id = id;
}

// ASCII classification tables: the common case never touches a Unicode regex.
const A_SPACE = 1;
const A_CONTROL = 2;
const A_PUNCT = 3;
const ASCII_CLASS = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
  if (c === 9 || c === 10 || c === 13 || c === 32) ASCII_CLASS[c] = A_SPACE;
  else if (c < 32 || c === 127) ASCII_CLASS[c] = A_CONTROL;
  else if ((c >= 33 && c <= 47) || (c >= 58 && c <= 64) || (c >= 91 && c <= 96) || (c >= 123 && c <= 126)) {
    ASCII_CLASS[c] = A_PUNCT;
  }
}

export class WordPieceTokenizer {
  private readonly vocab: ReadonlyMap<string, number>;
  private readonly unkId: number;
  private readonly lowercase: boolean;
  private readonly maxChars: number;
  /** Word-initial pieces and "##" continuation pieces, as tries over UTF-16 units. */
  private readonly startTrie: TrieNode = newNode();
  private readonly contTrie: TrieNode = newNode();
  readonly clsId: number;
  readonly sepId: number;
  readonly padId: number;

  /** `vocab` in id order (vocab.txt lines). */
  constructor(vocab: readonly string[], options: TokenizerOptions = {}) {
    this.vocab = new Map(vocab.map((t, i) => [t, i]));
    const id = (t: string): number => {
      const v = this.vocab.get(t);
      if (v === undefined) throw new Error(`tokenizer: vocabulary lacks ${t}`);
      return v;
    };
    this.unkId = id(options.unkToken ?? "[UNK]");
    this.clsId = id("[CLS]");
    this.sepId = id("[SEP]");
    this.padId = id("[PAD]");
    this.lowercase = options.lowercase ?? true;
    this.maxChars = options.maxCharsPerWord ?? 100;
    vocab.forEach((t, i) => {
      if (t.startsWith("##")) insert(this.contTrie, t.slice(2), i);
      else insert(this.startTrie, t, i);
    });
  }

  /** Tokens without [CLS]/[SEP]. */
  encode(text: string): Encoding {
    const ids: number[] = [];
    const starts: number[] = [];
    const ends: number[] = [];

    // The current word is either a contiguous run of plain ASCII in `text` (fast path: no
    // per-char work, offsets are arithmetic) or, once anything else joins it, an explicit
    // normalized string with per-unit original offsets.
    let runStart = -1;
    let runEnd = -1;
    let word = "";
    let wStarts: number[] | undefined;
    let wEnds: number[] | undefined;

    const lower = (s: string): string => (this.lowercase ? s.toLowerCase() : s);
    const materialize = (): void => {
      if (wStarts !== undefined) return;
      word = runStart >= 0 ? lower(text.slice(runStart, runEnd)) : "";
      wStarts = [];
      wEnds = [];
      for (let k = runStart; k >= 0 && k < runEnd; k++) {
        wStarts.push(k);
        wEnds.push(k + 1);
      }
      runStart = -1;
    };
    const flush = (): void => {
      if (wStarts !== undefined && wEnds !== undefined) {
        if (word !== "") this.wordPiece(word, 0, wStarts, wEnds, ids, starts, ends);
      } else if (runStart >= 0) {
        this.wordPiece(lower(text.slice(runStart, runEnd)), runStart, undefined, undefined, ids, starts, ends);
      }
      runStart = -1;
      word = "";
      wStarts = undefined;
      wEnds = undefined;
    };
    const single = (ch: string, start: number, end: number): void => {
      flush();
      if (end - start === ch.length) this.wordPiece(ch, start, undefined, undefined, ids, starts, ends);
      else this.wordPiece(ch, 0, Array<number>(ch.length).fill(start), Array<number>(ch.length).fill(end), ids, starts, ends);
    };
    const appendNormalized = (norm: string, start: number, end: number): void => {
      materialize();
      word += norm;
      for (let k = 0; k < norm.length; k++) {
        wStarts?.push(start);
        wEnds?.push(end);
      }
    };

    let i = 0;
    while (i < text.length) {
      const code = text.charCodeAt(i);
      if (code < 128) {
        const cls = ASCII_CLASS[code];
        if (cls === A_SPACE) flush();
        else if (cls === A_PUNCT) single(text[i] ?? "", i, i + 1);
        else if (cls === A_CONTROL) {
          // Dropped; a run that continues after it is no longer contiguous.
          if (runStart >= 0) materialize();
        } else if (wStarts !== undefined) {
          appendNormalized(lower(text[i] ?? ""), i, i + 1);
        } else if (runStart < 0) {
          runStart = i;
          runEnd = i + 1;
        } else {
          runEnd = i + 1;
        }
        i++;
        continue;
      }

      const cp = text.codePointAt(i) ?? 0;
      const ch = String.fromCodePoint(cp);
      const start = i;
      const end = i + ch.length;
      i = end;
      if (WHITESPACE.test(ch)) {
        flush();
        continue;
      }
      if (cp === 0xfffd || CONTROL.test(ch)) {
        if (runStart >= 0) materialize();
        continue;
      }
      if (isCjk(cp)) {
        single(ch, start, end);
        continue;
      }
      // Accent stripping (NFD, drop Mn) and lowercasing, as BertNormalizer does when lowercase.
      let norm = ch;
      if (this.lowercase) {
        norm = Array.from(ch.normalize("NFD"))
          .filter((c) => !MARK.test(c))
          .join("")
          .toLowerCase();
      }
      for (const n of norm) {
        if (WHITESPACE.test(n)) flush();
        else if (PUNCT.test(n)) single(n, start, end);
        else appendNormalized(n, start, end);
      }
    }
    flush();
    return { ids: Int32Array.from(ids), starts: Int32Array.from(starts), ends: Int32Array.from(ends) };
  }

  /**
   * Greedy longest-match WordPiece over `word` (normalized), one trie walk per piece.
   * Unit k of `word` came from `[wStarts[k], wEnds[k])` of the original text, or from
   * `[base + k, base + k + 1)` when the arrays are omitted (plain ASCII run). Vocabulary
   * entries are well-formed strings, so a match never ends inside a surrogate pair.
   */
  private wordPiece(
    word: string,
    base: number,
    wStarts: readonly number[] | undefined,
    wEnds: readonly number[] | undefined,
    ids: number[],
    starts: number[],
    ends: number[],
  ): void {
    const startOf = (k: number): number => (wStarts ? (wStarts[k] ?? base) : base + k);
    const endOf = (k: number): number => (wEnds ? (wEnds[k] ?? base) : base + k + 1);
    const first = startOf(0);
    const last = endOf(word.length - 1);
    // HF counts characters (code points) against max_input_chars_per_word.
    let chars = word.length;
    if (chars > this.maxChars) {
      chars = 0;
      for (let k = 0; k < word.length; k++) {
        const c = word.charCodeAt(k);
        if (c < 0xdc00 || c > 0xdfff) chars++; // count high surrogates and BMP units once
      }
    }
    if (chars > this.maxChars) {
      ids.push(this.unkId);
      starts.push(first);
      ends.push(last);
      return;
    }
    const mark = ids.length;
    let pos = 0;
    while (pos < word.length) {
      let node: TrieNode | undefined = pos === 0 ? this.startTrie : this.contTrie;
      let found = -1;
      let end = pos;
      for (let k = pos; k < word.length; k++) {
        node = node.next?.get(word.charCodeAt(k));
        if (node === undefined) break;
        if (node.id >= 0) {
          found = node.id;
          end = k + 1;
        }
      }
      if (found < 0) {
        // One unmatched piece makes the whole word [UNK].
        ids.length = mark;
        starts.length = mark;
        ends.length = mark;
        ids.push(this.unkId);
        starts.push(first);
        ends.push(last);
        return;
      }
      ids.push(found);
      starts.push(startOf(pos));
      ends.push(endOf(end - 1));
      pos = end;
    }
  }
}

export interface Chunk {
  /** Token range [start, end) in the encoding, before [CLS]/[SEP] are added. */
  readonly start: number;
  readonly end: number;
}

/**
 * FR-DET-2 windows: `maxLength` includes [CLS] and [SEP]; consecutive windows share `overlap`
 * tokens so entities at a boundary are seen whole at least once.
 */
export function chunkTokens(count: number, maxLength = 512, overlap = 64): Chunk[] {
  const size = maxLength - 2;
  if (overlap >= size) throw new Error("chunkTokens: overlap must be smaller than the window");
  const chunks: Chunk[] = [];
  for (let start = 0; start < count || chunks.length === 0; start += size - overlap) {
    const end = Math.min(count, start + size);
    chunks.push({ start, end });
    if (end === count) break;
  }
  return chunks;
}
