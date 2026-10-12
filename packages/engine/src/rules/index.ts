import type { Rule } from "../types.js";
import { CLOUD_KEY_RULES } from "./cloud-keys.js";
import { CONNECTION_STRING_RULES } from "./connection-strings.js";
import { CREDENTIAL_RULES } from "./credentials.js";
import { NETWORK_RULES } from "./network.js";
import { PII_RULES } from "./pii.js";
import { PRIVATE_KEY_RULES } from "./private-keys.js";
import { SAAS_TOKEN_RULES } from "./saas-tokens.js";

/** Every built-in rule, in evaluation order (order breaks exact-span ties in fusion). */
export const BUILTIN_RULES: readonly Rule[] = [
  ...PRIVATE_KEY_RULES,
  ...CLOUD_KEY_RULES,
  ...SAAS_TOKEN_RULES,
  ...CONNECTION_STRING_RULES,
  ...CREDENTIAL_RULES,
  ...PII_RULES,
  ...NETWORK_RULES,
];
