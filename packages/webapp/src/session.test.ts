import { describe, expect, it } from "vitest";
import { BUILTIN_RULES, compileRules } from "@nearside/engine";
import { ScrubSession } from "./session.js";

const rules = compileRules(BUILTIN_RULES);
// Fake values only: AWS's documented example key id, invented addresses.
const KEY = "AKIAIOSFODNN7EXAMPLE";
const MAIL = "mei.kowalski@tidewater-systems.co";
const MAIL2 = "farid.ferreira@oakmere-works.app";

describe("ScrubSession (FR-WEB-2, FR-WEB-3)", () => {
  it("previews without remembering, so typing never burns placeholder numbers", () => {
    const s = new ScrubSession(rules);
    for (const partial of ["mail mei.kowalski@tidewater-systems.c", "mail mei.kowalski@tidewater-systems.co"]) s.preview(partial);
    expect(s.size).toBe(0);
    expect(s.commit(`mail ${MAIL}`).sanitized).toBe("mail <EMAIL_1>");
    expect(s.size).toBe(1);
  });

  it("reports where each placeholder sits for highlighting", () => {
    const r = new ScrubSession(rules).preview(`key ${KEY} and ${MAIL}`);
    expect(r.sanitized).toBe("key <AWS_ACCESS_KEY_1> and <EMAIL_1>");
    for (const f of r.findings) expect(r.sanitized.slice(f.outStart, f.outEnd)).toBe(f.placeholder);
  });

  it("keeps numbering across commits and restores answers", () => {
    const s = new ScrubSession(rules);
    s.commit(`mail ${MAIL}`);
    expect(s.commit(`${MAIL2} and ${MAIL}`).sanitized).toBe("<EMAIL_2> and <EMAIL_1>");
    const r = s.restore("Write to <EMAIL_1>, cc EMAIL_2, not <EMAIL_9>.");
    expect(r.text).toBe(`Write to ${MAIL}, cc ${MAIL2}, not <EMAIL_9>.`);
    expect(r.restored).toBe(2);
    expect(r.unknown).toBe(1);
  });

  it("forgets everything on clear", () => {
    const s = new ScrubSession(rules);
    s.commit(MAIL);
    s.clear();
    expect(s.size).toBe(0);
    expect(s.restore("<EMAIL_1>").text).toBe("<EMAIL_1>");
    expect(s.commit(MAIL2).sanitized).toBe("<EMAIL_1>");
  });
});
