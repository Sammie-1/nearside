// Rule engine (FR-DET-1): runs every compiled rule over the full text and emits spans with
// type, severity, confidence and rule ID. Error messages name the rule, never the text.

import { findRe2Issues } from "./re2.js";
import { isEntityType } from "./types.js";
import type { Finding, Rule } from "./types.js";

export interface CompiledRule {
  readonly rule: Rule;
  readonly regex: RegExp;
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
  if (rule.group !== undefined && !rule.pattern.includes(`(?<${rule.group}>`)) {
    throw new RuleCompileError(rule.id, `pattern has no named group "${rule.group}"`);
  }
  return { rule, regex };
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
  for (const { rule, regex } of rules) {
    for (const m of text.matchAll(regex)) {
      const range = rule.group === undefined ? m.indices?.[0] : m.indices?.groups?.[rule.group];
      if (!range) continue;
      const [start, end] = range;
      if (end <= start) continue;
      if (rule.validate && !rule.validate(text.slice(start, end))) continue;
      findings.push({
        start,
        end,
        type: rule.type,
        severity: rule.severity,
        detector: `rule:${rule.id}`,
        confidence: rule.confidence,
        ...(rule.subtype === undefined ? {} : { subtype: rule.subtype }),
      });
    }
  }
  return findings;
}
