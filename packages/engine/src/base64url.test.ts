import { describe, expect, it } from "vitest";
import { asciiToBytes, base64UrlDecode, base64UrlEncode, bytesToAscii } from "./base64url.js";

describe("base64url", () => {
  it("encodes a known JWT header", () => {
    const bytes = asciiToBytes('{"alg":"HS256","typ":"JWT"}');
    expect(bytes && base64UrlEncode(bytes)).toBe("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");
  });

  it("round-trips every length 0–16 and all byte values", () => {
    for (let len = 0; len <= 16; len++) {
      const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 37 + len * 11) & 0xff);
      expect(base64UrlDecode(base64UrlEncode(bytes))).toEqual(bytes);
    }
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(base64UrlDecode(base64UrlEncode(all))).toEqual(all);
  });

  it("accepts padding and the standard alphabet", () => {
    expect(bytesToAscii(base64UrlDecode("YQ==") ?? new Uint8Array())).toBe("a");
    expect(base64UrlDecode("-_-_")).toEqual(base64UrlDecode("+/+/"));
  });

  it.each(["ab$c", "abcde", "é123"])("rejects %s", (input) => {
    expect(base64UrlDecode(input)).toBeUndefined();
  });

  it("ascii helpers reject non-ASCII", () => {
    expect(asciiToBytes("é")).toBeUndefined();
    expect(bytesToAscii(Uint8Array.of(0xff))).toBeUndefined();
  });
});
