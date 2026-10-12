// Validator building blocks for rules. RE2 has no lookaround, so boundary and context
// conditions are checked here, after the match.

import { looksRandom } from "../entropy.js";
import type { MatchContext, Validator } from "../types.js";

/** Characters that continue a typical token (base64url, identifiers). */
export const TOKEN_CHAR = /[A-Za-z0-9_-]/;

export function all(...validators: readonly Validator[]): Validator {
  return (value, ctx) => validators.every((v) => v(value, ctx));
}

/**
 * The match is not glued to more token characters on either side. `before` defaults to
 * `after`; prefixed tokens whose body allows `=`/`+`/`/` pass {@link TOKEN_CHAR} as `before`
 * so `KEY=token` still counts as a boundary.
 */
export function bounded(after: RegExp = TOKEN_CHAR, before: RegExp = after): Validator {
  return (_value, { text, start, end }) =>
    !before.test(text.charAt(start - 1)) && !after.test(text.charAt(end));
}

/** The text right after the match does not match `re` (anchored at the match end). */
export function notFollowedBy(re: RegExp): Validator {
  const anchored = new RegExp(`^(?:${re.source})`, re.flags);
  return (_value, { text, end }) => !anchored.test(text.slice(end, end + 64));
}

/** The text right before the match does not match `re` (anchored at the match start). */
export function notPrecededBy(re: RegExp): Validator {
  const anchored = new RegExp(`(?:${re.source})$`, re.flags);
  return (_value, { text, start }) => !anchored.test(text.slice(Math.max(0, start - 64), start));
}

export function randomLooking(minBits?: number, minLength?: number): Validator {
  return (value) => looksRandom(value, minBits, minLength);
}

const STOP_VALUES = new Set([
  "null",
  "nil",
  "none",
  "undefined",
  "true",
  "false",
  "string",
  "str",
  "required",
  "optional",
  "redacted",
  "hidden",
  "password",
  "secret",
  "token",
  "value",
  "example",
  "your_password",
  "yourpassword",
  "your-password",
  "xxx",
  "todo",
  // Documentation stand-ins: postgres://user:pass@host/db
  "user",
  "username",
  "pass",
  "host",
  "hostname",
]);

/**
 * Domains reserved for documentation and testing (RFC 2606 / RFC 6761). Values under them
 * are never real, and PasteBench counts them as hard negatives.
 */
export function isReservedDomain(domain: string): boolean {
  const d = domain.toLowerCase().replace(/\.$/, "");
  return (
    d === "localhost" ||
    /(?:^|\.)example\.(?:com|net|org)$/.test(d) ||
    /\.(?:example|test|invalid|localhost)$/.test(d)
  );
}

/**
 * True when an assigned value is a reference, template or stand-in rather than a literal
 * secret: env/template interpolation, format verbs, masked values, doc placeholders.
 */
export function isReferenceValue(value: string): boolean {
  const v = value.trim();
  if (v === "") return true;
  if (STOP_VALUES.has(v.toLowerCase())) return true;
  if (/^[*xX•.\-_#]+$/.test(v)) return true; // masked: ****, xxxx, ••••
  if (/^[$%@]|\$\{|\{\{|\}\}|^<.*>$/.test(v)) return true; // $VAR ${X} {{x}} %s <your-key>
  return false;
}

/** For unquoted values: also reject code (calls, indexing, dotted identifiers). */
export function isCodeLike(value: string): boolean {
  if (/[()[\]{}]/.test(value)) return true;
  // config.password, os.environ, process.env.DB_PASS, self.secret
  return /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)+$/.test(value);
}

export const literalValue: Validator = (value) => !isReferenceValue(value);

export const bareLiteralValue: Validator = (value) =>
  !isReferenceValue(value) && !isCodeLike(value) && !value.startsWith("-");

export function minLength(n: number): Validator {
  return (value) => value.length >= n;
}

export function contextOf({ text, start, end }: MatchContext, radius: number): string {
  return text.slice(Math.max(0, start - radius), end + radius);
}
