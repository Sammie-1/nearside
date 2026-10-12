// Private keys in PEM / OpenSSH / PGP armour (PRD § Detection taxonomy: Private key,
// Critical, redact whole block). Handles real newlines and JSON-escaped `\n`.

import type { Rule } from "../types.js";
import { isPemBlockValid } from "../validators.js";

const LABEL = "(?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?";

export const pemPrivateKey: Rule = {
  id: "pem-private-key",
  type: "PRIVATE_KEY",
  severity: "critical",
  description: "Complete BEGIN … PRIVATE KEY … END block (RSA, EC, OPENSSH, PKCS#8, PGP).",
  pattern: `-----BEGIN ${LABEL}-----[\\s\\S]*?-----END ${LABEL}-----`,
  confidence: 0.99,
  validate: isPemBlockValid,
};

/** Base64 characters in the body, ignoring whitespace and escaped newlines. */
function bodyChars(block: string): number {
  const body = block.replace(/^-----BEGIN [^-]*-----/, "").replace(/\\[nr]|\s/g, "");
  return body.length;
}

export const pemPrivateKeyUnterminated: Rule = {
  id: "pem-private-key-unterminated",
  type: "PRIVATE_KEY",
  severity: "critical",
  description:
    "BEGIN … PRIVATE KEY header followed by key material but no END line (truncated paste).",
  pattern: `-----BEGIN ${LABEL}-----(?:[A-Za-z0-9+/=\\s]|\\\\[nr])*[A-Za-z0-9+/=]`,
  confidence: 0.95,
  validate: (value) => bodyChars(value) >= 32,
};

export const PRIVATE_KEY_RULES: readonly Rule[] = [pemPrivateKey, pemPrivateKeyUnterminated];
