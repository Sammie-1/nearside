import { describe, expect, it } from "vitest";
import { base64UrlEncode, utf8Encode } from "@nearside/engine";
import { buildPanelView, MAX_PANEL_INPUT } from "./sidepanel-model.js";
import type { PanelView } from "./sidepanel-model.js";

const NOW = new Date("2026-12-18T10:00:00Z");
const b64 = (obj: unknown): string => base64UrlEncode(utf8Encode(JSON.stringify(obj)));
// Built at runtime: no token literal lives in the repo.
const JWT = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "user-1", exp: 1_700_000_000, role: "admin" })}.c2lnbmF0dXJl`;

const text = (v: PanelView): string =>
  v.sections.map((s) => [s.title, ...(s.lines ?? []).map((l) => l.text), s.code ?? ""].join("\n")).join("\n");

describe("buildPanelView (FR-TB-11)", () => {
  it("decodes a JWT: header, claims with fixed RFC text, expiry warning", () => {
    const v = buildPanelView(JWT, NOW);
    expect(v.tool).toBe("jwt");
    expect(v.sections.map((s) => s.title)).toEqual(
      expect.arrayContaining(["Warnings", "Header", "Claims", "Signature"]),
    );
    const all = text(v);
    expect(all).toMatch(/sub: user-1 — /);
    expect(all).toMatch(/role: admin — custom claim/);
    expect(all).toMatch(/expired/i);
  });

  it("flags secrets with their type only and never echoes the value (FR-TB-6)", () => {
    const v = buildPanelView(JWT, NOW);
    const sensitive = v.sections.find((s) => s.title === "Sensitive values");
    expect(sensitive?.tone).toBe("warn");
    expect(text(v)).toContain("JWT");
    expect(text(v)).not.toContain(JWT);
  });

  it("formats JSON and reports its shape", () => {
    const v = buildPanelView('{"a":{"b":[1,2]},"c":true}', NOW);
    expect(v.tool).toBe("json");
    expect(text(v)).toContain('"b": [');
    expect(text(v)).toMatch(/keys, nesting depth 3/);
  });

  it("explains cron with next runs in local time and UTC", () => {
    const v = buildPanelView("0 */6 * * 1-5", NOW);
    expect(v.tool).toBe("cron");
    const utc = v.sections.find((s) => s.title === "Next runs (UTC)");
    expect(utc?.lines?.[0]?.text).toBe("2026-12-18T12:00:00.000Z");
    expect(utc?.lines).toHaveLength(5);
  });

  it("explains a regex literal with nesting, flags and ReDoS warnings", () => {
    const v = buildPanelView("/^(a+)+$/i", NOW);
    expect(v.tool).toBe("regex");
    expect(v.sections.find((s) => s.title === "Flags")?.lines?.[0]?.text).toBe("i");
    expect(v.sections.find((s) => s.title === "Catastrophic backtracking risk")?.tone).toBe("error");
    expect(v.sections[0]?.lines?.some((l) => (l.indent ?? 0) > 0)).toBe(true);
  });

  it("lets the user force a tool, and reports parse errors for that tool", () => {
    const v = buildPanelView("not json", NOW, "json");
    expect(v.tool).toBe("json");
    expect(v.sections[0]).toMatchObject({ title: "Invalid JSON", tone: "error" });
  });

  it("says when nothing is recognised", () => {
    const v = buildPanelView("just some words", NOW);
    expect(v).toMatchObject({ tool: "unknown", heading: "Not recognised" });
  });

  it("refuses inputs over the cap without parsing them", () => {
    const v = buildPanelView("a".repeat(MAX_PANEL_INPUT + 1), NOW);
    expect(v.heading).toBe("Selection too large");
  });
});
