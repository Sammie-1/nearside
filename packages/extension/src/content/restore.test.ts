import { describe, expect, it } from "vitest";
import { countPlaceholders } from "./restore.js";

describe("countPlaceholders (FR-RH-3 trigger)", () => {
  it.each([
    ["Use <API_KEY_1> with <EMAIL_2>.", 2],
    ["HTML-escaped &lt;EMAIL_1&gt;", 1],
    [String.raw`markdown \<API\_KEY\_1\>`, 1],
    ["lower case <api_key_1>", 1],
    ["bare EMAIL_1 and IP_ADDRESS_3", 2],
    ["invented <WIDGET_4>", 1],
    ["custom CUSTOM_PROJECT_2", 1],
  ])("counts %j", (text, n) => {
    expect(countPlaceholders(text)).toBe(n);
  });

  it.each(["HTTP_2 and UTF_8 and MAX_RETRIES_3", "api_key_1 = load()", "no placeholders here", "a <b> tag"])("ignores %j", (text) => {
    expect(countPlaceholders(text)).toBe(0);
  });
});
