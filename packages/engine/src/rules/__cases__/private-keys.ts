import { B64, fake } from "./fake.js";
import type { RuleCases } from "./types.js";

// Key bodies are random base64, not keys.
const body = (seed: number, lines = 4, nl = "\n"): string =>
  Array.from({ length: lines }, (_, i) => fake(64, B64, seed * 10 + i)).join(nl);

const block = (label: string, seed: number, nl = "\n", endLabel = label): string =>
  `-----BEGIN ${label}-----${nl}${body(seed, 4, nl)}${nl}-----END ${endLabel}-----`;

const rsa = block("RSA PRIVATE KEY", 1);
const pkcs8Json = block("PRIVATE KEY", 2, "\\n");
const openssh = block("OPENSSH PRIVATE KEY", 3);
const ecCrlf = block("EC PRIVATE KEY", 4, "\r\n");
const encrypted = block("ENCRYPTED PRIVATE KEY", 5);
const pgp =
  "-----BEGIN PGP PRIVATE KEY BLOCK-----\nVersion: GnuPG v2\n\n" +
  `${body(6)}\n=${fake(4, B64, 66)}\n-----END PGP PRIVATE KEY BLOCK-----`;

const header = "-----BEGIN RSA PRIVATE KEY-----";
const truncated = `${header}\n${body(7, 3)}`;

export const PRIVATE_KEY_CASES: Readonly<Record<string, RuleCases>> = {
  "pem-private-key": {
    positives: [
      { text: rsa, match: rsa },
      { text: `{"type": "service_account", "private_key": "${pkcs8Json}\\n"}`, match: pkcs8Json },
      { text: `cat > ~/.ssh/id_ed25519 <<EOF\n${openssh}\nEOF`, match: openssh },
      { text: `key: |\r\n${ecCrlf}\r\n`, match: ecCrlf },
      { text: `TLS_KEY="${encrypted}"`, match: encrypted },
      { text: pgp, match: pgp },
    ],
    negatives: [
      block("PUBLIC KEY", 8),
      block("CERTIFICATE", 9),
      block("RSA PRIVATE KEY", 10, "\n", "EC PRIVATE KEY"), // mismatched labels
      "-----BEGIN PRIVATE KEY-----\n-----END PRIVATE KEY-----", // empty body
      "-----BEGIN PRIVATE KEY-----\nput your key here\n-----END PRIVATE KEY-----",
      header,
    ],
  },

  "pem-private-key-unterminated": {
    positives: [
      { text: truncated, match: truncated },
      { text: `${truncated}\n...`, match: truncated },
      {
        text: `{"private_key": "-----BEGIN PRIVATE KEY-----\\n${body(11, 2, "\\n")}`,
        match: `-----BEGIN PRIVATE KEY-----\\n${body(11, 2, "\\n")}`,
      },
      {
        text: `error loading key: -----BEGIN OPENSSH PRIVATE KEY----- ${fake(70, B64, 12)} (truncated)`,
        match: `-----BEGIN OPENSSH PRIVATE KEY----- ${fake(70, B64, 12)}`,
      },
      {
        text: `-----BEGIN PRIVATE KEY-----\n${fake(64, B64, 13)}`,
        match: `-----BEGIN PRIVATE KEY-----\n${fake(64, B64, 13)}`,
      },
    ],
    negatives: [
      header,
      `${header}\n${fake(20, B64, 14)}`, // too little key material
      `-----BEGIN PUBLIC KEY-----\n${body(15, 3)}`,
      `-----begin private key-----\n${body(16, 3)}`,
      `-----BEGIN CERTIFICATE-----\n${body(17, 3)}`,
    ],
  },
};
