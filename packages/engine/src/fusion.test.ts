import { describe, expect, it } from "vitest";
import { resolveOverlaps } from "./fusion.js";
import type { Finding, Severity } from "./types.js";

function f(start: number, end: number, severity: Severity, detector = "rule:t"): Finding {
  return { start, end, severity, detector, type: "SECRET", confidence: 1 };
}

describe("resolveOverlaps (FR-DET-3)", () => {
  it("keeps non-overlapping and adjacent spans, sorted by start", () => {
    expect(resolveOverlaps([f(10, 20, "low"), f(0, 10, "high")])).toEqual([
      f(0, 10, "high"),
      f(10, 20, "low"),
    ]);
  });

  it("higher severity wins over a longer span", () => {
    expect(resolveOverlaps([f(0, 30, "high"), f(5, 10, "critical")])).toEqual([
      f(5, 10, "critical"),
    ]);
  });

  it("equal severity: the longer span wins", () => {
    expect(resolveOverlaps([f(5, 10, "medium"), f(0, 30, "medium")])).toEqual([
      f(0, 30, "medium"),
    ]);
  });

  it("full tie: earlier span, then earlier detector, wins deterministically", () => {
    expect(resolveOverlaps([f(2, 12, "high"), f(0, 10, "high")])).toEqual([f(0, 10, "high")]);
    expect(resolveOverlaps([f(0, 10, "high", "rule:a"), f(0, 10, "high", "rule:b")])).toEqual([
      f(0, 10, "high", "rule:a"),
    ]);
  });

  it("a dropped span does not block a later compatible one", () => {
    // B (critical) beats A; C does not overlap B, so it survives even though it overlaps A.
    const a = f(0, 20, "high");
    const b = f(0, 5, "critical");
    const c = f(10, 15, "medium");
    expect(resolveOverlaps([a, b, c])).toEqual([b, c]);
  });
});
