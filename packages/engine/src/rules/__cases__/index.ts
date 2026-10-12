import { CLOUD_KEY_CASES } from "./cloud-keys.js";
import { CONNECTION_STRING_CASES } from "./connection-strings.js";
import { CREDENTIAL_CASES } from "./credentials.js";
import { NETWORK_CASES } from "./network.js";
import { PII_CASES } from "./pii.js";
import { PRIVATE_KEY_CASES } from "./private-keys.js";
import { SAAS_TOKEN_CASES } from "./saas-tokens.js";
import type { RuleCases } from "./types.js";

export type { PositiveCase, RuleCases } from "./types.js";

/** Case tables for every built-in rule, keyed by rule ID. */
export const RULE_CASES: Readonly<Record<string, RuleCases>> = {
  ...CLOUD_KEY_CASES,
  ...SAAS_TOKEN_CASES,
  ...PRIVATE_KEY_CASES,
  ...CONNECTION_STRING_CASES,
  ...CREDENTIAL_CASES,
  ...PII_CASES,
  ...NETWORK_CASES,
};
