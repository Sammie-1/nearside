// Passwords and tokens found by assignment or protocol context (PRD § Detection taxonomy:
// Password — rule on assignment context; JWT / bearer / session token; Generic high-entropy
// secret — entropy + context). Values go through reference/code filters so `password: str`,
// `token = os.environ[...]` and `${{ secrets.X }}` are not findings.

import { base64UrlDecode, bytesToAscii } from "../base64url.js";
import { charClassCount, looksRandom } from "../entropy.js";
import type { Capture, EntityType, Rule, Validator } from "../types.js";
import { isJwtHeaderValid } from "../validators.js";
import { all, bareLiteralValue, bounded, literalValue, minLength } from "./helpers.js";

/** `"…"`, `'…'` or an unquoted run; the quotes stay outside the span. */
const VALUE =
  "(?:\"(?<dq>[^\"\\n]{1,200})\"|'(?<sq>[^'\\n]{1,200})'|(?<bare>[^\\s\"',;&=][^\\s\"',;&]{0,199}))";
const ASSIGN = "[\"']?\\s*(?:===?|=>|:=|[:=])\\s*";

function valueCaptures(type: EntityType, quoted: Validator, bare: Validator): Record<string, Capture> {
  return { dq: { type, validate: quoted }, sq: { type, validate: quoted }, bare: { type, validate: bare } };
}

/** Absolute or home paths (`PWD=/home/dev`) are not passwords. */
const notPath: Validator = (v) => !/^(?:\/|~\/|[A-Za-z]:\\)/.test(v);
const notAnsibleTag: Validator = (v) => !v.startsWith("!");

export const passwordAssignment: Rule = {
  id: "password-assignment",
  type: "PASSWORD",
  severity: "critical",
  description: "Literal value assigned to a password-like name (password, passwd, pwd, pass…).",
  // Key-name prefixes are bounded (≤ 40 chars / ≤ 6 segments); unbounded they were
  // quadratic on long dotted or dashed runs (see redos.test.ts).
  pattern:
    "\\b(?:[A-Za-z0-9_.-]{0,40}?(?:password|passwd|passphrase)|(?:[A-Za-z0-9]{1,32}[_.-]){0,6}(?:pass|pwd))\\b" +
    ASSIGN +
    VALUE,
  flags: "i",
  captures: valueCaptures(
    "PASSWORD",
    all(literalValue, notAnsibleTag),
    all(bareLiteralValue, notPath, notAnsibleTag),
  ),
  confidence: 0.85,
  requires: ["pass", "pwd"],
};

export const sqlPassword: Rule = {
  id: "sql-password",
  type: "PASSWORD",
  severity: "critical",
  subtype: "sql",
  description: "SQL user DDL: IDENTIFIED BY '…' / PASSWORD '…'.",
  pattern: "\\b(?:IDENTIFIED\\s+BY(?:\\s+PASSWORD)?|PASSWORD)\\s*(?:=\\s*)?'(?<value>[^'\\n]{1,200})'",
  flags: "i",
  group: "value",
  confidence: 0.9,
  validate: literalValue,
};

export const mysqlCliPassword: Rule = {
  id: "mysql-cli-password",
  type: "PASSWORD",
  severity: "critical",
  subtype: "cli",
  description: "mysql/mysqldump -p<password> (no space after -p).",
  pattern:
    "\\bmysql(?:dump|admin|import|sh|slap|check)?\\b[^\\n]*?\\s-p(?:'(?<sq>[^'\\n]+)'|\"(?<dq>[^\"\\n]+)\"|(?<bare>[^\\s'\"]+))",
  captures: valueCaptures("PASSWORD", literalValue, bareLiteralValue),
  confidence: 0.9,
};

export const redisCliPassword: Rule = {
  id: "redis-cli-password",
  type: "PASSWORD",
  severity: "critical",
  subtype: "cli",
  description: "redis-cli -a <password> / --pass <password>.",
  pattern:
    "\\bredis-cli\\b[^\\n]*?\\s(?:-a|--pass)\\s+(?:'(?<sq>[^'\\n]+)'|\"(?<dq>[^\"\\n]+)\"|(?<bare>[^\\s'\"]+))",
  captures: valueCaptures("PASSWORD", literalValue, bareLiteralValue),
  confidence: 0.9,
  requires: ["redis-cli"],
};

export const cliPasswordFlag: Rule = {
  id: "cli-password-flag",
  type: "PASSWORD",
  severity: "critical",
  subtype: "cli",
  description: "--password=…, --db-password …, -storepass … on a command line.",
  pattern:
    "(?:^|\\s)--?(?:[A-Za-z]{1,32}-){0,6}(?:password|passwd|pass|storepass|keypass|srcstorepass|deststorepass)(?:=|\\s+)" +
    "(?:'(?<sq>[^'\\n]+)'|\"(?<dq>[^\"\\n]+)\"|(?<bare>[^\\s'\"-][^\\s'\"]*))",
  flags: "im",
  captures: valueCaptures("PASSWORD", literalValue, bareLiteralValue),
  confidence: 0.9,
};

export const curlUserPassword: Rule = {
  id: "curl-user-password",
  type: "PASSWORD",
  severity: "critical",
  subtype: "cli",
  description: "curl -u user:password / --user user:password (password part).",
  pattern: "\\bcurl\\b[^\\n]*?\\s(?:-u|--user)[\\s=]+[\"']?[^:\\s\"']*:(?<value>[^\\s\"']+)",
  group: "value",
  confidence: 0.9,
  validate: literalValue,
};

// Any `*_key` / `*Key` name counts (routing_key, license_key, DD_APP_KEY): the entropy,
// digit and non-UUID checks below keep primary_key / cache_key / idempotency_key out.
const SECRET_KEYWORDS =
  "secrets?|apikey|key|auth[_-]?token|access[_-]?token|refresh[_-]?token|" +
  "client[_-]?secret|token|credentials?";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * PRD fusion policy for entropy candidates: ≥ 3.5 bits/char (3.0 for hex), ≥ 20 chars, plus
 * a digit and a letter. UUIDs are identifiers (request / idempotency IDs), not secrets.
 */
const highEntropy: Validator = (v) =>
  looksRandom(v) && /[0-9]/.test(v) && /[A-Za-z]/.test(v) && !UUID.test(v);

export const genericSecretAssignment: Rule = {
  id: "generic-secret-assignment",
  type: "SECRET",
  severity: "high",
  description: "High-entropy literal assigned to a secret/token/key-like name.",
  pattern: `\\b[A-Za-z0-9_.-]{0,40}?(?:${SECRET_KEYWORDS})\\b${ASSIGN}${VALUE}`,
  flags: "i",
  captures: valueCaptures("SECRET", all(literalValue, highEntropy), all(bareLiteralValue, highEntropy)),
  confidence: 0.8,
  requires: ["secret", "key", "token", "credential"],
};

export const jwt: Rule = {
  id: "jwt",
  type: "JWT",
  severity: "high",
  description: "JSON Web Token: base64url header.payload.signature with a decodable header.",
  pattern: "eyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]*",
  confidence: 0.97,
  validate: all(bounded(), (v) => isJwtHeaderValid(v)),
};

export const bearerToken: Rule = {
  id: "bearer-token",
  type: "BEARER_TOKEN",
  severity: "high",
  description: "Token after the Bearer auth scheme.",
  pattern: "\\bbearer\\s+(?<value>[A-Za-z0-9._~+/-]{16,}=*)",
  flags: "i",
  group: "value",
  confidence: 0.9,
  validate: (v) => looksRandom(v, 3, 16) && charClassCount(v) >= 2 && /[0-9]/.test(v),
};

/** Basic credentials decode to `user:password`. */
const decodesToUserPass: Validator = (v) => {
  const bytes = base64UrlDecode(v);
  const text = bytes && bytesToAscii(bytes);
  return text !== undefined && /^[^:]*:.+$/.test(text);
};

export const basicAuthHeader: Rule = {
  id: "basic-auth-header",
  type: "PASSWORD",
  severity: "critical",
  subtype: "basic-auth",
  description: "Authorization: Basic <base64 user:password>.",
  pattern: "\\bauthorization[\"']?\\s*[:=]\\s*[\"']?basic\\s+(?<value>[A-Za-z0-9+/]{8,}={0,2})",
  flags: "i",
  group: "value",
  confidence: 0.97,
  validate: decodesToUserPass,
};

export const sessionCookie: Rule = {
  id: "session-cookie",
  type: "SESSION_ID",
  severity: "high",
  description: "Session cookie / parameter values (session, sessionid, PHPSESSID, JSESSIONID…).",
  pattern:
    "\\b(?:session(?:[_-]?id)?|sessid|phpsessid|jsessionid|connect\\.sid|sid|_[a-z0-9]{1,40}_session)=(?<value>[A-Za-z0-9%._:+/-]{16,512})",
  flags: "i",
  group: "value",
  confidence: 0.85,
  validate: (v) => looksRandom(v, 3, 16),
};

export const npmrcAuthToken: Rule = {
  id: "npmrc-auth-token",
  type: "API_KEY",
  severity: "critical",
  subtype: "npm",
  description: "_authToken= / _auth= in .npmrc.",
  pattern: ":_auth(?:Token)?=(?<value>[^\\s\"']+)",
  group: "value",
  confidence: 0.95,
  validate: all(literalValue, minLength(8)),
};

export const dockerConfigAuth: Rule = {
  id: "docker-config-auth",
  type: "PASSWORD",
  severity: "critical",
  subtype: "docker-auth",
  description: '"auth": "<base64 user:password>" in ~/.docker/config.json.',
  pattern: "\"auth\"\\s*:\\s*\"(?<value>[A-Za-z0-9+/]{8,}={0,2})\"",
  group: "value",
  confidence: 0.95,
  validate: decodesToUserPass,
};

export const CREDENTIAL_RULES: readonly Rule[] = [
  // JWT before bearer so an identical span keeps the more specific type.
  jwt,
  bearerToken,
  basicAuthHeader,
  passwordAssignment,
  sqlPassword,
  mysqlCliPassword,
  redisCliPassword,
  cliPasswordFlag,
  curlUserPassword,
  npmrcAuthToken,
  dockerConfigAuth,
  sessionCookie,
  genericSecretAssignment,
];
