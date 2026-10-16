import { describe, expect, it } from "vitest";
import { addToStats, DEFAULT_SETTINGS, isActiveOn, localDay, parseSettings } from "./settings.js";

describe("parseSettings (FR-CFG-1)", () => {
  it("falls back to defaults for missing or malformed storage", () => {
    expect(parseSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings("junk")).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({ review: "sometimes", failMode: "raw", disabledSites: "claude.ai" })).toEqual(DEFAULT_SETTINGS);
  });

  it("never parses into a raw-insert fail mode", () => {
    expect(parseSettings({ failMode: "insert-raw" }).failMode).toBe("rules-only");
    expect(parseSettings({ failMode: "block" }).failMode).toBe("block");
  });

  it("clamps the vault TTL to 1 hour .. 30 days (PRD § Vault data model)", () => {
    expect(parseSettings({ vaultTtlHours: 0 }).vaultTtlHours).toBe(1);
    expect(parseSettings({ vaultTtlHours: 10_000 }).vaultTtlHours).toBe(720);
    expect(parseSettings({ vaultTtlHours: Number.NaN }).vaultTtlHours).toBe(24);
  });

  it("is active unless off globally or for the site", () => {
    const s = parseSettings({ disabledSites: ["claude.ai", 7] });
    expect(s.disabledSites).toEqual(["claude.ai"]);
    expect(isActiveOn(s, "chatgpt.com")).toBe(true);
    expect(isActiveOn(s, "claude.ai")).toBe(false);
    expect(isActiveOn(parseSettings({ enabled: false }), "chatgpt.com")).toBe(false);
  });
});

describe("addToStats (FR-UI-4)", () => {
  it("counts pastes and types per local day, resetting on a new day", () => {
    const a = addToStats(undefined, "2026-10-16", ["EMAIL", "API_KEY"]);
    const b = addToStats(a, "2026-10-16", ["EMAIL"]);
    expect(b).toEqual({ day: "2026-10-16", pastes: 2, redacted: 3, byType: { EMAIL: 2, API_KEY: 1 } });
    expect(addToStats(b, "2026-10-17", [])).toEqual({ day: "2026-10-17", pastes: 1, redacted: 0, byType: {} });
  });

  it("formats the local day", () => {
    expect(localDay(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});
