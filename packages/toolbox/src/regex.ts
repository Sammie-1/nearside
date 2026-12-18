// Regex tool, JavaScript flavour (FR-TB-3, FR-TB-9; PRD § Toolbox): parse a pattern into an
// AST, explain every node deterministically (the grounding the model may only rephrase),
// statically flag ReDoS-prone shapes, and list matches and a substitution preview.
// Matching a user pattern can backtrack catastrophically: callers must run findMatches in a
// Worker they can terminate. PCRE / Python / RE2 flavours come later via WASM engines.
// Pure and DOM-free.

export type Node =
  | { readonly type: "alternation"; readonly start: number; readonly end: number; readonly branches: readonly Node[] }
  | { readonly type: "sequence"; readonly start: number; readonly end: number; readonly items: readonly Node[] }
  | {
      readonly type: "group";
      readonly start: number;
      readonly end: number;
      readonly kind: "capture" | "named" | "noncapture" | "lookahead" | "negative-lookahead" | "lookbehind" | "negative-lookbehind";
      readonly name?: string;
      readonly index?: number;
      readonly body: Node;
    }
  | {
      readonly type: "quantifier";
      readonly start: number;
      readonly end: number;
      readonly min: number;
      readonly max: number; // Infinity for unbounded
      readonly lazy: boolean;
      readonly body: Node;
    }
  | { readonly type: "class"; readonly start: number; readonly end: number; readonly negated: boolean; readonly raw: string }
  | { readonly type: "escape"; readonly start: number; readonly end: number; readonly raw: string }
  | { readonly type: "literal"; readonly start: number; readonly end: number; readonly value: string }
  | { readonly type: "dot"; readonly start: number; readonly end: number }
  | { readonly type: "anchor"; readonly start: number; readonly end: number; readonly raw: string }
  | { readonly type: "backref"; readonly start: number; readonly end: number; readonly ref: string };

export type RegexParseResult = { readonly ok: true; readonly ast: Node; readonly groups: number } | { readonly ok: false; readonly error: string; readonly offset: number };

class RegexSyntaxError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(message);
  }
}

/** Parses JavaScript regex syntax (u-mode escapes included) into an AST. */
export function parseRegex(source: string): RegexParseResult {
  let i = 0;
  let groups = 0;

  const peek = (): string => source.charAt(i);

  function alternation(): Node {
    const start = i;
    const branches = [sequence()];
    while (peek() === "|") {
      i++;
      branches.push(sequence());
    }
    return branches.length === 1 ? (branches[0] as Node) : { type: "alternation", start, end: i, branches };
  }

  function sequence(): Node {
    const start = i;
    const items: Node[] = [];
    while (i < source.length && peek() !== "|" && peek() !== ")") {
      let atom = term();
      atom = quantify(atom);
      items.push(atom);
    }
    return items.length === 1 ? (items[0] as Node) : { type: "sequence", start, end: i, items };
  }

  function quantify(atom: Node): Node {
    const start = atom.start;
    let min: number;
    let max: number;
    const c = peek();
    if (c === "*") [min, max] = [0, Infinity];
    else if (c === "+") [min, max] = [1, Infinity];
    else if (c === "?") [min, max] = [0, 1];
    else if (c === "{") {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(source.slice(i));
      if (!m) return atom; // a literal "{" in non-u mode
      min = Number(m[1]);
      max = m[2] === undefined ? min : m[3] === "" ? Infinity : Number(m[3]);
      if (max < min) throw new RegexSyntaxError("numbers out of order in {} quantifier", i);
      i += m[0].length - 1;
    } else {
      return atom;
    }
    if (atom.type === "anchor" || (atom.type === "group" && atom.kind.includes("look") && atom.kind.includes("behind"))) {
      throw new RegexSyntaxError("nothing to repeat", i);
    }
    i++;
    const lazy = peek() === "?";
    if (lazy) i++;
    if ("*+?".includes(peek()) && peek() !== "") throw new RegexSyntaxError("nothing to repeat", i);
    return { type: "quantifier", start, end: i, min, max, lazy, body: atom };
  }

  function term(): Node {
    const start = i;
    const c = peek();
    if (c === "(") {
      i++;
      let kind: Extract<Node, { type: "group" }>["kind"] = "capture";
      let name: string | undefined;
      if (source.startsWith("?:", i)) [kind, i] = ["noncapture", i + 2];
      else if (source.startsWith("?=", i)) [kind, i] = ["lookahead", i + 2];
      else if (source.startsWith("?!", i)) [kind, i] = ["negative-lookahead", i + 2];
      else if (source.startsWith("?<=", i)) [kind, i] = ["lookbehind", i + 3];
      else if (source.startsWith("?<!", i)) [kind, i] = ["negative-lookbehind", i + 3];
      else if (source.startsWith("?<", i)) {
        const m = /^\?<([A-Za-z_$][\w$]*)>/.exec(source.slice(i));
        if (!m) throw new RegexSyntaxError("invalid group name", i);
        [kind, name, i] = ["named", m[1], i + m[0].length];
      } else if (peek() === "?") throw new RegexSyntaxError("invalid group", i);
      const index = kind === "capture" || kind === "named" ? ++groups : undefined;
      const body = alternation();
      if (peek() !== ")") throw new RegexSyntaxError("unterminated group", start);
      i++;
      return { type: "group", start, end: i, kind, ...(name === undefined ? {} : { name }), ...(index === undefined ? {} : { index }), body };
    }
    if (c === ")") throw new RegexSyntaxError("unmatched \")\"", i);
    if (c === "[") {
      i++;
      const negated = peek() === "^";
      if (negated) i++;
      while (i < source.length && peek() !== "]") i += peek() === "\\" ? 2 : 1;
      if (peek() !== "]") throw new RegexSyntaxError("unterminated character class", start);
      i++;
      return { type: "class", start, end: i, negated, raw: source.slice(start, i) };
    }
    if (c === "\\") {
      const e = source.charAt(i + 1);
      if (e === "") throw new RegexSyntaxError("\\ at end of pattern", i);
      if (e === "b" || e === "B") return ((i += 2), { type: "anchor", start, end: i, raw: `\\${e}` });
      if (/[1-9]/.test(e)) {
        const m = /^\d+/.exec(source.slice(i + 1));
        i += 1 + (m?.[0].length ?? 1);
        return { type: "backref", start, end: i, ref: m?.[0] ?? e };
      }
      if (e === "k") {
        const m = /^k<([A-Za-z_$][\w$]*)>/.exec(source.slice(i + 1));
        if (m) {
          i += 1 + m[0].length;
          return { type: "backref", start, end: i, ref: m[1] ?? "" };
        }
      }
      const m = /^(?:u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|c[A-Za-z]|[pP]\{[^}]+\}|0|.)/s.exec(source.slice(i + 1));
      i += 1 + (m?.[0].length ?? 1);
      return { type: "escape", start, end: i, raw: source.slice(start, i) };
    }
    if (c === "^" || c === "$") return ((i += 1), { type: "anchor", start, end: i, raw: c });
    if (c === ".") return ((i += 1), { type: "dot", start, end: i });
    if ("*+?".includes(c)) throw new RegexSyntaxError("nothing to repeat", i);
    i += 1;
    return { type: "literal", start, end: i, value: c };
  }

  try {
    const ast = alternation();
    if (i < source.length) throw new RegexSyntaxError("unmatched \")\"", i);
    return { ok: true, ast, groups };
  } catch (e) {
    if (e instanceof RegexSyntaxError) return { ok: false, error: e.message, offset: e.offset };
    throw e;
  }
}

// ── ReDoS (static) ──────────────────────────────────────────────────────────────────────

export interface RedosWarning {
  readonly severity: "high" | "medium";
  readonly start: number;
  readonly end: number;
  readonly message: string;
}

/** Can the node match more than one character in a single repetition? */
const unbounded = (n: Node): boolean => n.type === "quantifier" && n.max === Infinity;

/** Rough first-character class of a node, for overlap tests. "any" means unknown/broad. */
function firstChars(n: Node): string {
  switch (n.type) {
    case "literal":
      return n.value;
    case "escape":
      return /^\\[dDwWsS]$/.test(n.raw) ? n.raw : "any";
    case "class":
    case "dot":
      return "any";
    case "group":
      return firstChars(n.body);
    case "quantifier":
      return firstChars(n.body);
    case "sequence": {
      const first = n.items.find((it) => it.type !== "anchor");
      return first ? firstChars(first) : "";
    }
    case "alternation":
      return n.branches.map(firstChars).join("|");
    default:
      return "";
  }
}

function overlap(a: string, b: string): boolean {
  if (a === "" || b === "") return false;
  if (a === "any" || b === "any" || a.includes("any") || b.includes("any")) return true;
  const wordy = (x: string): boolean => /\\[wd]/.test(x) || /^[A-Za-z0-9_]$/.test(x);
  if (a === b) return true;
  if (wordy(a) && wordy(b) && (a.startsWith("\\") || b.startsWith("\\"))) return true;
  return a.split("|").some((x) => b.split("|").includes(x));
}

function containsUnbounded(n: Node): boolean {
  if (unbounded(n)) return true;
  switch (n.type) {
    case "group":
    case "quantifier":
      return containsUnbounded(n.body);
    case "sequence":
      return n.items.some(containsUnbounded);
    case "alternation":
      return n.branches.some(containsUnbounded);
    default:
      return false;
  }
}

/** Static checks for catastrophic backtracking (FR-TB-9's ReDoS check). */
export function checkRedos(ast: Node): RedosWarning[] {
  const out: RedosWarning[] = [];
  const visit = (n: Node): void => {
    if (n.type === "quantifier" && n.max > 1) {
      if (containsUnbounded(n.body)) {
        out.push({ severity: "high", start: n.start, end: n.end, message: "Nested quantifier: a repeated group that itself repeats can backtrack exponentially, e.g. (a+)+." });
      } else {
        const inner = n.body.type === "group" ? n.body.body : n.body;
        if (inner.type === "alternation") {
          const firsts = inner.branches.map(firstChars);
          if (firsts.some((a, i) => firsts.some((b, j) => j > i && overlap(a, b)))) {
            out.push({ severity: "high", start: n.start, end: n.end, message: "Repeated alternation whose branches can match the same text, e.g. (\\w|\\d)+: exponential backtracking." });
          }
        }
      }
    }
    if (n.type === "sequence") {
      for (let k = 0; k + 1 < n.items.length; k++) {
        const a = n.items[k];
        const b = n.items[k + 1];
        if (a && b && unbounded(a) && unbounded(b) && overlap(firstChars(a), firstChars(b))) {
          out.push({ severity: "medium", start: a.start, end: b.end, message: "Adjacent repeats over overlapping characters, e.g. \\d+\\d+ or .*.*: polynomial backtracking on long non-matching input." });
        }
      }
    }
    if (n.type === "group" || n.type === "quantifier") visit(n.body);
    if (n.type === "sequence") n.items.forEach(visit);
    if (n.type === "alternation") n.branches.forEach(visit);
  };
  visit(ast);
  return out;
}

// ── Explanation ─────────────────────────────────────────────────────────────────────────

export interface ExplainLine {
  readonly depth: number;
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

const ESCAPES: Readonly<Record<string, string>> = {
  "\\d": "a digit (0–9)",
  "\\D": "any character except a digit",
  "\\w": "a word character (letter, digit or underscore)",
  "\\W": "any character except a word character",
  "\\s": "a whitespace character",
  "\\S": "any character except whitespace",
  "\\n": "a newline",
  "\\r": "a carriage return",
  "\\t": "a tab",
  "\\0": "a NUL character",
};

function quantText(min: number, max: number, lazy: boolean): string {
  const base =
    max === Infinity
      ? min === 0
        ? "zero or more times"
        : min === 1
          ? "one or more times"
          : `${String(min)} or more times`
      : min === max
        ? `exactly ${String(min)} time${min === 1 ? "" : "s"}`
        : min === 0 && max === 1
          ? "optionally"
          : `between ${String(min)} and ${String(max)} times`;
  return `${base}${lazy ? " (as few as possible)" : ""}`;
}

/** One line per AST node, nested by depth: the deterministic explanation. */
export function explainRegex(ast: Node): ExplainLine[] {
  const out: ExplainLine[] = [];
  const line = (n: Node, depth: number, text: string): void => {
    out.push({ depth, start: n.start, end: n.end, text });
  };
  const visit = (n: Node, depth: number): void => {
    switch (n.type) {
      case "literal":
        line(n, depth, `the character ${JSON.stringify(n.value)}`);
        return;
      case "dot":
        line(n, depth, "any character except a line break");
        return;
      case "escape": {
        const known = ESCAPES[n.raw];
        if (known) line(n, depth, known);
        else if (/^\\[pP]\{/.test(n.raw)) line(n, depth, `${n.raw.startsWith("\\P") ? "any character not in" : "a character in"} the Unicode category ${n.raw.slice(3, -1)}`);
        else if (/^\\[ux]/.test(n.raw)) line(n, depth, `the character code ${n.raw.slice(2).replace(/[{}]/g, "")} (hex)`);
        else line(n, depth, `the character ${JSON.stringify(n.raw.slice(1))}`);
        return;
      }
      case "class":
        line(n, depth, `${n.negated ? "any character not in" : "one character from"} the set ${n.raw}`);
        return;
      case "anchor":
        line(n, depth, n.raw === "^" ? "the start of the input (or line, with the m flag)" : n.raw === "$" ? "the end of the input (or line, with the m flag)" : n.raw === "\\b" ? "a word boundary" : "a position that is not a word boundary");
        return;
      case "backref":
        line(n, depth, `the same text that group ${n.ref} matched`);
        return;
      case "quantifier":
        line(n, depth, `${quantText(n.min, n.max, n.lazy)}:`);
        visit(n.body, depth + 1);
        return;
      case "group": {
        const label =
          n.kind === "capture"
            ? `capture group ${String(n.index)}:`
            : n.kind === "named"
              ? `capture group "${n.name ?? ""}" (${String(n.index)}):`
              : n.kind === "noncapture"
                ? "group (not captured):"
                : n.kind === "lookahead"
                  ? "followed by (not consumed):"
                  : n.kind === "negative-lookahead"
                    ? "not followed by:"
                    : n.kind === "lookbehind"
                      ? "preceded by:"
                      : "not preceded by:";
        line(n, depth, label);
        visit(n.body, depth + 1);
        return;
      }
      case "sequence":
        n.items.forEach((it) => {
          visit(it, depth);
        });
        return;
      case "alternation":
        line(n, depth, `one of ${String(n.branches.length)} alternatives:`);
        n.branches.forEach((b, k) => {
          out.push({ depth: depth + 1, start: b.start, end: b.end, text: `alternative ${String(k + 1)}:` });
          visit(b, depth + 2);
        });
        return;
    }
  };
  visit(ast, 0);
  return out;
}

// ── Matching ────────────────────────────────────────────────────────────────────────────

export interface RegexMatch {
  readonly index: number;
  readonly end: number;
  readonly text: string;
  /** Numbered groups; undefined when a group did not participate. */
  readonly groups: readonly (string | undefined)[];
  readonly named: Readonly<Record<string, string | undefined>>;
}

export type MatchResult =
  | { readonly ok: true; readonly matches: readonly RegexMatch[]; readonly truncated: boolean; readonly replaced?: string }
  | { readonly ok: false; readonly error: string };

const VALID_FLAGS = /^[dgimsuyv]*$/;

/**
 * All matches (at most `limit`) of `source` with `flags` in `text`, plus the substitution
 * preview when `replacement` is given. Run in a Worker: user patterns can hang.
 */
export function findMatches(source: string, flags: string, text: string, limit = 1000, replacement?: string): MatchResult {
  if (!VALID_FLAGS.test(flags) || new Set(flags).size !== flags.length) return { ok: false, error: `invalid flags "${flags}"` };
  let re: RegExp;
  try {
    re = new RegExp(source, flags.includes("g") ? flags : `${flags}g`);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "invalid pattern" };
  }
  const matches: RegexMatch[] = [];
  let truncated = false;
  for (const m of text.matchAll(re)) {
    if (matches.length >= limit) {
      truncated = true;
      break;
    }
    matches.push({
      index: m.index,
      end: m.index + m[0].length,
      text: m[0],
      groups: m.slice(1),
      named: { ...(m.groups ?? {}) },
    });
  }
  if (replacement === undefined) return { ok: true, matches, truncated };
  const once = new RegExp(source, flags);
  return { ok: true, matches, truncated, replaced: text.replace(flags.includes("g") ? re : once, replacement) };
}
