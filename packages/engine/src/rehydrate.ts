// Rehydration matching (FR-RH-3/4/6/7; PRD § Rehydration matching): find placeholders in an
// AI answer, tolerating the ways models mangle them, and swap in originals from the vault.
// Used for the restore overlay, copy-out and the web app restore pane. Pure: the caller
// passes the decrypted map (Vault.originals) and must keep the result in extension contexts.
//
// | AI output form                          | Result                                  |
// |-----------------------------------------|-----------------------------------------|
// | `<API_KEY_1>`, `<api_key_1>`            | restored                                |
// | `&lt;API_KEY_1&gt;`, `\<API\_KEY\_1\>`  | restored (HTML / markdown escaped)      |
// | `API_KEY_1`, `API\_KEY\_1` (whole word) | restored if in the vault (upper case)   |
// | `<API_KEY_7>` not in the vault          | unknown, highlighted, text unchanged    |
// | `<API_KEY>` with one API_KEY in vault   | offer, not applied                      |
// | `<\u200BEMAIL_1>` (user's own literal)  | literal, one escape char removed        |
// Inline code and fenced blocks need nothing special: matching is on text.

import { ESCAPE_CHAR } from "./placeholder.js";
import { ENTITY_TYPES } from "./types.js";

export type SegmentKind = "text" | "restored" | "unknown" | "offer" | "literal";

export interface Segment {
  readonly kind: SegmentKind;
  /** Text to display / copy for this segment (the original value when restored). */
  readonly text: string;
  /** Canonical placeholder, for restored, unknown and offer segments. */
  readonly placeholder?: string;
}

export interface Rehydration {
  /** Concatenated segment text: what copy-out writes to the clipboard. */
  readonly text: string;
  /** Adjacent text segments are merged. */
  readonly segments: readonly Segment[];
  readonly restored: number;
  readonly unknown: number;
}

// Opener, escape chars, a TYPE_N-ish token (markdown may escape each "_"), closer.
const FORM = /(<|&lt;|\\<)?(\u200B*)([A-Za-z][A-Za-z0-9]*(?:\\?_[A-Za-z0-9]+)*)(>|&gt;|\\>)?/g;
const NUMBERED = /^([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*)_([1-9][0-9]*)$/;
const TYPE_ONLY = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;
const WORD_CHAR = /[A-Za-z0-9_\\]/;
const KNOWN_TYPES: ReadonlySet<string> = new Set(ENTITY_TYPES);

export function rehydrate(text: string, originals: ReadonlyMap<string, string>): Rehydration {
  const segments: Segment[] = [];
  let restored = 0;
  let unknown = 0;
  const vaultTypes = new Map<string, string[]>();
  for (const ph of originals.keys()) {
    const m = /^<(.+)_[0-9]+>$/.exec(ph);
    if (m?.[1] !== undefined) {
      const list = vaultTypes.get(m[1]) ?? [];
      list.push(ph);
      vaultTypes.set(m[1], list);
    }
  }
  const isKnownType = (t: string): boolean => KNOWN_TYPES.has(t) || t.startsWith("CUSTOM_") || vaultTypes.has(t);

  const push = (kind: SegmentKind, s: string, placeholder?: string): void => {
    if (s === "") return;
    const last = segments.at(-1);
    if (kind === "text" && last?.kind === "text") {
      segments[segments.length - 1] = { kind, text: last.text + s };
      return;
    }
    segments.push(placeholder === undefined ? { kind, text: s } : { kind, text: s, placeholder });
  };

  let pos = 0;
  for (const m of text.matchAll(FORM)) {
    const whole = m[0];
    const start = m.index;
    const open = m[1] ?? "";
    const escapes = m[2] ?? "";
    const token = m[3] ?? "";
    const close = m[4] ?? "";
    const bracketed = open !== "" && close !== "";
    const normalized = token.replace(/\\_/g, "_");
    const upper = normalized.toUpperCase();

    // A one-sided bracket is just text next to a bare token.
    const lead = bracketed ? "" : open;
    const trail = bracketed ? "" : close;
    const tokenStart = start + (bracketed ? 0 : open.length + escapes.length);
    const tokenEnd = start + whole.length - (bracketed ? 0 : close.length);
    const before = text.charAt(tokenStart - 1);
    const after = text.charAt(tokenEnd);
    const wholeWord = bracketed || ((lead !== "" || !WORD_CHAR.test(before)) && (trail !== "" || !WORD_CHAR.test(after)));

    let kind: SegmentKind = "text";
    let out = whole;
    let placeholder: string | undefined;
    const numbered = NUMBERED.exec(upper);

    if (escapes !== "" && open !== "") {
      // The user's own placeholder-shaped text: never restored; drop one escape char.
      kind = "literal";
      out = open + escapes.slice(ESCAPE_CHAR.length) + token + close;
    } else if (escapes === "" && numbered && wholeWord) {
      const canonical = `<${upper}>`;
      const value = originals.get(canonical);
      if (value !== undefined && (bracketed || normalized === upper)) {
        kind = "restored";
        out = value;
        placeholder = canonical;
        restored++;
      } else if (value === undefined && bracketed && isKnownType(numbered[1] ?? "")) {
        kind = "unknown";
        placeholder = canonical;
        unknown++;
      }
    } else if (escapes === "" && bracketed && TYPE_ONLY.test(upper)) {
      const candidates = vaultTypes.get(upper);
      if (candidates?.length === 1) {
        kind = "offer";
        placeholder = candidates[0];
      }
    }

    push("text", text.slice(pos, start));
    if (kind === "text") {
      push("text", whole);
    } else {
      push("text", lead);
      push(kind, out, placeholder);
      push("text", trail);
    }
    pos = start + whole.length;
  }
  push("text", text.slice(pos));
  return { text: segments.map((s) => s.text).join(""), segments, restored, unknown };
}
