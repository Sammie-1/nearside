// Network and infrastructure identifiers (PRD § Detection taxonomy: Private IP — Medium,
// redact; Public IP — Low, flag; Internal hostname — Medium; Cloud resource ID — Low, flag;
// Customer ID — Medium). Hostname policy follows open question 5: only internal suffixes
// are redacted by default; org domain lists (ENT-4) come with FR-DET-4.

import type { Rule, Validator } from "../types.js";
import { all, bounded, notFollowedBy, notPrecededBy } from "./helpers.js";

function octets(v: string): number[] | undefined {
  const parts = v.split("/")[0]?.split(".").map(Number) ?? [];
  if (parts.length !== 4 || parts.some((o) => !Number.isInteger(o) || o > 255)) return undefined;
  return parts;
}

/** RFC 1918 and link-local (169.254/16). */
export function isPrivateIpv4(v: string): boolean {
  const o = octets(v);
  if (!o) return false;
  const [a = 0, b = 0] = o;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

function isPublicIpv4(v: string): boolean {
  const o = octets(v);
  if (!o) return false;
  const [a = 0] = o;
  if (isPrivateIpv4(v)) return false;
  // 0/8, loopback, multicast and reserved: not interesting as findings.
  return a !== 0 && a !== 127 && a < 224;
}

/**
 * Not part of a longer dotted run (versions like 1.2.3.4.5) or a word (v10.0.0.1).
 * A leading `-` is allowed so both ends of `10.0.0.1-10.0.0.9` count.
 */
const standaloneDotted: Validator = all(
  notPrecededBy(/[A-Za-z0-9_.]/),
  notFollowedBy(/\.?[0-9]/),
);

export const privateIpv4: Rule = {
  id: "private-ipv4",
  type: "IP_ADDRESS",
  severity: "medium",
  subtype: "private",
  description: "Private IPv4 address or CIDR (RFC 1918, link-local).",
  pattern: "(?:10|172|192|169)\\.[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}(?:/[0-9]{1,2})?",
  confidence: 0.95,
  validate: all(standaloneDotted, isPrivateIpv4),
};

export const publicIpv4: Rule = {
  id: "public-ipv4",
  type: "IP_ADDRESS",
  severity: "low",
  subtype: "public",
  description: "Public IPv4 address (flagged, not redacted).",
  pattern: "[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}",
  confidence: 0.8,
  validate: all(standaloneDotted, isPublicIpv4),
};

const validIpv6: Validator = (v) => {
  if (v.includes(":::")) return false;
  const doubles = v.split("::").length - 1;
  if (doubles > 1) return false;
  const groups = v.split(":").filter((g) => g !== "");
  if (groups.some((g) => g.length > 4)) return false;
  return doubles === 1 ? groups.length < 8 : groups.length === 8;
};

export const privateIpv6: Rule = {
  id: "private-ipv6",
  type: "IP_ADDRESS",
  severity: "medium",
  subtype: "private",
  description: "IPv6 unique-local (fc00::/7) or link-local (fe80::/10) address.",
  pattern: "(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):[0-9a-f:]*[0-9a-f]",
  flags: "i",
  confidence: 0.9,
  validate: all(bounded(/[0-9A-Za-z:]/), validIpv6),
};

const CODE_RECEIVERS = /^(?:this|self|window|document|globalThis|process|module|exports|os|sys)\./i;

export const internalHostname: Rule = {
  id: "internal-hostname",
  type: "HOSTNAME",
  severity: "medium",
  description: "Host under an internal suffix: .internal, .local, .corp, .lan, .intranet, .home.arpa.",
  // At most 8 labels before the suffix: an unbounded `+` was quadratic on dotted runs.
  pattern:
    "(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.){1,8}(?:internal|local|corp|lan|intranet|home\\.arpa)",
  flags: "i",
  confidence: 0.9,
  validate: all(
    notPrecededBy(/[A-Za-z0-9_.-]/),
    notFollowedBy(/[A-Za-z0-9_-]|\.[A-Za-z0-9]|\(/), // settings.local.json, foo.local()
    (v) => !CODE_RECEIVERS.test(v),
  ),
  requires: [".internal", ".local", ".corp", ".lan", ".intranet", ".home.arpa"],
};

export const awsArn: Rule = {
  id: "aws-arn",
  type: "RESOURCE_ID",
  severity: "low",
  subtype: "aws-arn",
  description: "AWS ARN with an account ID (flagged, not redacted).",
  pattern: "arn:aws[a-z-]*:[a-z0-9-]+:[a-z0-9-]*:[0-9]{12}:[A-Za-z0-9_./:*+=,@-]+",
  confidence: 0.95,
  validate: bounded(/[A-Za-z0-9_]/),
};

export const awsResourceId: Rule = {
  id: "aws-resource-id",
  type: "RESOURCE_ID",
  severity: "low",
  subtype: "aws",
  description: "AWS resource IDs: vpc-, subnet-, sg-, i-, ami-, vol-, … + 8 or 17 hex.",
  pattern:
    "(?:vpc|subnet|sg|igw|nat|eni|vol|snap|ami|i|rtb|acl|eipalloc|tgw|vpce|lt|pcx)-(?:[0-9a-f]{17}|[0-9a-f]{8})",
  confidence: 0.9,
  validate: bounded(),
};

export const s3Bucket: Rule = {
  id: "s3-bucket",
  type: "RESOURCE_ID",
  severity: "low",
  subtype: "s3-bucket",
  description: "S3 bucket name in an s3:// URI (flagged, not redacted).",
  pattern: "s3://(?<bucket>[a-z0-9][a-z0-9.-]{1,61}[a-z0-9])",
  group: "bucket",
  confidence: 0.95,
  validate: bounded(/[a-z0-9.-]/),
};

export const stripeCustomerId: Rule = {
  id: "stripe-customer-id",
  type: "CUSTOMER_ID",
  severity: "medium",
  subtype: "stripe",
  description: "Stripe customer ID: cus_ + 8–24 alphanumerics.",
  pattern: "cus_[A-Za-z0-9]{8,24}",
  confidence: 0.9,
  validate: bounded(),
};

export const NETWORK_RULES: readonly Rule[] = [
  privateIpv4,
  publicIpv4,
  privateIpv6,
  internalHostname,
  awsArn,
  awsResourceId,
  s3Bucket,
  stripeCustomerId,
];
