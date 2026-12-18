import { describe, expect, it } from "vitest";
import { SITE_ADAPTERS } from "@nearside/adapters";
import type { SiteAdapter } from "@nearside/adapters";
import { fallbackRedact } from "./content/fallback.js";
import { buildManifest, hostPatterns } from "./manifest.js";
import { MAX_PASTE_CHARS, parseContentRequest } from "./protocol.js";

describe("manifest (NFR-8, NFR-9)", () => {
  const m = buildManifest(SITE_ADAPTERS);
  const json = JSON.stringify(m);

  it("requests host permissions for the launch sites only, over HTTPS", () => {
    expect(m.host_permissions).toEqual([
      "https://chatgpt.com/*",
      "https://claude.ai/*",
      "https://copilot.com/*",
      "https://copilot.microsoft.com/*",
      "https://gemini.google.com/*",
      "https://perplexity.ai/*",
      "https://www.perplexity.ai/*",
    ]);
    expect(json).not.toContain("<all_urls>");
    expect(json).not.toMatch(/\*:\/\/\*|https?:\/\/\*[./]/);
    expect(json).not.toContain("127.0.0.1");
  });

  it("injects the content script on exactly the host permissions", () => {
    const cs = (m.content_scripts as { matches: string[]; run_at: string }[])[0];
    expect(cs?.matches).toEqual(m.host_permissions);
    expect(cs?.run_at).toBe("document_start");
  });

  it("asks for no broad permissions and allows no remote code", () => {
    expect(m.permissions).toEqual(["offscreen", "storage", "alarms", "contextMenus", "sidePanel"]);
    expect(m.side_panel).toEqual({ default_path: "sidepanel.html" });
    expect(json).not.toMatch(/"(tabs|webRequest|scripting|cookies|history|clipboardRead|debugger)"/);
    expect(m.content_security_policy).toEqual({
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    });
    expect(json).not.toContain("externally_connectable");
  });

  it("refuses loopback adapters outside test builds", () => {
    const local: SiteAdapter = { ...SITE_ADAPTERS[0], hosts: ["127.0.0.1"] } as SiteAdapter;
    expect(() => hostPatterns([local])).toThrow(/test builds only/);
    expect(hostPatterns([local], { test: true })).toEqual(["http://127.0.0.1/*"]);
  });
});

describe("fallbackRedact (NFR-11)", () => {
  // Fakes only: AWS's documented example key id and an invented address.
  const text = "AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE\nmail mei.kowalski@tidewater-systems.co\nliteral <EMAIL_1>";

  it("replaces redacting findings with non-restorable markers, never the raw value", () => {
    const r = fallbackRedact(text);
    expect(r.text).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(r.text).not.toContain("tidewater-systems");
    expect(r.text).toContain("[redacted AWS_ACCESS_KEY]");
    expect(r.text).toContain("[redacted EMAIL]");
    expect(r.text).not.toMatch(/<(AWS_ACCESS_KEY|EMAIL)_\d+>/);
    expect(r.redacted).toBe(2);
  });

  it("still escapes placeholder-shaped literals (FR-DET-5)", () => {
    expect(fallbackRedact(text).text).toContain("literal <​EMAIL_1>");
  });

  it("leaves clean text unchanged", () => {
    expect(fallbackRedact("just a question about joins")).toEqual({ text: "just a question about joins", redacted: 0 });
  });
});

describe("parseContentRequest", () => {
  it.each([
    [{ kind: "warm" }, { kind: "warm" }],
    [{ kind: "scan", text: "x" }, { kind: "scan", text: "x" }],
    [{ kind: "scan", text: "x", scope: "claude.ai:other" }, { kind: "scan", text: "x" }],
  ])("accepts %j", (input, expected) => {
    expect(parseContentRequest(input)).toEqual(expected);
  });

  it.each([null, "scan", { kind: "scan" }, { kind: "scan", text: 7 }, { kind: "restore" }, { kind: "scan", text: "a".repeat(MAX_PASTE_CHARS + 1) }])(
    "rejects %j",
    (input) => {
      expect(parseContentRequest(input)).toBeUndefined();
    },
  );
});

describe("parseContentRequest: suggestions (FR-DET-2)", () => {
  it("accepts suggest requests and typed confirmed spans", () => {
    expect(parseContentRequest({ kind: "suggest", text: "hi" })).toEqual({ kind: "suggest", text: "hi" });
    expect(parseContentRequest({ kind: "scan", text: "ask Ann", extra: [{ start: 4, end: 7, type: "PERSON" }] })).toEqual({
      kind: "scan",
      text: "ask Ann",
      extra: [{ start: 4, end: 7, type: "PERSON" }],
    });
  });

  it.each([
    { kind: "scan", text: "ask Ann", extra: [{ start: 4, end: 7, type: "API_KEY" }] },
    { kind: "scan", text: "ask Ann", extra: [{ start: 4, end: 7, type: 3 }] },
    { kind: "suggest" },
    { kind: "suggest", text: "a".repeat(MAX_PASTE_CHARS + 1) },
  ])("rejects %j", (input) => {
    expect(parseContentRequest(input)).toBeUndefined();
  });
});
