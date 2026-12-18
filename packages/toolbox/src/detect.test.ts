import { describe, expect, it } from "vitest";
import { base64UrlEncode, utf8Encode } from "@nearside/engine";
import { detectTool } from "./detect.js";

// Built at runtime: no token literal lives in the repo.
const b64 = (obj: unknown): string => base64UrlEncode(utf8Encode(JSON.stringify(obj)));
const JWT = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "user-1", iat: 1_700_000_000 })}.c2lnbmF0dXJl`;

describe("detectTool (FR-TB-11)", () => {
  it.each([
    [JWT, "jwt", JWT],
    [`Bearer ${JWT}`, "jwt", JWT],
    [`  ${JWT}\n`, "jwt", JWT],
  ])("recognises a JWT: %#", (text, tool, input) => {
    expect(detectTool(text)).toEqual({ tool, input });
  });

  it.each(['{"a": 1, "b": [true, null]}', "[1, 2, 3]", '{\n  "nested": {"ok": "yes"}\n}'])(
    "recognises JSON: %s",
    (text) => {
      expect(detectTool(text)?.tool).toBe("json");
    },
  );

  it.each(["0 */6 * * 1-5", "*/15 * * * *", "0 0 12 ? * MON-FRI", "CRON_TZ=UTC 30 2 * * *", "0 30 9 * * ? *"])(
    "recognises cron: %s",
    (text) => {
      expect(detectTool(text)).toEqual({ tool: "cron", input: text });
    },
  );

  it("recognises a /regex/flags literal and keeps the flags", () => {
    expect(detectTool("/^v\\d+\\.\\d+\\.\\d+$/gi")).toEqual({ tool: "regex", input: "^v\\d+\\.\\d+\\.\\d+$", flags: "gi" });
  });

  it.each(["^v\\d+\\.\\d+\\.\\d+$", "[A-Za-z0-9._%+-]+@[a-z]+", "(?:foo|bar).*baz", "\\bAKIA[A-Z2-7]{16}\\b"])(
    "recognises a bare pattern with regex syntax: %s",
    (text) => {
      expect(detectTool(text)).toEqual({ tool: "regex", input: text });
    },
  );

  it.each([
    "",
    "   ",
    "What is this?",
    "the build failed again (see logs) and nobody knows why",
    "1.2.3",
    "/usr/local/bin",
    '{"unterminated": ',
    "not.a.jwt",
    "hello world",
    "12345",
  ])("returns undefined for %j", (text) => {
    expect(detectTool(text)).toBeUndefined();
  });

  it("prefers JWT over regex and JSON over everything for their exact shapes", () => {
    expect(detectTool(JWT)?.tool).toBe("jwt");
    expect(detectTool('["a.*b"]')?.tool).toBe("json");
  });
});
