// Structured personal data (PRD § Detection taxonomy: Email, Phone, Government ID / card
// number). Names and addresses are model-detected and not covered here.

import type { Rule, Validator } from "../types.js";
import { isIbanValid, isLuhnValid } from "../validators.js";
import { all, bounded, isReservedDomain, notFollowedBy, notPrecededBy } from "./helpers.js";

const FILE_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "svg", "webp", "ico", "bmp", "avif",
  "js", "mjs", "cjs", "ts", "tsx", "jsx", "css", "scss", "json", "yaml", "yml",
  "md", "txt", "html", "xml", "pdf", "zip", "gz", "tar", "map", "lock", "wasm",
]);
const GIT_FORGES = /^(?:github\.com|gitlab\.com|bitbucket\.org|ssh\.dev\.azure\.com)$/i;

const realEmail: Validator = (value) => {
  const at = value.lastIndexOf("@");
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  const tld = domain.slice(domain.lastIndexOf(".") + 1).toLowerCase();
  if (FILE_EXTENSIONS.has(tld)) return false; // icon@2x.png
  if (local === "git" && GIT_FORGES.test(domain)) return false; // git@github.com:org/repo
  return !isReservedDomain(domain);
};

/**
 * `ssh -p 22 deploy@host` / `scp f deploy@host:` are logins, not addresses; the host is left
 * to the hostname rules. Only flags may sit between ssh and the login, so prose such as
 * "ssh failed, contact jane@…" still counts as an email.
 */
const notRemoteLogin = notPrecededBy(
  /\b(?:ssh|mosh)[ \t]+(?:-[A-Za-z]+[ \t]+(?:[^\s@-][^\s@]*[ \t]+)?)*|\b(?:scp|sftp|rsync)[ \t]+(?:[^\s@]+[ \t]+){0,6}/,
);

export const email: Rule = {
  id: "email",
  type: "EMAIL",
  severity: "high",
  description:
    "Email address; reserved example/test domains, asset names and ssh/scp logins excluded.",
  // Bounded repeats (RFC 5321 local part ≤ 64, DNS label ≤ 63) keep matching linear on long
  // runs such as base64 blobs; unbounded `+` here was quadratic (see redos.test.ts).
  pattern:
    "[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\\.[A-Za-z0-9-]{1,63}){0,8}\\.[A-Za-z]{2,24}",
  confidence: 0.97,
  validate: all(bounded(/[A-Za-z0-9-]/, /[A-Za-z0-9._%+-]/), realEmail, notRemoteLogin),
  requires: ["@"],
};

const digitCount = (v: string): number => v.replace(/[^0-9]/g, "").length;

export const phoneInternational: Rule = {
  id: "phone-international",
  type: "PHONE",
  severity: "high",
  description: "E.164-style number with a leading + (8–15 digits, common separators).",
  pattern: "\\+[1-9](?:[ .()-]{0,2}[0-9]){7,14}",
  confidence: 0.9,
  validate: all(
    notPrecededBy(/[A-Za-z0-9_]/), // semver build metadata: 1.0.0+20130313144700
    notFollowedBy(/[0-9]/),
    (v) => digitCount(v) >= 8 && digitCount(v) <= 15,
    (v) => !/^\+[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v), // +2024-01-31
  ),
};

export const phoneNanp: Rule = {
  id: "phone-nanp",
  type: "PHONE",
  severity: "high",
  description: "North American number with separators: (415) 555-0132, 415-555-0132, 415.555.0132.",
  pattern: "(?:\\([2-9][0-9]{2}\\)\\s?|[2-9][0-9]{2}[ .-])[2-9][0-9]{2}[ .-][0-9]{4}",
  confidence: 0.85,
  validate: all(notPrecededBy(/[A-Za-z0-9_.+/]/), notFollowedBy(/-?[0-9]/)),
};

const validSsn: Validator = (v) => {
  const [area = "", group = "", serial = ""] = v.split("-");
  return area !== "000" && area !== "666" && !area.startsWith("9") && group !== "00" && serial !== "0000";
};

export const ssn: Rule = {
  id: "ssn",
  type: "SSN",
  severity: "critical",
  description: "US Social Security number in AAA-GG-SSSS form with SSA structural checks.",
  pattern: "[0-9]{3}-[0-9]{2}-[0-9]{4}",
  confidence: 0.85,
  validate: all(bounded(/[A-Za-z0-9-]/), validSsn),
};

/** Issuer prefixes (IIN ranges) and lengths for the major networks. */
export function isKnownCardIin(digits: string): boolean {
  const n = digits.length;
  const p2 = Number(digits.slice(0, 2));
  const p3 = Number(digits.slice(0, 3));
  const p4 = Number(digits.slice(0, 4));
  if (digits.startsWith("4")) return n === 13 || n === 16 || n === 19; // Visa
  if ((p2 >= 51 && p2 <= 55) || (p4 >= 2221 && p4 <= 2720)) return n === 16; // Mastercard
  if (p2 === 34 || p2 === 37) return n === 15; // Amex
  if (p4 === 6011 || p2 === 65 || (p3 >= 644 && p3 <= 649) || p2 === 62) return n >= 16 && n <= 19;
  if (p4 >= 3528 && p4 <= 3589) return n >= 16 && n <= 19; // JCB
  if ((p3 >= 300 && p3 <= 305) || p2 === 36 || p2 === 38 || p2 === 39) return n >= 14 && n <= 19;
  // Maestro also allows 12–15 digits, but its broad 56–69 range would then match many
  // order/invoice IDs; short Maestro numbers are rare enough to give up.
  if (p2 === 50 || (p2 >= 56 && p2 <= 69)) return n >= 16 && n <= 19;
  return false;
}

const validCard: Validator = (v) => {
  const digits = v.replace(/[ -]/g, "");
  return isKnownCardIin(digits) && isLuhnValid(digits);
};

export const cardNumber: Rule = {
  id: "card-number",
  type: "CARD_NUMBER",
  severity: "critical",
  description: "Payment card number: contiguous or consistently grouped, Luhn + issuer check.",
  pattern:
    "(?:[2-6][0-9]{3}(?: [0-9]{4}){3}|[2-6][0-9]{3}(?:-[0-9]{4}){3}|3[47][0-9]{2}[ -][0-9]{6}[ -][0-9]{5}|[2-6][0-9]{12,18})",
  confidence: 0.95,
  validate: all(bounded(/[A-Za-z0-9_]/), notFollowedBy(/[ -][0-9]/), validCard),
};

export const iban: Rule = {
  id: "iban",
  type: "IBAN",
  severity: "critical",
  description: "IBAN, contiguous or in groups of four, validated with ISO 13616 mod-97.",
  pattern: "[A-Z]{2}[0-9]{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?",
  confidence: 0.97,
  validate: all(bounded(/[A-Za-z0-9]/), (v) => isIbanValid(v)),
};

export const PII_RULES: readonly Rule[] = [
  email,
  phoneInternational,
  phoneNanp,
  ssn,
  cardNumber,
  iban,
];
