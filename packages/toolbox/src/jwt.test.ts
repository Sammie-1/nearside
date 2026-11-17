import { describe, expect, it } from "vitest";
import { base64UrlEncode, utf8Encode } from "@nearside/engine";
import { decodeJwt, detectKey, verifyJwt } from "./jwt.js";
import type { JwtCrypto } from "./jwt.js";

// Tokens and keys are generated per test run: no token or key literal lives in the repo.
interface NodeSubtle {
  generateKey(alg: Record<string, unknown>, extractable: boolean, usages: string[]): Promise<{ privateKey: object; publicKey: object } | object>;
  importKey(fmt: string, data: Uint8Array, alg: Record<string, unknown>, ext: boolean, usages: string[]): Promise<object>;
  exportKey(fmt: string, key: object): Promise<ArrayBuffer | Record<string, unknown>>;
  sign(alg: Record<string, unknown>, key: object, data: Uint8Array): Promise<ArrayBuffer>;
}
const webcrypto = (globalThis as unknown as { crypto: JwtCrypto & { subtle: NodeSubtle } }).crypto;
const subtle = webcrypto.subtle;

const NOW = 1_800_000_000; // fixed clock (2027-01-15)
const b64 = (obj: unknown): string => base64UrlEncode(utf8Encode(JSON.stringify(obj)));

async function sign(alg: string, signAlg: Record<string, unknown>, key: object, payload: Record<string, unknown>): Promise<string> {
  const input = `${b64({ alg, typ: "JWT" })}.${b64(payload)}`;
  const sig = new Uint8Array(await subtle.sign(signAlg, key, utf8Encode(input)));
  return `${input}.${base64UrlEncode(sig)}`;
}

async function spkiPem(publicKey: object): Promise<string> {
  const der = new Uint8Array((await subtle.exportKey("spki", publicKey)) as ArrayBuffer);
  // Standard base64 from the engine's base64url (no btoa: the package has no DOM typings).
  const std = base64UrlEncode(der).replace(/-/g, "+").replace(/_/g, "/");
  const body = (std + "=".repeat((4 - (std.length % 4)) % 4)).replace(/.{1,64}/g, "$&\n");
  return `-----BEGIN PUBLIC KEY-----\n${body}-----END PUBLIC KEY-----`;
}

const PAYLOAD = { sub: "user-123", iss: "https://auth.example.test", iat: NOW - 60, exp: NOW + 3600, role: "admin" };

describe("decodeJwt (FR-TB-4)", () => {
  it("decodes header and payload, explains registered claims with fixed text and dates", async () => {
    const key = await subtle.importKey("raw", utf8Encode("test-secret-not-real"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const r = decodeJwt(await sign("HS256", { name: "HMAC" }, key, PAYLOAD), NOW);
    if (!r.ok) throw new Error(r.error);
    expect(r.alg).toBe("HS256");
    expect(r.payload.role).toBe("admin");
    const exp = r.claims.find((c) => c.name === "exp");
    expect(exp?.meaning).toMatch(/^Expiration time/);
    expect(exp?.date).toEqual({ iso: new Date((NOW + 3600) * 1000).toISOString(), relative: "in 1 hour" });
    expect(r.claims.find((c) => c.name === "role")?.meaning).toBeUndefined();
    expect(r.warnings.map((w) => w.code)).toEqual(["looks-live"]);
  });

  it("warns about alg none, expiry, missing exp, long lifetimes and key URLs", () => {
    const none = `${b64({ alg: "none", jku: "https://keys.example.test" })}.${b64({ iat: NOW, exp: NOW - 10 })}.`;
    const r = decodeJwt(none, NOW);
    expect(r.ok && r.warnings.map((w) => w.code)).toEqual(["alg-none", "remote-key-url", "expired"]);
    const longLived = `${b64({ alg: "HS256" })}.${b64({ iat: NOW, exp: NOW + 90 * 86400 })}.x`;
    expect(decodeJwt(longLived, NOW).warnings.map((w) => w.code)).toContain("long-lived");
    const noExp = `${b64({ alg: "HS256" })}.${b64({ sub: "x" })}.x`;
    expect(decodeJwt(noExp, NOW).warnings.map((w) => w.code)).toEqual(["no-exp"]);
  });

  it.each([
    ["two parts", "abc.def", /three/],
    ["bad header", "!!!.e30.x", /header/],
    ["array payload", `${b64({ alg: "HS256" })}.${b64([1])}.x`, /payload/],
  ])("rejects %s", (_n, token, msg) => {
    const r = decodeJwt(token, NOW);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(msg);
  });

  it("recognises an encrypted JWE without decoding it", () => {
    const r = decodeJwt("a.b.c.d.e", NOW);
    expect(r.ok).toBe(false);
    expect(r.warnings[0]?.code).toBe("encrypted");
  });
});

describe("verifyJwt (FR-TB-4)", () => {
  it("verifies HS256 with the right secret and rejects a wrong one or a tampered payload", async () => {
    const secret = "test-secret-not-real";
    const key = await subtle.importKey("raw", utf8Encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const token = await sign("HS256", { name: "HMAC" }, key, PAYLOAD);
    expect(await verifyJwt(token, detectKey(secret), webcrypto)).toEqual({ ok: true, valid: true, alg: "HS256" });
    expect(await verifyJwt(token, detectKey("other-secret"), webcrypto)).toEqual({ ok: true, valid: false, alg: "HS256" });
    const [h, , s] = token.split(".");
    const tampered = `${h ?? ""}.${b64({ ...PAYLOAD, role: "root" })}.${s ?? ""}`;
    expect(await verifyJwt(tampered, detectKey(secret), webcrypto)).toMatchObject({ ok: true, valid: false });
  });

  it("supports base64-encoded HMAC secrets", async () => {
    const raw = Uint8Array.from({ length: 32 }, (_, i) => (i * 37) & 0xff);
    const key = await subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
    const token = await sign("HS512", { name: "HMAC" }, key, PAYLOAD);
    expect(await verifyJwt(token, { kind: "secret", value: base64UrlEncode(raw), encoding: "base64url" }, webcrypto)).toMatchObject({ valid: true });
  });

  it.each([
    ["RS256", { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, { name: "RSASSA-PKCS1-v1_5" }],
    ["PS256", { name: "RSA-PSS", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, { name: "RSA-PSS", saltLength: 32 }],
    ["ES256", { name: "ECDSA", namedCurve: "P-256" }, { name: "ECDSA", hash: "SHA-256" }],
    ["EdDSA", { name: "Ed25519" }, { name: "Ed25519" }],
  ] as const)("verifies %s with a PEM public key and with a JWK", async (alg, genAlg, signAlg) => {
    const pair = (await subtle.generateKey(genAlg, true, ["sign", "verify"])) as { privateKey: object; publicKey: object };
    const token = await sign(alg, signAlg, pair.privateKey, PAYLOAD);
    expect(await verifyJwt(token, detectKey(await spkiPem(pair.publicKey)), webcrypto)).toEqual({ ok: true, valid: true, alg });
    const jwk = JSON.stringify(await subtle.exportKey("jwk", pair.publicKey));
    expect(await verifyJwt(token, detectKey(jwk), webcrypto)).toEqual({ ok: true, valid: true, alg });
    const other = (await subtle.generateKey(genAlg, true, ["sign", "verify"])) as { publicKey: object };
    expect(await verifyJwt(token, detectKey(await spkiPem(other.publicKey)), webcrypto)).toMatchObject({ valid: false });
  }, 30_000);

  it("refuses HS/RS confusion and secrets for public-key algorithms", async () => {
    const pair = (await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as { privateKey: object; publicKey: object };
    const pem = await spkiPem(pair.publicKey);
    const hs = `${b64({ alg: "HS256" })}.${b64(PAYLOAD)}.c2ln`;
    expect(await verifyJwt(hs, detectKey(pem), webcrypto)).toMatchObject({ ok: false, error: expect.stringMatching(/confusion/) as string });
    const es = await sign("ES256", { name: "ECDSA", hash: "SHA-256" }, pair.privateKey, PAYLOAD);
    expect(await verifyJwt(es, detectKey("some-secret"), webcrypto)).toMatchObject({ ok: false, error: expect.stringMatching(/public key/) as string });
  });

  it.each([
    ["alg none", `${b64({ alg: "none" })}.${b64(PAYLOAD)}.`, detectKey("x"), /none/],
    ["private JWK", `${b64({ alg: "ES256" })}.${b64(PAYLOAD)}.c2ln`, detectKey('{"kty":"EC","d":"secret"}'), /private/],
    ["private PEM", `${b64({ alg: "RS256" })}.${b64(PAYLOAD)}.c2ln`, detectKey("-----BEGIN PRIVATE KEY-----\nAA\n-----END PRIVATE KEY-----"), /PRIVATE/],
    ["PKCS#1 PEM", `${b64({ alg: "RS256" })}.${b64(PAYLOAD)}.c2ln`, detectKey("-----BEGIN RSA PUBLIC KEY-----\nAA\n-----END RSA PUBLIC KEY-----"), /PKCS#1/],
    ["unknown alg", `${b64({ alg: "XS999" })}.${b64(PAYLOAD)}.c2ln`, detectKey("x"), /not supported/],
  ])("refuses %s with a clear reason", async (_n, token, key, msg) => {
    const r = await verifyJwt(token, key, webcrypto);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(msg);
  });
});
