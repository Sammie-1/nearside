// Credentialed URIs (PRD § Detection taxonomy: Connection string credentials, Critical,
// "redact credentials only, keep scheme/host role"; open question 5: the host of a
// credentialed URL is redacted as HOSTNAME). Structure is preserved:
// postgres://<DB_USER_1>:<DB_PASSWORD_1>@<HOSTNAME_1>:5432/app

import type { Rule, Validator } from "../types.js";
import { isReferenceValue, isReservedDomain, literalValue } from "./helpers.js";

const DB_SCHEMES =
  "postgres(?:ql)?|mysql|mariadb|mongodb(?:\\+srv)?|rediss?|amqps?|mssql|sqlserver|oracle|" +
  "clickhouse|cockroachdb|couchdb|neo4j(?:\\+s)?|cassandra|memcached";
const OTHER_SCHEMES = "https?|ftps?|sftp|ssh|git|smtps?|imaps?|ldaps?|wss?";

const USER = "(?<user>[^:/?#@\\s]*)";
// Greedy, so a password containing '@' backtracks to the last '@' before the host. Raw '#'
// and '?' are allowed: unencoded special characters in pasted URIs are common, and
// stopping at them would leak the whole credential (PasteBench v0.1 finding).
const PASSWORD = "(?<password>[^\\s/]+)";
const HOST = "(?<host>[A-Za-z0-9.-]+|\\[[0-9A-Fa-f:]+\\])";

/** Loopback and reserved (example/test) hosts reveal nothing and are kept for the AI. */
export const meaningfulHost: Validator = (host) =>
  !/^(?:localhost|127(?:\.[0-9]{1,3}){3}|\[::1\]|0\.0\.0\.0)$/i.test(host) &&
  !isReservedDomain(host) &&
  !isReferenceValue(host);

/** `scheme://user:PASSWORD@host`: skip the whole URI when the password is a reference. */
const literalCredentials: Validator = (whole) => {
  const rest = whole.slice(whole.indexOf("://") + 3);
  const creds = rest.slice(0, rest.lastIndexOf("@"));
  return !isReferenceValue(creds.slice(creds.indexOf(":") + 1));
};

export const dbConnectionUri: Rule = {
  id: "db-connection-uri",
  type: "DB_PASSWORD",
  severity: "critical",
  description: "Database URI with credentials: user, password and host become placeholders.",
  pattern: `\\b(?:${DB_SCHEMES})://${USER}:${PASSWORD}@${HOST}`,
  flags: "i",
  captures: {
    user: { type: "DB_USER", validate: literalValue },
    password: { type: "DB_PASSWORD", validate: literalValue },
    host: { type: "HOSTNAME", severity: "medium", validate: meaningfulHost },
  },
  confidence: 0.98,
  validate: literalCredentials,
};

export const urlBasicAuth: Rule = {
  id: "url-basic-auth",
  type: "PASSWORD",
  severity: "critical",
  description: "user:password@ in an http/ftp/ssh/git/smtp URL: password and host redacted.",
  pattern: `\\b(?:${OTHER_SCHEMES})://(?<user>[^:/?#@\\s]+):${PASSWORD}@${HOST}`,
  flags: "i",
  captures: {
    password: { type: "PASSWORD", validate: literalValue },
    host: { type: "HOSTNAME", severity: "medium", validate: meaningfulHost },
  },
  confidence: 0.95,
  validate: literalCredentials,
};

export const CONNECTION_STRING_RULES: readonly Rule[] = [dbConnectionUri, urlBasicAuth];
