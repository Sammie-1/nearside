import { describe, expect, it } from "vitest";
import { ESCAPE_CHAR as E, unescapeLiterals } from "./placeholder.js";
import { EMPTY_SCOPE, redact } from "./redact.js";
import { compileRule, compileRules } from "./rule-engine.js";
import type { CompiledRule } from "./rule-engine.js";
import { BASE32, fake } from "./rules/__cases__/fake.js";
import { awsAccessKeyId } from "./rules/cloud-keys.js";
import type { Rule } from "./types.js";

const AWS = compileRule(awsAccessKeyId);
const KEY_A = "AKIAIOSFODNN7EXAMPLE";
// Built at runtime: a literal provider-format fake triggers secret-scanning alerts.
const KEY_B = `ASIA${fake(16, BASE32, 7)}`;

const testRule = (patch: Partial<Rule> & Pick<Rule, "id" | "pattern">): CompiledRule =>
  compileRule({ type: "SECRET", severity: "high", description: "test", confidence: 0.9, ...patch });

const EMAIL = testRule({ id: "test-email", type: "EMAIL", pattern: "\\b[a-z]+@example\\.com\\b" });

describe("redact (FR-RH-1)", () => {
  it("replaces a finding with a typed placeholder and reports it", () => {
    const text = `AWS_ACCESS_KEY_ID=${KEY_A}`;
    const r = redact(text, { rules: [AWS] });
    expect(r.sanitized).toBe("AWS_ACCESS_KEY_ID=<AWS_ACCESS_KEY_1>");
    expect(r.findings).toEqual([
      {
        start: 18,
        end: 38,
        type: "AWS_ACCESS_KEY",
        severity: "critical",
        detector: "rule:aws-access-key-id",
        confidence: 0.99,
        action: "redact",
        placeholder: "<AWS_ACCESS_KEY_1>",
      },
    ]);
  });

  it("maps the same value to the same placeholder and new values to new numbers", () => {
    const r = redact(`${KEY_A} ${KEY_B} ${KEY_A}`, { rules: [AWS] });
    expect(r.sanitized).toBe("<AWS_ACCESS_KEY_1> <AWS_ACCESS_KEY_2> <AWS_ACCESS_KEY_1>");
  });

  it("returns clean text unchanged with no findings", () => {
    const r = redact("nothing to see here", { rules: [AWS, EMAIL] });
    expect(r.sanitized).toBe("nothing to see here");
    expect(r.findings).toEqual([]);
  });

  it("gives one value one placeholder even when two rules type it differently", () => {
    const pw = testRule({ id: "test-pw", type: "PASSWORD", pattern: "PW=(?<v>\\S+)", group: "v" });
    const db = testRule({ id: "test-db", type: "DB_PASSWORD", pattern: "db://u:(?<v>[^@\\s]+)@", group: "v" });
    const r = redact("PW=hunter2fake\ndb://u:hunter2fake@h", { rules: [pw, db] });
    expect(r.sanitized).toBe("PW=<PASSWORD_1>\ndb://u:<PASSWORD_1>@h");
    expect(r.findings.map((f) => f.type)).toEqual(["PASSWORD", "DB_PASSWORD"]);
  });

  it("handles findings at both ends of the text", () => {
    expect(redact(`${KEY_A} middle ${KEY_B}`, { rules: [AWS] }).sanitized).toBe(
      "<AWS_ACCESS_KEY_1> middle <AWS_ACCESS_KEY_2>",
    );
  });
});

describe("scope continuity (PRD § Collision and escaping rules)", () => {
  it("continues counters across pastes: a new email after two becomes <EMAIL_3>", () => {
    const first = redact("ann@example.com bob@example.com", { rules: [EMAIL] });
    const second = redact("bob@example.com cat@example.com", {
      rules: [EMAIL],
      scope: first.scope,
    });
    expect(second.sanitized).toBe("<EMAIL_2> <EMAIL_3>");
  });

  it("does not mutate the input scope", () => {
    const first = redact(KEY_A, { rules: [AWS] });
    const snapshot = { counters: { ...first.scope.counters }, size: first.scope.byKey.size };
    redact(KEY_B, { rules: [AWS], scope: first.scope });
    expect(first.scope.counters).toEqual(snapshot.counters);
    expect(first.scope.byKey.size).toBe(snapshot.size);
    expect(EMPTY_SCOPE.byKey.size).toBe(0);
  });

  it("stores only keys produced by keyOf (the vault passes an HMAC)", () => {
    const r = redact(KEY_A, { rules: [AWS], keyOf: (type, value) => `${type}:${String(value.length)}` });
    expect([...r.scope.byKey.keys()]).toEqual(["AWS_ACCESS_KEY:20"]);
    expect([...r.scope.byKey.keys()].some((k) => k.includes(KEY_A))).toBe(false);
  });
});

describe("placeholder-shaped text in the paste (FR-DET-5)", () => {
  it("passes a live placeholder of this scope through untouched", () => {
    const first = redact(KEY_A, { rules: [AWS] });
    const r = redact("why is <AWS_ACCESS_KEY_1> rejected?", { rules: [AWS], scope: first.scope });
    expect(r.sanitized).toBe("why is <AWS_ACCESS_KEY_1> rejected?");
    expect(r.findings).toEqual([]);
  });

  it("escapes an unknown literal and reserves its number", () => {
    const r = redact("template <EMAIL_1> sent to ann@example.com", { rules: [EMAIL] });
    expect(r.sanitized).toBe(`template <${E}EMAIL_1> sent to <EMAIL_2>`);
    expect(r.scope.counters).toEqual({ EMAIL: 2 });
    expect(unescapeLiterals(r.sanitized)).toBe("template <EMAIL_1> sent to <EMAIL_2>");
  });

  it("reserves numbers from bare and lower-case forms without escaping them", () => {
    const r = redact(`API_KEY_3 <aws_access_key_5> ${KEY_A}`, { rules: [AWS] });
    expect(r.sanitized).toBe("API_KEY_3 <aws_access_key_5> <AWS_ACCESS_KEY_6>");
    expect(r.scope.counters).toEqual({ API_KEY: 3, AWS_ACCESS_KEY: 6 });
  });

  it("never reports a finding inside a placeholder literal", () => {
    const greedy = testRule({ id: "test-greedy", severity: "critical", pattern: "[A-Z]+_[0-9]+" });
    const r = redact("<EMAIL_1>", { rules: [greedy] });
    expect(r.findings).toEqual([]);
    expect(r.sanitized).toBe(`<${E}EMAIL_1>`);
  });

  it("does not put unknown type names from the paste into scope counters", () => {
    expect(redact("<FOO_BAR_3> FOO_9", { rules: [AWS] }).scope.counters).toEqual({});
  });
});

describe("propagation: a redacted value is redacted everywhere in the paste", () => {
  const assigned = testRule({ id: "test-assigned", pattern: "key=(?<v>\\S+)", group: "v" });

  it("replaces other whole-token occurrences with the same placeholder", () => {
    const r = redact("key=abc123xyz\nretrying with abc123xyz, then 'abc123xyz'", { rules: [assigned] });
    expect(r.sanitized).toBe("key=<SECRET_1>\nretrying with <SECRET_1>, then '<SECRET_1>'");
    expect(r.findings.map((f) => f.detector)).toEqual([
      "rule:test-assigned",
      "rule:test-assigned+propagated",
      "rule:test-assigned+propagated",
    ]);
  });

  it("ignores occurrences inside longer tokens and values shorter than the minimum", () => {
    expect(redact("key=abc123xyz abc123xyz9 x_abc123xyz", { rules: [assigned] }).sanitized).toBe(
      "key=<SECRET_1> abc123xyz9 x_abc123xyz",
    );
    expect(redact("key=app /srv/app", { rules: [assigned] }).sanitized).toBe("key=<SECRET_1> /srv/app");
  });

  it("does not propagate Medium or flag-only findings", () => {
    const ip = testRule({ id: "test-ip", type: "IP_ADDRESS", severity: "low", pattern: "ip=(?<v>\\S+)", group: "v" });
    expect(redact("ip=203.0.113.9 203.0.113.9", { rules: [ip] }).findings).toHaveLength(1);
    const host = testRule({ id: "test-host", type: "HOSTNAME", severity: "medium", pattern: "@(?<v>[a-z.]+)/", group: "v" });
    expect(redact("x:y@github.com/a see github.com", { rules: [host] }).sanitized).toBe(
      "x:y@<HOSTNAME_1>/a see github.com",
    );
  });

  it("does not match inside dotted or dashed tokens", () => {
    expect(
      redact("key=abc123xyz npm.abc123xyz.io abc123xyz-2 end abc123xyz.", { rules: [assigned] }).sanitized,
    ).toBe("key=<SECRET_1> npm.abc123xyz.io abc123xyz-2 end <SECRET_1>.");
  });
});

describe("policy and overlaps", () => {
  it("flags Low severity findings without replacing them", () => {
    const ip = testRule({
      id: "test-public-ip",
      type: "IP_ADDRESS",
      severity: "low",
      pattern: "\\b203\\.0\\.113\\.[0-9]{1,3}\\b",
    });
    const r = redact("from 203.0.113.9", { rules: [ip] });
    expect(r.sanitized).toBe("from 203.0.113.9");
    expect(r.findings).toEqual([expect.objectContaining({ action: "flag", type: "IP_ADDRESS" })]);
    expect(r.findings[0]).not.toHaveProperty("placeholder");
    expect(r.scope.counters).toEqual({});
  });

  it("resolves overlapping rules by severity before replacing", () => {
    const generic = testRule({ id: "test-generic", pattern: "\\b[A-Z0-9]{20}\\b" });
    const r = redact(KEY_A, { rules: compileRules([awsAccessKeyId]).concat(generic) });
    expect(r.sanitized).toBe("<AWS_ACCESS_KEY_1>");
    expect(r.findings.map((f) => f.detector)).toEqual(["rule:aws-access-key-id"]);
  });
});

describe("redact placements and user spans (FR-UI-3)", () => {
  it("reports where each placeholder sits in the sanitized text, after literal escapes", () => {
    const text = `see <EMAIL_9> then ${KEY_A} and ${KEY_B}`;
    const r = redact(text, { rules: [AWS] });
    expect(r.placed).toHaveLength(2);
    r.findings.forEach((f, i) => {
      const at = r.placed[i];
      expect(at && r.sanitized.slice(at.start, at.end)).toBe(f.placeholder);
    });
    expect(r.sanitized.startsWith(`see <${E}EMAIL_9>`)).toBe(true);
  });

  it("redacts user-marked spans as SECRET and keeps rule findings", () => {
    const text = `token hunter-two-three key ${KEY_A}`;
    const start = text.indexOf("hunter");
    const r = redact(text, { rules: [AWS], extra: [{ start, end: start + 16 }] });
    expect(r.sanitized).toBe("token <SECRET_1> key <AWS_ACCESS_KEY_1>");
    expect(r.findings[0]).toMatchObject({ type: "SECRET", severity: "high", detector: "user", action: "redact" });
  });

  it("ignores user spans that are out of bounds, empty, or cover a placeholder literal", () => {
    const text = "keep <EMAIL_1> as is";
    const lit = text.indexOf("<");
    const r = redact(text, { rules: [AWS], extra: [{ start: -1, end: 3 }, { start: 2, end: 2 }, { start: lit, end: lit + 9 }, { start: 0, end: 999 }] });
    expect(r.findings).toEqual([]);
    expect(r.sanitized).toBe(`keep <${E}EMAIL_1> as is`);
  });
});

describe("typed user-confirmed spans (accepted model suggestions)", () => {
  it("redacts an accepted PERSON suggestion as <PERSON_n>", () => {
    const text = "ask Ann Lee about it";
    const r = redact(text, { rules: [AWS], extra: [{ start: 4, end: 11, type: "PERSON" }] });
    expect(r.sanitized).toBe("ask <PERSON_1> about it");
    expect(r.findings[0]).toMatchObject({ type: "PERSON", severity: "high", detector: "user" });
  });
});
