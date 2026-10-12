// Placeholder grammar `<TYPE_N>` (FR-RH-1) and handling of placeholder-shaped text already
// present in a paste (FR-DET-5, PRD § Collision and escaping rules).

import type { Span } from "./types.js";

/** U+200B ZERO WIDTH SPACE, inserted after `<` to escape placeholder-shaped literals. */
export const ESCAPE_CHAR = "\u200B";

export function formatPlaceholder(type: string, n: number): string {
  return `<${type}_${String(n)}>`;
}

export interface ParsedPlaceholder {
  readonly type: string;
  readonly n: number;
}

const EXACT = /^<([A-Z][A-Z0-9_]*)_([1-9][0-9]*)>$/;

/** Parses a canonical placeholder such as `<EMAIL_2>`; `undefined` for anything else. */
export function parsePlaceholder(text: string): ParsedPlaceholder | undefined {
  const m = EXACT.exec(text);
  if (!m?.[1] || !m[2]) return undefined;
  return { type: m[1], n: Number(m[2]) };
}

/** `<`, any number of escape chars, then `TYPE_N>`. Group 1: escapes, 2: TYPE, 3: N. */
const LITERAL = /<(\u200B*)([A-Z][A-Z0-9_]*)_([0-9]+)>/g;

export interface PlaceholderLiteral extends Span {
  readonly type: string;
  readonly n: number;
  /** Number of escape chars after `<`; 0 means it looks exactly like a live placeholder. */
  readonly escapes: number;
}

export function findPlaceholderLiterals(text: string): PlaceholderLiteral[] {
  const out: PlaceholderLiteral[] = [];
  for (const m of text.matchAll(LITERAL)) {
    const escapes = m[1]?.length ?? 0;
    const type = m[2] ?? "";
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      type,
      n: Number(m[3]),
      escapes,
    });
  }
  return out;
}

/**
 * Adds one escape char to every placeholder-shaped literal. Exactly inverted by
 * {@link unescapeLiterals}, including for text that already contains escape chars.
 */
export function escapeLiterals(text: string): string {
  return text.replace(LITERAL, (whole) => `<${ESCAPE_CHAR}${whole.slice(1)}`);
}

/** Removes one escape char from every escaped literal (copy-out direction). */
export function unescapeLiterals(text: string): string {
  return text.replace(LITERAL, (whole, escapes: string) =>
    escapes.length > 0 ? `<${whole.slice(2)}` : whole,
  );
}

/**
 * Bare or bracketed `TYPE_N` in any case, as a whole word. Rehydration tolerates these
 * mutations (FR-RH-6), so they must reserve their number too.
 */
const RESERVATION = /\b([A-Za-z][A-Za-z0-9_]*)_([0-9]+)\b/g;

/** Counters never get near this; larger literals cannot collide and are ignored. */
export const MAX_RESERVED_N = 1_000_000;

/**
 * Highest `N` per type among `TYPE_N`-shaped words in `text`, restricted to `types`.
 * Restricting to known types keeps arbitrary user identifiers out of scope counters.
 */
export function reservedNumbers(text: string, types: ReadonlySet<string>): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of text.matchAll(RESERVATION)) {
    const type = m[1]?.toUpperCase();
    if (type === undefined || !types.has(type)) continue;
    const n = Number(m[2]);
    if (n > MAX_RESERVED_N) continue;
    if (n > (out.get(type) ?? 0)) out.set(type, n);
  }
  return out;
}
