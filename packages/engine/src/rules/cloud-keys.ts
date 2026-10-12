// Cloud provider access keys (PRD § Detection taxonomy: Cloud access key, Critical).

import type { Rule } from "../types.js";

export const awsAccessKeyId: Rule = {
  id: "aws-access-key-id",
  type: "AWS_ACCESS_KEY",
  severity: "critical",
  description:
    "AWS access key ID: AKIA (long-term) or ASIA (STS temporary) + 16 base32 chars. " +
    "Other AWS prefixes (AIDA, AROA, …) are unique IDs, not credentials.",
  pattern: "\\b(?:AKIA|ASIA)[A-Z2-7]{16}\\b",
  confidence: 0.99,
};

export const CLOUD_KEY_RULES: readonly Rule[] = [awsAccessKeyId];
