import { describe, expect, it } from "vitest";
import { asciiToBytes, base64UrlEncode } from "./base64url.js";
import { isIbanValid, isJwtHeaderValid, isLuhnValid, isPemBlockValid } from "./validators.js";

function b64(json: string): string {
  const bytes = asciiToBytes(json);
  if (!bytes) throw new Error("non-ASCII test input");
  return base64UrlEncode(bytes);
}

describe("isLuhnValid", () => {
  // Public card-network test numbers.
  it.each(["4111111111111111", "4111 1111 1111 1111", "5555-5555-5555-4444", "378282246310005"])(
    "accepts %s",
    (v) => {
      expect(isLuhnValid(v)).toBe(true);
    },
  );
  it.each(["4111111111111112", "1234", "41111111111111111111", "4111-1111-1111-111a", ""])(
    "rejects %s",
    (v) => {
      expect(isLuhnValid(v)).toBe(false);
    },
  );
});

describe("isIbanValid", () => {
  // Published specimen IBANs.
  it.each(["GB82WEST12345698765432", "GB82 WEST 1234 5698 7654 32", "de89370400440532013000"])(
    "accepts %s",
    (v) => {
      expect(isIbanValid(v)).toBe(true);
    },
  );
  it.each(["GB82WEST12345698765433", "GB82", "XX00", "GB82WEST1234569876543!"])(
    "rejects %s",
    (v) => {
      expect(isIbanValid(v)).toBe(false);
    },
  );
});

describe("isJwtHeaderValid", () => {
  const header = b64('{"alg":"HS256","typ":"JWT"}');
  const payload = b64('{"sub":"test-user","iat":1700000000}');

  it("accepts a JWS with a decodable header", () => {
    expect(isJwtHeaderValid(`${header}.${payload}.c2lnbmF0dXJl`)).toBe(true);
  });

  it("accepts a 5-part JWE", () => {
    const jwe = b64('{"alg":"dir","enc":"A256GCM"}');
    expect(isJwtHeaderValid(`${jwe}..aXY.Y2lwaGVy.dGFn`)).toBe(true);
  });

  it.each([
    ["two segments", `${header}.${payload}`],
    ["header without alg", `${b64('{"typ":"JWT"}')}.${payload}.sig`],
    ["non-string alg", `${b64('{"alg":1}')}.${payload}.sig`],
    ["header not JSON", `${b64("not json")}.${payload}.sig`],
    ["header is a JSON array", `${b64('["alg"]')}.${payload}.sig`],
    ["header not base64url", `$$$.${payload}.sig`],
  ])("rejects %s", (_name, token) => {
    expect(isJwtHeaderValid(token)).toBe(false);
  });
});

describe("isPemBlockValid", () => {
  const body = "MIIBVQIBADANBgkqhkiG9w0BAQEFAASCAT8wggE7AgEAAkEAfakefakefake\nZmFrZWZha2VmYWtl==";
  const block = (begin: string, end: string, inner = body): string =>
    `-----BEGIN ${begin}-----\n${inner}\n-----END ${end}-----`;

  it("accepts matching labels around a base64 body", () => {
    expect(isPemBlockValid(block("PRIVATE KEY", "PRIVATE KEY"))).toBe(true);
    expect(isPemBlockValid(block("RSA PRIVATE KEY", "RSA PRIVATE KEY").replace(/\n/g, "\r\n"))).toBe(
      true,
    );
  });

  it("accepts legacy encrypted-key header lines", () => {
    const inner = `Proc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,00000000000000000000000000000000\n\n${body}`;
    expect(isPemBlockValid(block("RSA PRIVATE KEY", "RSA PRIVATE KEY", inner))).toBe(true);
  });

  it.each([
    ["mismatched labels", block("PRIVATE KEY", "PUBLIC KEY")],
    ["empty body", block("PRIVATE KEY", "PRIVATE KEY", "")],
    ["non-base64 body", block("PRIVATE KEY", "PRIVATE KEY", "this is not base64!")],
    ["missing END", `-----BEGIN PRIVATE KEY-----\n${body}`],
  ])("rejects %s", (_name, text) => {
    expect(isPemBlockValid(text)).toBe(false);
  });
});
