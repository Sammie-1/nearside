// JSON tool (PRD § Toolbox, NFR-17): validate with line/column errors, format and minify
// without ever converting values, so 64-bit integers, key order, escapes and duplicate keys
// survive byte-for-byte (JSON.parse/stringify would round large numbers). A single linear
// scanner does validation and formatting. Pure and DOM-free.

export interface JsonError {
  readonly message: string;
  readonly offset: number;
  /** 1-based. */
  readonly line: number;
  /** 1-based, in UTF-16 code units. */
  readonly column: number;
}

export interface JsonWarning {
  readonly kind: "duplicate-key" | "unsafe-integer";
  readonly message: string;
  /** JSONPath-like location, e.g. `$.users[2].id`. */
  readonly path: string;
  readonly line: number;
}

export interface JsonStats {
  readonly keys: number;
  readonly maxDepth: number;
}

export type JsonCheck =
  | { readonly ok: true; readonly warnings: readonly JsonWarning[]; readonly stats: JsonStats }
  | { readonly ok: false; readonly error: JsonError };

type TokenKind = "{" | "}" | "[" | "]" | ":" | "," | "string" | "number" | "literal";

interface Token {
  readonly kind: TokenKind;
  readonly start: number;
  readonly end: number;
}

class ScanError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(message);
  }
}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const LITERAL = /true|false|null/y;
const SAFE_DIGITS = 15; // integers with more digits may exceed Number.MAX_SAFE_INTEGER

function lineCol(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let last = -1;
  for (let i = text.indexOf("\n"); i !== -1 && i < offset; i = text.indexOf("\n", i + 1)) {
    line++;
    last = i;
  }
  return { line, column: offset - last };
}

/** Tokenises and validates; calls `emit` for every token in order. */
function scan(text: string, emit: (t: Token) => void, onKey?: (key: string, keyStart: number) => void): void {
  type Frame = { kind: "object" | "array"; expect: "key" | "colon" | "value" | "comma" | "first" };
  const stack: Frame[] = [];
  let i = 0;
  // Set from a closure, so kept in an object (TS cannot narrow a captured let).
  const state = { done: false };
  const ws = (): void => {
    while (i < text.length) {
      const c = text.charCodeAt(i);
      if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) i++;
      else break;
    }
  };
  const top = (): Frame | undefined => stack[stack.length - 1];
  const valueDone = (): void => {
    const f = top();
    if (f) f.expect = "comma";
    else state.done = true;
  };
  const describe = (c: string): string => (c === "" ? "end of input" : JSON.stringify(c));

  for (;;) {
    ws();
    if (i >= text.length) break;
    const c = text.charAt(i);
    const f = top();
    if (state.done) throw new ScanError(`unexpected ${describe(c)} after the end of the JSON value`, i);

    if (f && f.expect === "colon") {
      if (c !== ":") throw new ScanError(`expected ":" after the object key, found ${describe(c)}`, i);
      emit({ kind: ":", start: i, end: i + 1 });
      f.expect = "value";
      i++;
      continue;
    }
    if (f && f.expect === "comma") {
      if (c === ",") {
        emit({ kind: ",", start: i, end: i + 1 });
        f.expect = f.kind === "object" ? "key" : "value";
        i++;
        continue;
      }
      if ((c === "}" && f.kind === "object") || (c === "]" && f.kind === "array")) {
        emit({ kind: c, start: i, end: i + 1 });
        stack.pop();
        i++;
        valueDone();
        continue;
      }
      throw new ScanError(`expected "," or "${f.kind === "object" ? "}" : "]"}", found ${describe(c)}`, i);
    }
    // Expecting a key (objects) or a value.
    if (f && (f.expect === "key" || (f.expect === "first" && f.kind === "object"))) {
      if (c === "}" && f.expect === "first") {
        emit({ kind: "}", start: i, end: i + 1 });
        stack.pop();
        i++;
        valueDone();
        continue;
      }
      if (c !== '"') {
        throw new ScanError(f.expect === "key" && c === "}" ? "trailing comma before \"}\"" : `expected a string key, found ${describe(c)}`, i);
      }
      const start = i;
      i = scanString(text, i);
      emit({ kind: "string", start, end: i });
      onKey?.(text.slice(start, i), start);
      f.expect = "colon";
      continue;
    }
    if (f && f.kind === "array" && c === "]") {
      if (f.expect === "first") {
        emit({ kind: "]", start: i, end: i + 1 });
        stack.pop();
        i++;
        valueDone();
        continue;
      }
      throw new ScanError("trailing comma before \"]\"", i);
    }
    if (c === "{" || c === "[") {
      emit({ kind: c, start: i, end: i + 1 });
      stack.push({ kind: c === "{" ? "object" : "array", expect: "first" });
      i++;
      continue;
    }
    if (c === '"') {
      const start = i;
      i = scanString(text, i);
      emit({ kind: "string", start, end: i });
      valueDone();
      continue;
    }
    NUMBER.lastIndex = i;
    LITERAL.lastIndex = i;
    const num = c === "-" || (c >= "0" && c <= "9") ? NUMBER.exec(text) : null;
    if (num) {
      emit({ kind: "number", start: i, end: i + num[0].length });
      i += num[0].length;
      valueDone();
      continue;
    }
    const lit = LITERAL.exec(text);
    if (lit) {
      emit({ kind: "literal", start: i, end: i + lit[0].length });
      i += lit[0].length;
      valueDone();
      continue;
    }
    if (c === "'") throw new ScanError("strings must use double quotes", i);
    if (c === "/") throw new ScanError("comments are not allowed in JSON", i);
    throw new ScanError(`unexpected ${describe(c)}: expected a value`, i);
  }
  if (stack.length > 0) {
    const f = top();
    throw new ScanError(`unexpected end of input: "${f?.kind === "object" ? "}" : "]"}" missing`, text.length);
  }
  if (!state.done) throw new ScanError("empty input: expected a JSON value", text.length);
}

function scanString(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === 0x22) return i + 1;
    if (c === 0x5c) {
      const e = text.charAt(i + 1);
      if (e === "u") {
        if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) throw new ScanError("bad \\u escape: expected 4 hex digits", i);
        i += 6;
        continue;
      }
      if (!'"\\/bfnrt'.includes(e) || e === "") throw new ScanError(`bad escape "\\${e}"`, i);
      i += 2;
      continue;
    }
    if (c < 0x20) throw new ScanError("control character in string: escape it (e.g. \\n)", i);
    i++;
  }
  throw new ScanError("unterminated string", start);
}

function toError(text: string, e: ScanError): JsonError {
  return { message: e.message, offset: e.offset, ...lineCol(text, e.offset) };
}

/** Validates and reports duplicate keys, unsafe integers, key count and depth. */
export function checkJson(text: string): JsonCheck {
  interface Container {
    readonly kind: "object" | "array";
    readonly keys: Set<string>;
    index: number;
    key: string | undefined;
  }
  const stack: Container[] = [];
  const warnings: JsonWarning[] = [];
  let keys = 0;
  let maxDepth = 0;
  const seg = (k: string): string => (/^[A-Za-z_$][\w$]*$/.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`);
  const path = (): string =>
    "$" + stack.map((c) => (c.kind === "array" ? `[${String(c.index)}]` : c.key === undefined ? "" : seg(c.key))).join("");
  try {
    scan(
      text,
      (t) => {
        const top = stack[stack.length - 1];
        if (t.kind === "{" || t.kind === "[") {
          stack.push({ kind: t.kind === "{" ? "object" : "array", keys: new Set(), index: 0, key: undefined });
          maxDepth = Math.max(maxDepth, stack.length);
        } else if (t.kind === "}" || t.kind === "]") {
          stack.pop();
        } else if (t.kind === "," && top?.kind === "array") {
          top.index++;
        } else if (t.kind === "number") {
          const raw = text.slice(t.start, t.end);
          const digits = raw.replace("-", "");
          if (/^-?\d+$/.test(raw) && digits.length > SAFE_DIGITS && !Number.isSafeInteger(Number(raw))) {
            warnings.push({
              kind: "unsafe-integer",
              path: path(),
              line: lineCol(text, t.start).line,
              message: `${raw} is larger than JavaScript can represent exactly; parsers that use doubles will change it.`,
            });
          }
        }
      },
      (rawKey, at) => {
        keys++;
        const top = stack[stack.length - 1];
        if (!top) return;
        const key = JSON.parse(rawKey) as string;
        top.key = key;
        if (top.keys.has(key)) {
          warnings.push({
            kind: "duplicate-key",
            path: path(),
            line: lineCol(text, at).line,
            message: `Duplicate key "${key}": most parsers keep only the last value.`,
          });
        }
        top.keys.add(key);
      },
    );
  } catch (e) {
    if (e instanceof ScanError) return { ok: false, error: toError(text, e) };
    throw e;
  }
  return { ok: true, warnings, stats: { keys, maxDepth } };
}

export type FormatResult = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly error: JsonError };

/**
 * Re-emits tokens with new whitespace: `indent` spaces (or "\t"), or minified when 0. Values
 * are copied verbatim, so numbers, escapes, key order and duplicates are untouched.
 */
export function formatJson(text: string, indent: number | "\t" = 2): FormatResult {
  const unit = indent === "\t" ? "\t" : " ".repeat(indent);
  const pretty = indent === "\t" || indent > 0;
  const out: string[] = [];
  let depth = 0;
  let prev: TokenKind | undefined;
  const nl = (): void => {
    out.push("\n", unit.repeat(depth));
  };
  try {
    scan(text, (t) => {
      const raw = text.slice(t.start, t.end);
      if (!pretty) {
        out.push(raw);
        prev = t.kind;
        return;
      }
      if (t.kind === "}" || t.kind === "]") {
        depth--;
        if (prev !== "{" && prev !== "[") nl();
        out.push(raw);
      } else if (t.kind === ",") {
        out.push(",");
        nl();
      } else if (t.kind === ":") {
        out.push(": ");
      } else {
        if (prev === "{" || prev === "[") nl();
        out.push(raw);
        if (t.kind === "{" || t.kind === "[") depth++;
      }
      prev = t.kind;
    });
  } catch (e) {
    if (e instanceof ScanError) return { ok: false, error: toError(text, e) };
    throw e;
  }
  return { ok: true, text: out.join("") };
}

export const minifyJson = (text: string): FormatResult => formatJson(text, 0);
