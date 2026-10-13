import { describe, expect, it } from "vitest";
import {
  adapterFor,
  conversationId,
  isTabScope,
  scopeFor,
  SITE_ADAPTERS,
  siteOfScope,
  urlParts,
  validateAdapter,
} from "./index.js";
import type { SiteAdapter } from "./index.js";

const LAUNCH_HOSTS = ["chatgpt.com", "claude.ai", "gemini.google.com", "copilot.microsoft.com", "perplexity.ai"];

function adapter(site: string): SiteAdapter {
  const a = SITE_ADAPTERS.find((x) => x.site === site);
  if (!a) throw new Error(`no adapter for ${site}`);
  return a;
}

describe("bundled adapters (FR-INT-7)", () => {
  it("cover exactly the PRD launch sites and validate", () => {
    expect(SITE_ADAPTERS.map((a) => a.site).sort()).toEqual([...LAUNCH_HOSTS].sort());
    for (const a of SITE_ADAPTERS) expect(validateAdapter(a)).toEqual([]);
  });

  it.each([
    ["https://chatgpt.com/c/6710aa2b-1c3d-8000-9f1e-0123456789ab", "chatgpt.com", "6710aa2b-1c3d-8000-9f1e-0123456789ab"],
    ["https://chatgpt.com/g/g-abc123-helper/c/6710aa2b-1c3d-8000", "chatgpt.com", "6710aa2b-1c3d-8000"],
    ["https://claude.ai/chat/0f5e7c1a-2b3d-4e5f-8a9b-0c1d2e3f4a5b", "claude.ai", "0f5e7c1a-2b3d-4e5f-8a9b-0c1d2e3f4a5b"],
    ["https://gemini.google.com/app/3f9a2b7c1d0e5f64", "gemini.google.com", "3f9a2b7c1d0e5f64"],
    ["https://gemini.google.com/u/1/app/3f9a2b7c1d0e5f64?hl=en", "gemini.google.com", "3f9a2b7c1d0e5f64"],
    ["https://copilot.microsoft.com/chats/AbC123xYz9", "copilot.microsoft.com", "AbC123xYz9"],
    ["https://www.perplexity.ai/search/how-to-rotate-keys-Ab1.Cd2", "perplexity.ai", "how-to-rotate-keys-Ab1.Cd2"],
  ])("parses %s", (url, site, id) => {
    const a = adapterFor(url, SITE_ADAPTERS);
    expect(a?.site).toBe(site);
    if (!a) return;
    expect(conversationId(url, a)).toBe(id);
    expect(scopeFor(url, a, { tabId: 3, epoch: 1 })).toBe(`${site}:${id}`);
  });

  it.each(["https://chatgpt.com/", "https://claude.ai/new", "https://gemini.google.com/app"])(
    "uses a tab-session scope for a new chat at %s",
    (url) => {
      const a = adapterFor(url, SITE_ADAPTERS);
      if (!a) throw new Error("no adapter");
      const scope = scopeFor(url, a, { tabId: 12, epoch: 4 });
      expect(scope).toBe(`${a.site}:tab-12-4`);
      expect(isTabScope(scope)).toBe(true);
      expect(siteOfScope(scope)).toBe(a.site);
    },
  );

  it.each([
    "http://chatgpt.com/c/6710aa2b-1c3d", // not HTTPS
    "https://chatgpt.com.evil.example/c/6710aa2b-1c3d",
    "https://evil.example/?u=https://claude.ai/chat/0f5e7c1a",
    "https://user@claude.ai.evil.example/",
    "chrome-extension://abc/popup.html",
    "not a url",
  ])("matches no adapter for %s", (url) => {
    expect(adapterFor(url, SITE_ADAPTERS)).toBeUndefined();
  });

  it("allows plain HTTP only on loopback (test harness adapters)", () => {
    const local: SiteAdapter = { ...adapter("claude.ai"), site: "127.0.0.1", hosts: ["127.0.0.1"] };
    expect(adapterFor("http://127.0.0.1:4317/prosemirror.html", [local])?.site).toBe("127.0.0.1");
  });

  it("splits URLs without the URL global", () => {
    expect(urlParts("https://Claude.AI:443/chat/x?y#z")).toEqual({ scheme: "https", host: "claude.ai", path: "/chat/x" });
    expect(urlParts("https://claude.ai")).toEqual({ scheme: "https", host: "claude.ai", path: "/" });
  });
});

describe("validateAdapter", () => {
  const good = adapter("claude.ai");

  it.each([
    ["backreference", { ...good, conversationId: { from: "url-path", pattern: "^/(a)\\1" } }, "backreference"],
    ["lookbehind", { ...good, conversationId: { from: "url-path", pattern: "(?<=/chat/)(x)" } }, "lookbehind"],
    ["no capture group", { ...good, conversationId: { from: "url-path", pattern: "^/chat/" } }, "capture group"],
    ["bad insert method", { ...good, input: { selector: "textarea", insert: "innerHTML" } }, "insert"],
    ["script in selector", { ...good, input: { selector: "<script>", insert: "execCommand" } }, "selector"],
    ["upper-case host", { ...good, hosts: ["Claude.ai"] }, "hosts"],
    ["bad verified date", { ...good, verified: "last week" }, "verified"],
  ])("rejects %s", (_name, value, fragment) => {
    expect(validateAdapter(value).join(" ")).toContain(fragment);
  });

  it("rejects non-objects", () => {
    expect(validateAdapter(null)).toEqual(["adapter must be an object"]);
    expect(validateAdapter([])).toEqual(["adapter must be an object"]);
  });
});
