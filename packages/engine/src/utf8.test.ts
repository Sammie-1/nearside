import { describe, expect, it } from "vitest";
import { utf8Decode, utf8Encode } from "./utf8.js";

// The engine has no host typings; TextEncoder exists at runtime in Node and browsers.
const { TextEncoder } = globalThis as unknown as { TextEncoder: new () => { encode(s: string): Uint8Array } };

describe("utf8", () => {
  it.each(["", "ascii key=1", "café", "東京", "emoji 🔑 key", "\u0000\u007f\u0080\u07ff\u0800\uffff"])(
    "round-trips %j and matches TextEncoder",
    (s) => {
      const bytes = utf8Encode(s);
      expect(Array.from(bytes)).toEqual(Array.from(new TextEncoder().encode(s)));
      expect(utf8Decode(bytes)).toBe(s);
    },
  );

  it("encodes lone surrogates as U+FFFD", () => {
    expect(utf8Decode(utf8Encode("a\ud800b\udc00"))).toBe("a\ufffdb\ufffd");
  });

  it.each([[0xc0, 0x80], [0xe0, 0x80], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xff], [0xe2, 0x82]])(
    "rejects malformed bytes %j",
    (...bytes) => {
      expect(utf8Decode(Uint8Array.from(bytes))).toBeUndefined();
    },
  );
});
