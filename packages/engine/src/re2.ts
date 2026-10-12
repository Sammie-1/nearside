// Static check that a JavaScript regex source stays inside the RE2-compatible subset
// (CLAUDE.md § Detection rules, PRD open question 3). Built-in rules run on V8 today;
// keeping them RE2-clean means a WASM port, and linear-time matching, stays possible.

export interface Re2Issue {
  readonly index: number;
  readonly message: string;
}

/** Returns every construct RE2 cannot run; empty means compatible. */
export function findRe2Issues(source: string): Re2Issue[] {
  const issues: Re2Issue[] = [];
  let inClass = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === "\\") {
      const next = source[i + 1] ?? "";
      if (!inClass && /[1-9]/.test(next)) {
        issues.push({ index: i, message: "backreference (\\N) is not supported by RE2" });
      } else if (!inClass && next === "k" && source[i + 2] === "<") {
        issues.push({ index: i, message: "named backreference (\\k<name>) is not supported by RE2" });
      }
      i++; // skip the escaped character
      continue;
    }
    if (inClass) {
      if (ch === "]") inClass = false;
      continue;
    }
    if (ch === "[") {
      inClass = true;
      // JS reads `[]` as "match nothing" and `[^]` as "match anything"; RE2 reads a leading `]`
      // as a literal. Same source, different meaning, so reject it.
      const first = source[i + 1] === "^" ? source[i + 2] : source[i + 1];
      if (first === "]") {
        issues.push({ index: i, message: "[] / [^] mean different things in JS and RE2" });
      }
      continue;
    }
    if (ch === "(" && source[i + 1] === "?") {
      const rest = source.slice(i + 2, i + 4);
      if (rest.startsWith("=") || rest.startsWith("!")) {
        issues.push({ index: i, message: "lookahead is not supported by RE2" });
      } else if (rest === "<=" || rest === "<!") {
        issues.push({ index: i, message: "lookbehind is not supported by RE2" });
      }
    }
  }
  return issues;
}
