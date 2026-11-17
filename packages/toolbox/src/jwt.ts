// JWT tool (FR-TB-4; PRD § Toolbox): decode header and payload, explain registered claims
// with fixed RFC 7519 text, verify signatures locally with a user-supplied key through
// WebCrypto, and warn about alg:none, HS/RS key confusion and live-looking tokens. The token
// is never stored or sent anywhere; this module only computes. DOM-free: WebCrypto is
// injected (`globalThis.crypto` satisfies JwtCrypto).

import { base64UrlDecode, utf8Decode, utf8Encode } from "@nearside/engine";

type Bytes = Uint8Array<ArrayBuffer>;

export interface JwtCrypto {
  readonly subtle: {
    importKey(
      format: "raw" | "spki" | "jwk",
      keyData: Bytes | Record<string, unknown>,
      algorithm: Record<string, unknown>,
      extractable: false,
      usages: ["verify"],
    ): Promise<unknown>;
    verify(algorithm: Record<string, unknown>, key: object, signature: Bytes, data: Bytes): Promise<boolean>;
  };
}

export type WarningCode =
  | "alg-none"
  | "unsupported-alg"
  | "encrypted"
  | "expired"
  | "not-yet-valid"
  | "no-exp"
  | "long-lived"
  | "looks-live"
  | "crit"
  | "remote-key-url";

export interface JwtWarning {
  readonly code: WarningCode;
  readonly severity: "high" | "medium" | "info";
  readonly message: string;
}

export interface ClaimInfo {
  readonly name: string;
  readonly value: unknown;
  /** Fixed RFC 7519 text for registered claims; undefined for custom claims. */
  readonly meaning?: string;
  /** For NumericDate claims: ISO-8601 UTC and a relative phrase ("in 2 hours"). */
  readonly date?: { readonly iso: string; readonly relative: string };
}

export type DecodeResult =
  | {
      readonly ok: true;
      readonly header: Readonly<Record<string, unknown>>;
      readonly payload: Readonly<Record<string, unknown>>;
      readonly claims: readonly ClaimInfo[];
      readonly warnings: readonly JwtWarning[];
      readonly alg: string;
    }
  | { readonly ok: false; readonly error: string; readonly warnings: readonly JwtWarning[] };

/** RFC 7519 § 4.1 registered claims: fixed text, never model-generated (PRD § Toolbox). */
export const REGISTERED_CLAIMS: Readonly<Record<string, string>> = {
  iss: "Issuer: who created and signed the token.",
  sub: "Subject: the principal the token is about (often a user ID).",
  aud: "Audience: the recipients the token is intended for.",
  exp: "Expiration time: the token must not be accepted on or after this time.",
  nbf: "Not before: the token must not be accepted before this time.",
  iat: "Issued at: when the token was issued.",
  jti: "JWT ID: a unique identifier, used to prevent replay.",
};

const NUMERIC_DATE = new Set(["exp", "nbf", "iat"]);
/** Tokens valid longer than this are flagged (long-lived bearer tokens are a common risk). */
const LONG_LIVED_S = 30 * 24 * 3600;

function relative(deltaS: number): string {
  const abs = Math.abs(deltaS);
  const [n, unit] =
    abs < 60 ? [abs, "second"] : abs < 3600 ? [abs / 60, "minute"] : abs < 86400 ? [abs / 3600, "hour"] : [abs / 86400, "day"];
  const k = Math.floor(n);
  const phrase = `${String(k)} ${unit}${k === 1 ? "" : "s"}`;
  return deltaS >= 0 ? `in ${phrase}` : `${phrase} ago`;
}

function decodeSegment(seg: string): Record<string, unknown> | undefined {
  const bytes = base64UrlDecode(seg);
  if (!bytes) return undefined;
  const text = utf8Decode(bytes);
  if (text === undefined) return undefined;
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Decodes a compact JWS without verifying it. `nowS` is the current time in seconds. */
export function decodeJwt(token: string, nowS: number = Math.floor(Date.now() / 1000)): DecodeResult {
  const parts = token.trim().split(".");
  const warnings: JwtWarning[] = [];
  if (parts.length === 5) {
    warnings.push({ code: "encrypted", severity: "info", message: "This is an encrypted JWT (JWE): the payload cannot be read without the decryption key." });
    return { ok: false, error: "encrypted token (JWE)", warnings };
  }
  if (parts.length !== 3) return { ok: false, error: "a JWT has three dot-separated parts", warnings };
  const header = decodeSegment(parts[0] ?? "");
  if (!header) return { ok: false, error: "the header is not base64url-encoded JSON", warnings };
  const payload = decodeSegment(parts[1] ?? "");
  if (!payload) return { ok: false, error: "the payload is not base64url-encoded JSON", warnings };

  const alg = typeof header.alg === "string" ? header.alg : "";
  if (alg.toLowerCase() === "none") {
    warnings.push({ code: "alg-none", severity: "high", message: "alg is \"none\": the token is unsigned and anyone can forge it. Never accept it." });
  } else if (!(alg in ALGORITHMS)) {
    warnings.push({ code: "unsupported-alg", severity: "medium", message: `Algorithm "${alg}" cannot be verified here.` });
  }
  if (Array.isArray(header.crit)) {
    warnings.push({ code: "crit", severity: "medium", message: "The header lists critical extensions (crit) that every verifier must understand." });
  }
  for (const k of ["jku", "x5u"] as const) {
    if (typeof header[k] === "string") {
      warnings.push({ code: "remote-key-url", severity: "medium", message: `The header points to a key URL (${k}). Verifiers must not fetch keys from token-supplied URLs.` });
    }
  }

  const exp = typeof payload.exp === "number" ? payload.exp : undefined;
  const nbf = typeof payload.nbf === "number" ? payload.nbf : undefined;
  const iat = typeof payload.iat === "number" ? payload.iat : undefined;
  if (exp === undefined) {
    warnings.push({ code: "no-exp", severity: "medium", message: "No expiration (exp): the token stays valid until the key is rotated." });
  } else if (exp <= nowS) {
    warnings.push({ code: "expired", severity: "info", message: `Expired ${relative(exp - nowS)}.` });
  }
  if (nbf !== undefined && nbf > nowS) {
    warnings.push({ code: "not-yet-valid", severity: "info", message: `Not valid until ${relative(nbf - nowS)}.` });
  }
  if (exp !== undefined && exp - (iat ?? nowS) > LONG_LIVED_S) {
    warnings.push({ code: "long-lived", severity: "medium", message: "Valid for more than 30 days: long-lived bearer tokens are a common leak." });
  }
  if ((exp === undefined || exp > nowS) && typeof payload.iss === "string" && payload.iss !== "") {
    warnings.push({
      code: "looks-live",
      severity: "high",
      message: "This token looks live (not expired, has an issuer). Treat it as a password: rotate it if it was shared.",
    });
  }

  const claims: ClaimInfo[] = Object.entries(payload).map(([name, value]) => {
    const meaning = REGISTERED_CLAIMS[name];
    const date =
      NUMERIC_DATE.has(name) && typeof value === "number" && Number.isFinite(value)
        ? { iso: new Date(value * 1000).toISOString(), relative: relative(value - nowS) }
        : undefined;
    return { name, value, ...(meaning === undefined ? {} : { meaning }), ...(date === undefined ? {} : { date }) };
  });
  return { ok: true, header, payload, claims, warnings, alg };
}

// ── Verification (WebCrypto) ────────────────────────────────────────────────────────────

interface AlgSpec {
  readonly family: "hmac" | "rsa" | "pss" | "ec" | "ed";
  readonly importAlg: Record<string, unknown>;
  readonly verifyAlg: Record<string, unknown>;
}

const sha = (n: 256 | 384 | 512): string => `SHA-${String(n)}`;
const entries: [string, AlgSpec][] = [];
for (const n of [256, 384, 512] as const) {
  entries.push(
    [`HS${String(n)}`, { family: "hmac", importAlg: { name: "HMAC", hash: sha(n) }, verifyAlg: { name: "HMAC" } }],
    [`RS${String(n)}`, { family: "rsa", importAlg: { name: "RSASSA-PKCS1-v1_5", hash: sha(n) }, verifyAlg: { name: "RSASSA-PKCS1-v1_5" } }],
    [`PS${String(n)}`, { family: "pss", importAlg: { name: "RSA-PSS", hash: sha(n) }, verifyAlg: { name: "RSA-PSS", saltLength: n / 8 } }],
  );
}
entries.push(
  ["ES256", { family: "ec", importAlg: { name: "ECDSA", namedCurve: "P-256" }, verifyAlg: { name: "ECDSA", hash: "SHA-256" } }],
  ["ES384", { family: "ec", importAlg: { name: "ECDSA", namedCurve: "P-384" }, verifyAlg: { name: "ECDSA", hash: "SHA-384" } }],
  ["ES512", { family: "ec", importAlg: { name: "ECDSA", namedCurve: "P-521" }, verifyAlg: { name: "ECDSA", hash: "SHA-512" } }],
  ["EdDSA", { family: "ed", importAlg: { name: "Ed25519" }, verifyAlg: { name: "Ed25519" } }],
  ["Ed25519", { family: "ed", importAlg: { name: "Ed25519" }, verifyAlg: { name: "Ed25519" } }],
);
const ALGORITHMS: Readonly<Record<string, AlgSpec>> = Object.fromEntries(entries);

export const SUPPORTED_ALGORITHMS: readonly string[] = Object.keys(ALGORITHMS);

/** What the user pasted as the key. */
export type KeyInput =
  | { readonly kind: "secret"; readonly value: string; readonly encoding?: "utf8" | "base64" | "base64url" }
  | { readonly kind: "pem"; readonly value: string }
  | { readonly kind: "jwk"; readonly value: string };

/** Guesses the key kind: PEM public key, JWK JSON, or an HMAC secret. */
export function detectKey(value: string): KeyInput {
  const v = value.trim();
  if (v.startsWith("-----BEGIN")) return { kind: "pem", value: v };
  if (v.startsWith("{")) return { kind: "jwk", value: v };
  return { kind: "secret", value };
}

export type VerifyResult =
  | { readonly ok: true; readonly valid: boolean; readonly alg: string }
  | { readonly ok: false; readonly error: string };

const enc = (s: string): Bytes => {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
};

function pemToSpki(pem: string): Bytes | string {
  const m = /-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/.exec(pem);
  if (!m) return "not a PEM block";
  if (m[1] === "RSA PUBLIC KEY") return "PKCS#1 \"RSA PUBLIC KEY\" is not supported: convert it to \"PUBLIC KEY\" (SPKI)";
  if (m[1] === "CERTIFICATE") return "certificates are not supported yet: paste the public key (\"PUBLIC KEY\")";
  if (m[1]?.includes("PRIVATE")) return "that is a PRIVATE key: never paste it anywhere; verification only needs the public key";
  if (m[1] !== "PUBLIC KEY") return `unsupported PEM type "${m[1] ?? ""}"`;
  const der = base64UrlDecode((m[2] ?? "").replace(/\s+/g, ""));
  return der ? Uint8Array.from(der) : "the PEM body is not valid base64";
}

/**
 * Verifies the signature with the user's key. Refuses mismatches between the token's
 * algorithm family and the key (the classic HS/RS confusion: an HMAC "secret" that is
 * really a public key lets anyone forge tokens).
 */
export async function verifyJwt(token: string, key: KeyInput, crypto: JwtCrypto): Promise<VerifyResult> {
  const parts = token.trim().split(".");
  if (parts.length !== 3) return { ok: false, error: "a signed JWT has three parts" };
  const header = decodeSegment(parts[0] ?? "");
  const alg = typeof header?.alg === "string" ? header.alg : "";
  if (alg.toLowerCase() === "none") return { ok: false, error: "alg \"none\" has no signature to verify" };
  const spec = ALGORITHMS[alg];
  if (!spec) return { ok: false, error: `algorithm "${alg}" is not supported` };
  const signature = base64UrlDecode(parts[2] ?? "");
  if (!signature) return { ok: false, error: "the signature is not base64url" };
  const data = enc(`${parts[0] ?? ""}.${parts[1] ?? ""}`);

  let format: "raw" | "spki" | "jwk";
  let keyData: Bytes | Record<string, unknown>;
  if (spec.family === "hmac") {
    if (key.kind !== "secret") {
      return { ok: false, error: `HS/RS confusion: ${alg} is an HMAC algorithm but the key is a public key. A verifier that accepts this can be forged.` };
    }
    format = "raw";
    if (key.encoding === "base64" || key.encoding === "base64url") {
      const raw = base64UrlDecode(key.value.trim());
      if (!raw) return { ok: false, error: "the secret is not valid base64" };
      keyData = Uint8Array.from(raw);
    } else {
      keyData = utf8Encode(key.value);
    }
  } else if (key.kind === "secret") {
    return { ok: false, error: `${alg} needs a public key (PEM "PUBLIC KEY" or JWK), not a shared secret` };
  } else if (key.kind === "pem") {
    const spki = pemToSpki(key.value);
    if (typeof spki === "string") return { ok: false, error: spki };
    format = "spki";
    keyData = spki;
  } else {
    let jwk: unknown;
    try {
      jwk = JSON.parse(key.value);
    } catch {
      return { ok: false, error: "the JWK is not valid JSON" };
    }
    if (typeof jwk !== "object" || jwk === null) return { ok: false, error: "the JWK must be a JSON object" };
    if ("d" in jwk) return { ok: false, error: "that JWK contains a private key (\"d\"): verification only needs the public key" };
    format = "jwk";
    keyData = jwk as Record<string, unknown>;
  }

  let cryptoKey: unknown;
  try {
    cryptoKey = await crypto.subtle.importKey(format, keyData, spec.importAlg, false, ["verify"]);
  } catch {
    return { ok: false, error: `the key does not fit ${alg}` };
  }
  if (typeof cryptoKey !== "object" || cryptoKey === null) return { ok: false, error: "key import failed" };
  try {
    const valid = await crypto.subtle.verify(spec.verifyAlg, cryptoKey, Uint8Array.from(signature), data);
    return { ok: true, valid, alg };
  } catch {
    return { ok: false, error: `the signature could not be checked with ${alg}` };
  }
}
