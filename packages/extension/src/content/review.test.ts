import { describe, expect, it } from "vitest";
import type { WireFinding } from "../protocol.js";
import { applyDecisions, needsReview, segments, summarize } from "./review.js";

// Fake values only.
const original = "key AKIAIOSFODNN7EXAMPLE mail ann@tidewater-systems.co ip 10.1.2.3 <EMAIL_1>";
const sanitized = "key <AWS_ACCESS_KEY_1> mail <EMAIL_1> ip <IP_ADDRESS_1> <\u200BEMAIL_1>";
const at = (s: string, needle: string): [number, number] => {
  const i = s.indexOf(needle);
  return [i, i + needle.length];
};
const finding = (type: WireFinding["type"], severity: WireFinding["severity"], value: string, ph: string): WireFinding => {
  const [start, end] = at(original, value);
  const [outStart, outEnd] = at(sanitized, ph);
  return { start, end, type, severity, action: "redact", placeholder: ph, outStart, outEnd };
};
const FINDINGS: WireFinding[] = [
  finding("AWS_ACCESS_KEY", "critical", "AKIAIOSFODNN7EXAMPLE", "<AWS_ACCESS_KEY_1>"),
  finding("EMAIL", "high", "ann@tidewater-systems.co", "<EMAIL_1>"),
  finding("IP_ADDRESS", "medium", "10.1.2.3", "<IP_ADDRESS_1>"),
];

describe("review model (FR-UI-1/2/3)", () => {
  it("summarizes redacted findings by type", () => {
    const extra: WireFinding = { start: 0, end: 1, type: "EMAIL", severity: "high", action: "redact" };
    const flagged: WireFinding = { start: 0, end: 1, type: "RESOURCE_ID", severity: "low", action: "flag" };
    expect(summarize([...FINDINGS, extra, flagged])).toBe("2 emails, 1 AWS access key, 1 IP address");
    expect(summarize([])).toBe("");
  });

  it("stops on Critical findings in the default mode only", () => {
    expect(needsReview(FINDINGS, "critical")).toBe(true);
    expect(needsReview(FINDINGS.slice(1), "critical")).toBe(false);
    expect(needsReview(FINDINGS.slice(1), "always")).toBe(true);
    expect(needsReview(FINDINGS, "off")).toBe(false);
  });

  it("puts un-redacted values back and keeps everything else exactly as the engine made it", () => {
    expect(applyDecisions(original, sanitized, FINDINGS, new Set())).toBe(sanitized);
    expect(applyDecisions(original, sanitized, FINDINGS, new Set([1]))).toBe(
      "key <AWS_ACCESS_KEY_1> mail ann@tidewater-systems.co ip <IP_ADDRESS_1> <\u200BEMAIL_1>",
    );
    expect(applyDecisions(original, sanitized, FINDINGS, new Set([0, 2]))).toBe(
      "key AKIAIOSFODNN7EXAMPLE mail <EMAIL_1> ip 10.1.2.3 <\u200BEMAIL_1>",
    );
  });

  it("segments the original into plain and highlighted parts with offsets", () => {
    const segs = segments(original, FINDINGS);
    expect(segs.map((s) => s.text).join("")).toBe(original);
    expect(segs.filter((s) => s.finding !== undefined).map((s) => s.text)).toEqual(["AKIAIOSFODNN7EXAMPLE", "ann@tidewater-systems.co", "10.1.2.3"]);
    for (const s of segs) expect(original.slice(s.offset, s.offset + s.text.length)).toBe(s.text);
  });
});
