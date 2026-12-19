// Regex flavours (FR-TB-3): JavaScript, PCRE, Python and RE2 behind one interface. This module
// is pure: JavaScript runs on the platform engine and Python is EMULATED by translating its
// syntax to the JavaScript engine. PCRE and RE2 run as WebAssembly (see regex-engines.ts).

import { findMatches } from "./regex.js";
import type { MatchResult } from "./regex.js";

export type RegexFlavor = "javascript" | "pcre" | "python" | "re2";

export const REGEX_FLAVORS: readonly RegexFlavor[] = ["javascript", "pcre", "python", "re2"];

export const REGEX_FLAVOR_NAMES: Readonly<Record<RegexFlavor, string>> = {
  javascript: "JavaScript",
  pcre: "PCRE2",
  python: "Python (emulated)",
  re2: "RE2 / Go",
};

export interface FlavorRun {
  readonly result: MatchResult;
  /** Flavour-specific notes shown with the result (emulation limits, guarantees). */
  readonly notes: readonly string[];
  /**
   * The pattern in JavaScript syntax, for the explanation and ReDoS check; undefined when the
   * flavour's syntax cannot be explained that way.
   */
  readonly explainSource?: string;
}

export interface FlavorEngine {
  readonly flavor: RegexFlavor;
  run(source: string, flags: string, text: string, limit: number, replacement?: string): FlavorRun;
}

export const javascriptEngine: FlavorEngine = {
  flavor: "javascript",
  run: (source, flags, text, limit, replacement) => ({
    result: findMatches(source, flags, text, limit, replacement),
    notes: [],
    explainSource: source,
  }),
};

// ── Python emulation ───────────────────────────────────────────────────────────────────────

export type PythonTranslation =
  | { readonly ok: true; readonly source: string; readonly flags: string; readonly notes: readonly string[] }
  | { readonly ok: false; readonly error: string; readonly offset: number };

const PY_FLAG_LETTERS = /^[aimsux]*$/;
/** Characters that must stay escaped in a JavaScript `u` pattern. */
const JS_SYNTAX = new Set(["^", "$", "\\", ".", "*", "+", "?", "(", ")", "[", "]", "{", "}", "|", "/"]);
const ANY = "[\\s\\S]";
const QUANTIFIER_BRACE = /^\{\d*(?:,\d*)?\}/;

function stripVerbose(p: string): string {
  let out = "";
  let inClass = false;
  for (let i = 0; i < p.length; i++) {
    const c = p[i] ?? "";
    if (c === "\\") {
      out += c + (p[i + 1] ?? "");
      i++;
      continue;
    }
    if (inClass) {
      if (c === "]") inClass = false;
      out += c;
      continue;
    }
    if (c === "[") {
      inClass = true;
      out += c;
      if (p[i + 1] === "^") out += p[++i] ?? "";
      if (p[i + 1] === "]") out += p[++i] ?? "";
      continue;
    }
    if (/\s/.test(c)) continue;
    if (c === "#") {
      while (i < p.length && p[i] !== "\n") i++;
      continue;
    }
    out += c;
  }
  return out;
}

/**
 * Translates a Python `re` pattern to an equivalent JavaScript `u` pattern, or explains why
 * that is not possible. `flags` are Python's letters: a (ASCII), i, m, s, u, x.
 */
export function translatePython(pattern: string, flags = ""): PythonTranslation {
  const fail = (error: string, offset: number): PythonTranslation => ({ ok: false, error, offset });
  let p = pattern;
  let f = flags.replace(/g/g, "");
  // Global inline flags at the start: (?aimsx)
  for (let m = /^\(\?([aiLmsux]+)\)/.exec(p); m; m = /^\(\?([aiLmsux]+)\)/.exec(p)) {
    f += m[1] ?? "";
    p = p.slice(m[0].length);
  }
  if (f.includes("L")) return fail("The L (locale) flag only applies to bytes patterns.", 0);
  if (!PY_FLAG_LETTERS.test(f)) return fail(`Unknown Python flags "${f}". Use a, i, m, s, u or x.`, 0);
  const ascii = f.includes("a");
  if (f.includes("x")) p = stripVerbose(p);

  const notes = new Set<string>(["Emulated: Python syntax is translated to the JavaScript engine. Differences are listed here."]);
  let out = "";
  let inClass = false;
  let classStart = false;
  for (let i = 0; i < p.length; i++) {
    const c = p[i] ?? "";
    if (c === "\\") {
      const e = p[i + 1];
      if (e === undefined) return fail("Pattern ends with a lone backslash.", i);
      i++;
      if (e === "A" && !inClass) out += `(?<!${ANY})`;
      else if (e === "Z" && !inClass) out += `(?!${ANY})`;
      else if (e === "d") out += ascii ? "\\d" : "\\p{Nd}";
      else if (e === "D") out += ascii ? "\\D" : "\\P{Nd}";
      else if (e === "w") out += ascii ? "\\w" : inClass ? "\\p{L}\\p{N}_" : "[\\p{L}\\p{N}_]";
      else if (e === "W") {
        if (ascii) out += "\\W";
        else if (inClass) return fail("\\W inside a character class cannot be emulated with Unicode word characters.", i - 1);
        else out += "[^\\p{L}\\p{N}_]";
      } else if (e === "b" || e === "B") {
        out += `\\${e}`;
        if (!ascii && !inClass) notes.add("\\b and \\B use ASCII word characters in this emulation; Python uses Unicode ones.");
      } else if (e === "N") return fail("Named Unicode escapes (\\N{...}) are not supported in the emulation.", i - 1);
      else if (e === "U") {
        const hex = /^[0-9a-fA-F]{8}/.exec(p.slice(i + 1))?.[0];
        if (hex === undefined) return fail("\\U needs exactly 8 hex digits.", i - 1);
        out += `\\u{${hex}}`;
        i += 8;
      } else if (/[0-9A-Za-z]/.test(e)) out += `\\${e}`; // \d-style classes, \n, \1, \x41, A …
      else out += JS_SYNTAX.has(e) || (inClass && e === "-") ? `\\${e}` : e; // Python allows escaping any punctuation
      classStart = false;
      continue;
    }

    if (inClass) {
      if (c === "]" && !classStart) inClass = false;
      else if (c === "[" || (c === "]" && classStart)) {
        out += `\\${c}`;
        classStart = false;
        continue;
      }
      out += c;
      classStart = false;
      continue;
    }

    if (c === "[") {
      inClass = true;
      out += c;
      if (p[i + 1] === "^") out += p[++i] ?? "";
      classStart = true; // a "]" right here is a literal in Python
      continue;
    }

    if (c === "(" && p[i + 1] === "?") {
      const rest = p.slice(i + 2);
      if (rest.startsWith("P<")) {
        out += "(?<";
        i += 3;
        continue;
      }
      const backref = /^P=(\w+)\)/.exec(rest);
      if (backref?.[1]) {
        out += `\\k<${backref[1]}>`;
        i += 2 + backref[0].length - 1;
        continue;
      }
      if (rest.startsWith("#")) {
        const close = p.indexOf(")", i);
        if (close === -1) return fail("Unterminated comment group.", i);
        i = close;
        continue;
      }
      if (rest.startsWith(">")) return fail("Atomic groups (?>...) are not supported in the emulation.", i);
      if (rest.startsWith("(")) return fail("Conditional groups (?(id)yes|no) are not supported in the emulation.", i);
      if (/^[aiLmsux]+\)/.test(rest)) return fail("Global flags like (?i) must be at the start of the pattern.", i);
      out += c;
      continue;
    }

    if ((c === "*" || c === "+" || c === "?" || c === "}") && p[i + 1] === "+") {
      return fail("Possessive quantifiers (*+, ++, ?+, {m,n}+) are not supported in the emulation.", i);
    }

    if (c === "{") {
      const brace = QUANTIFIER_BRACE.exec(p.slice(i))?.[0];
      if (brace === undefined || brace === "{}" || brace === "{,}") {
        out += "\\{"; // Python treats a non-quantifier brace as a literal
        continue;
      }
      out += brace.startsWith("{,") ? `{0${brace.slice(1)}` : brace;
      i += brace.length - 1;
      continue;
    }
    if (c === "}") {
      out += "\\}";
      continue;
    }
    if (c === "$" && !f.includes("m")) {
      // Python's $ also matches just before a final newline.
      out += `(?=\\n?(?!${ANY}))`;
      continue;
    }
    out += c;
  }
  if (inClass) return fail("Unterminated character class.", pattern.length);

  const jsFlags = `u${f.includes("i") ? "i" : ""}${f.includes("m") ? "m" : ""}${f.includes("s") ? "s" : ""}`;
  return { ok: true, source: out, flags: jsFlags, notes: [...notes] };
}

/** Python replacement syntax (\1, \g<1>, \g<name>, \n) to JavaScript's ($1, $<name>). */
export function translatePythonReplacement(rep: string): string {
  const NL = String.fromCharCode(10);
  const TAB = String.fromCharCode(9);
  let out = "";
  for (let i = 0; i < rep.length; i++) {
    const c = rep[i] ?? "";
    if (c === "$") {
      out += "$$";
      continue;
    }
    if (c !== "\\") {
      out += c;
      continue;
    }
    const rest = rep.slice(i + 1);
    const g = /^g<(\w+)>/.exec(rest);
    const num = /^\d{1,2}/.exec(rest);
    if (g?.[1]) {
      out += /^\d+$/.test(g[1]) ? `$${g[1]}` : `$<${g[1]}>`;
      i += g[0].length;
    } else if (num) {
      out += `$${num[0]}`;
      i += num[0].length;
    } else if (rest.startsWith("n")) {
      out += NL;
      i++;
    } else if (rest.startsWith("t")) {
      out += TAB;
      i++;
    } else if (rest.startsWith("\\")) {
      out += "\\";
      i++;
    } else {
      out += c;
    }
  }
  return out;
}

export const pythonEngine: FlavorEngine = {
  flavor: "python",
  run(source, flags, text, limit, replacement) {
    const t = translatePython(source, flags);
    if (!t.ok) return { result: { ok: false, error: `Column ${String(t.offset + 1)}: ${t.error}` }, notes: [] };
    // re.finditer / re.sub: every match, every replacement.
    const rep = replacement === undefined ? undefined : translatePythonReplacement(replacement);
    return { result: findMatches(t.source, `g${t.flags}`, text, limit, rep), notes: t.notes, explainSource: t.source };
  },
};
