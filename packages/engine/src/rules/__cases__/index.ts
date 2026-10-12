import { CLOUD_KEY_CASES } from "./cloud-keys.js";
import type { RuleCases } from "./types.js";

export type { PositiveCase, RuleCases } from "./types.js";

/** Case tables for every built-in rule, keyed by rule ID. */
export const RULE_CASES: Readonly<Record<string, RuleCases>> = {
  ...CLOUD_KEY_CASES,
};
