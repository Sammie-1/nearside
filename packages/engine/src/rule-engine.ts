// Rule engine (FR-DET-1): runs every compiled rule over the full text and emits spans with
// type, severity, confidence and rule ID. Error messages name the rule, never the text.

import { findRe2Issues } from "./re2.js";
import { isEntityType } from "./types.js";
import type { Finding, Rule } from "./types.js";

export interface CompiledRule {
  readonly rule: Rule;
  readonly regex: RegExp;
  /** Lower-cased `rule.requires`. */
  readonly needles?: readonly string[];
}

const ALLOWED_FLAGS = /^[ims]*$/;

export class RuleCompileError extends Error {
  constructor(
    readonly ruleId: string,
    reason: string,
  ) {
    super(`rule "${ruleId}": ${reason}`);
    this.name = "RuleCompileError";
  }
}

export function compileRule(rule: Rule): CompiledRule {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(rule.id)) {
    throw new RuleCompileError(rule.id, "id must be kebab-case");
  }
  if (!isEntityType(rule.type)) {
    throw new RuleCompileError(rule.id, `unknown entity type ${String(rule.type)}`);
  }
  if (!(rule.confidence > 0 && rule.confidence <= 1)) {
    throw new RuleCompileError(rule.id, "confidence must be in (0, 1]");
  }
  const flags = rule.flags ?? "";
  if (!ALLOWED_FLAGS.test(flags)) {
    throw new RuleCompileError(rule.id, "flags may only contain i, m, s");
  }
  const issues = findRe2Issues(rule.pattern);
  if (issues.length > 0) {
    throw new RuleCompileError(rule.id, issues.map((x) => x.message).join("; "));
  }
  let regex: RegExp;
  try {
    regex = new RegExp(rule.pattern, `gd${flags}`);
  } catch (e) {
    throw new RuleCompileError(rule.id, e instanceof Error ? e.message : "invalid pattern");
  }
  if (rule.group !== undefined && rule.captures !== undefined) {
    throw new RuleCompileError(rule.id, "group and captures are mutually exclusive");
  }
  const groups = [rule.group, ...Object.keys(rule.captures ?? {})];
  for (const name of groups) {
    if (name !== undefined && !rule.pattern.includes(`(?<${name}>`)) {
      throw new RuleCompileError(rule.id, `pattern has no named group "${name}"`);
    }
  }
  for (const [name, capture] of Object.entries(rule.captures ?? {})) {
    if (!isEntityType(capture.type)) {
      throw new RuleCompileError(rule.id, `capture "${name}" has unknown type`);
    }
  }
  if (rule.requires?.some((n) => n === "")) {
    throw new RuleCompileError(rule.id, "requires must not contain empty strings");
  }
  const needles = rule.requires?.map((n) => n.toLowerCase());
  return needles === undefined ? { rule, regex } : { rule, regex, needles };
}

export function compileRules(rules: readonly Rule[]): CompiledRule[] {
  const seen = new Set<string>();
  return rules.map((rule) => {
    if (seen.has(rule.id)) throw new RuleCompileError(rule.id, "duplicate id");
    seen.add(rule.id);
    return compileRule(rule);
  });
}

/** All validated rule hits, in rule order then text order. Overlaps are left to fusion. */
export function runRules(text: string, rules: readonly CompiledRule[]): Finding[] {
  const findings: Finding[] = [];
  let lower: string | undefined;
  for (const { rule, regex, needles } of rules) {
    if (needles) {
      lower ??= text.toLowerCase();
      const hay = lower;
      if (!needles.some((n) => hay.includes(n))) continue;
    }
    const detector = `rule:${rule.id}`;
    const subtype = rule.subtype === undefined ? {} : { subtype: rule.subtype };
    for (const m of text.matchAll(regex)) {
      const whole = m.indices?.[0];
      if (!whole) continue;

      if (rule.captures === undefined) {
        const range = rule.group === undefined ? whole : m.indices?.groups?.[rule.group];
        if (!range) continue;
        const [start, end] = range;
        if (end <= start) continue;
        if (rule.validate && !rule.validate(text.slice(start, end), { text, start, end })) {
          continue;
        }
        findings.push({
          start,
          end,
          type: rule.type,
          severity: rule.severity,
          detector,
          confidence: rule.confidence,
          ...subtype,
        });
        continue;
      }

      const [mStart, mEnd] = whole;
      if (rule.validate && !rule.validate(m[0], { text, start: mStart, end: mEnd })) continue;
      for (const [name, capture] of Object.entries(rule.captures)) {
        const range = m.indices?.groups?.[name];
        if (!range) continue;
        const [start, end] = range;
        if (end <= start) continue;
        if (capture.validate && !capture.validate(text.slice(start, end), { text, start, end })) {
          continue;
        }
        findings.push({
          start,
          end,
          type: capture.type,
          severity: capture.severity ?? rule.severity,
          detector,
          confidence: rule.confidence,
          ...subtype,
        });
      }
    }
  }
  return findings;
}
