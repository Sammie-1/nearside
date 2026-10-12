// Candidate validators (PRD § Detection engine, stage 2). Pure, total functions:
// they never throw and never log the value they inspect.

import { base64UrlDecode, bytesToAscii } from "./base64url.js";

/** Luhn checksum over 12–19 digits; spaces and dashes are ignored. */
export function isLuhnValid(value: string): boolean {
  const digits = value.replace(/[ -]/g, "");
  if (!/^[0-9]{12,19}$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/** IBAN structure and ISO 13616 mod-97 check; spaces ignored, case-insensitive. */
export function isIbanValid(value: string): boolean {
  const iban = value.replace(/ /g, "").toUpperCase();
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    // Letters expand to two digits (A=10 … Z=35); fold digit by digit to stay in safe integers.
    const chunk = code >= 65 ? String(code - 55) : ch;
    for (const digit of chunk) remainder = (remainder * 10 + (digit.charCodeAt(0) - 48)) % 97;
  }
  return remainder === 1;
}

/**
 * JWT/JWS/JWE header check: 3 or 5 base64url segments, and the first decodes to a JSON
 * object with a string `alg`.
 */
export function isJwtHeaderValid(token: string): boolean {
  const parts = token.split(".");
  if (parts.length !== 3 && parts.length !== 5) return false;
  const bytes = base64UrlDecode(parts[0] ?? "");
  if (!bytes) return false;
  const json = bytesToAscii(bytes);
  if (json === undefined) return false;
  let header: unknown;
  try {
    header = JSON.parse(json);
  } catch {
    return false;
  }
  return (
    typeof header === "object" &&
    header !== null &&
    "alg" in header &&
    typeof header.alg === "string"
  );
}

const PEM_BEGIN = /^-----BEGIN ([A-Z0-9 ]+)-----/;
const PEM_END = /-----END ([A-Z0-9 ]+)-----$/;

/**
 * PEM boundaries: matching BEGIN/END labels around a non-empty body of base64 (and, for
 * encrypted legacy keys, `Name: value` header lines).
 */
export function isPemBlockValid(block: string): boolean {
  // Keys embedded in JSON (e.g. GCP service-account files) use literal `\n` escapes.
  const text = block.replace(/\\r\\n|\\n/g, "\n").trim();
  const begin = PEM_BEGIN.exec(text);
  const end = PEM_END.exec(text);
  if (!begin?.[1] || !end?.[1] || begin[1] !== end[1]) return false;
  const body = text.slice(begin[0].length, text.length - end[0].length);
  let base64Chars = 0;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || /^[A-Za-z-]+: /.test(line)) continue;
    if (!/^[A-Za-z0-9+/=]+$/.test(line)) return false;
    base64Chars += line.length;
  }
  return base64Chars > 0;
}
