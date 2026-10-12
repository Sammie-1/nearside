// Cloud provider credentials (PRD § Detection taxonomy: Cloud access key / Cloud secret key,
// Critical). Prefix-anchored where the provider has a prefix; context-anchored otherwise.

import { shannonEntropy } from "../entropy.js";
import type { Rule, Validator } from "../types.js";
import { all, bounded, randomLooking } from "./helpers.js";

const B64_CHAR = /[A-Za-z0-9/+]/;
/** `key = value`, `key: value`, `"key": "value"`, `key => 'value'`. */
const ASSIGN = `["']?\\s*(?:[:=]|=>)\\s*["']?`;

export const awsAccessKeyId: Rule = {
  id: "aws-access-key-id",
  type: "AWS_ACCESS_KEY",
  severity: "critical",
  description:
    "AWS access key ID: AKIA (long-term) or ASIA (STS temporary) + 16 base32 chars. " +
    "Other AWS prefixes (AIDA, AROA, …) are unique IDs, not credentials.",
  pattern: "\\b(?:AKIA|ASIA)[A-Z2-7]{16}\\b",
  confidence: 0.99,
  // Real IDs are random; AKIAXXXXXXXXXXXXXXXX-style doc placeholders are not.
  validate: (v) => shannonEntropy(v.slice(4)) >= 2.5,
};

export const awsSecretAccessKey: Rule = {
  id: "aws-secret-access-key",
  type: "AWS_SECRET_KEY",
  severity: "critical",
  description: "40-char base64 AWS secret key next to an aws secret key name.",
  pattern: `(?:aws_?secret_?access_?key|aws_?secret_?key|secret_?access_?key)${ASSIGN}(?<secret>[A-Za-z0-9/+]{40})`,
  flags: "i",
  group: "secret",
  confidence: 0.97,
  validate: all(bounded(B64_CHAR), randomLooking(4, 40)),
};

/** An AWS hint within 400 chars before the match: provider "aws", aws_*, or a key ID. */
const awsContext: Validator = (_v, { text, start }) =>
  /\baws\b|aws_|AKIA[A-Z2-7]{16}|ASIA[A-Z2-7]{16}/i.test(text.slice(Math.max(0, start - 400), start));

export const awsSecretKeyInContext: Rule = {
  id: "aws-secret-key-in-context",
  type: "AWS_SECRET_KEY",
  severity: "critical",
  description:
    "40-char base64 secret assigned to a bare secret_key (Terraform, boto) with AWS context nearby.",
  pattern: `\\bsecret_?key${ASSIGN}(?<secret>[A-Za-z0-9/+]{40})`,
  flags: "i",
  group: "secret",
  confidence: 0.93,
  validate: all(bounded(B64_CHAR), randomLooking(4, 40), awsContext),
};

export const awsSessionToken: Rule = {
  id: "aws-session-token",
  type: "SESSION_ID",
  severity: "critical",
  subtype: "aws-session-token",
  description: "STS session token (long base64) assigned to aws_session_token.",
  pattern: `aws_?session_?token${ASSIGN}(?<secret>[A-Za-z0-9/+=]{100,})`,
  flags: "i",
  group: "secret",
  confidence: 0.95,
  validate: randomLooking(4, 100),
};

export const gcpApiKey: Rule = {
  id: "gcp-api-key",
  type: "GCP_KEY",
  severity: "critical",
  description: "Google API key: AIza + 35 base64url chars.",
  pattern: "AIza[0-9A-Za-z_-]{35}",
  confidence: 0.98,
  validate: bounded(),
};

export const gcpOauthClientSecret: Rule = {
  id: "gcp-oauth-client-secret",
  type: "GCP_KEY",
  severity: "critical",
  subtype: "oauth-client-secret",
  description: "Google OAuth client secret: GOCSPX- + 28 base64url chars.",
  pattern: "GOCSPX-[A-Za-z0-9_-]{28}",
  confidence: 0.98,
  validate: bounded(),
};

export const azureStorageAccountKey: Rule = {
  id: "azure-storage-account-key",
  type: "AZURE_KEY",
  severity: "critical",
  subtype: "storage-account-key",
  description: "AccountKey= in an Azure Storage connection string (88-char base64).",
  pattern: "AccountKey=(?<secret>[A-Za-z0-9+/]{86}==)",
  flags: "i",
  group: "secret",
  confidence: 0.98,
  validate: bounded(B64_CHAR),
};

export const azureSasSignature: Rule = {
  id: "azure-sas-signature",
  type: "AZURE_KEY",
  severity: "critical",
  subtype: "sas-signature",
  description: "sig= query parameter of a shared access signature URL.",
  pattern: "[?&]sig=(?<secret>[A-Za-z0-9%+/=]{30,})",
  group: "secret",
  confidence: 0.9,
};

const AZ_SECRET_CHAR = /[A-Za-z0-9_~.-]/;

export const azureAdClientSecret: Rule = {
  id: "azure-ad-client-secret",
  type: "AZURE_KEY",
  severity: "critical",
  subtype: "client-secret",
  description: "Microsoft Entra ID (Azure AD) client secret: 3 chars, digit, Q~, 31–34 chars.",
  pattern: "[A-Za-z0-9_~.-]{3}[0-9]Q~[A-Za-z0-9_~.-]{31,34}",
  confidence: 0.95,
  validate: bounded(AZ_SECRET_CHAR),
};

export const alibabaAccessKeyId: Rule = {
  id: "alibaba-access-key-id",
  type: "API_KEY",
  severity: "critical",
  subtype: "alibaba",
  description: "Alibaba Cloud AccessKey ID: LTAI + 12–20 alphanumerics.",
  pattern: "LTAI[A-Za-z0-9]{12,20}",
  confidence: 0.9,
  validate: bounded(/[A-Za-z0-9]/),
};

export const digitalOceanToken: Rule = {
  id: "digitalocean-token",
  type: "API_KEY",
  severity: "critical",
  subtype: "digitalocean",
  description: "DigitalOcean personal/OAuth/refresh token: do[opr]_v1_ + 64 hex.",
  pattern: "do[opr]_v1_[a-f0-9]{64}",
  confidence: 0.99,
  validate: bounded(),
};

export const CLOUD_KEY_RULES: readonly Rule[] = [
  awsAccessKeyId,
  awsSecretAccessKey,
  awsSecretKeyInContext,
  awsSessionToken,
  gcpApiKey,
  gcpOauthClientSecret,
  azureStorageAccountKey,
  azureSasSignature,
  azureAdClientSecret,
  alibabaAccessKeyId,
  digitalOceanToken,
];
