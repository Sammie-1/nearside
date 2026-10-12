// Format-valid fake values. Nothing here is real: keys are random, people and companies are
// invented, phone numbers use fiction-reserved ranges, and SSNs / cards / IBANs come from
// public test or specimen sets (random "valid" ones could belong to someone).

import { asciiToBytes, base64UrlEncode } from "@nearside/engine";
import type { Rng } from "./rng.js";
import { ALNUM, B64, B64URL, BASE32, DIGITS, HEX, LOWER_ALNUM, UPPER_ALNUM } from "./rng.js";

const FIRST = [
  "Ada", "Bayo", "Chen", "Dana", "Elif", "Farid", "Grace", "Hiro", "Ines", "Jonas", "Kemi",
  "Lena", "Mateo", "Nia", "Omar", "Priya", "Quinn", "Rosa", "Sami", "Tomas", "Uma", "Viktor",
  "Wen", "Ximena", "Yusuf", "Zara", "Mei", "Leo", "Sam", "Jane",
];
const LAST = [
  "Okafor", "Lindqvist", "Moreau", "Tanaka", "Haddad", "Novak", "Adeyemi", "Kowalski",
  "Ferreira", "Iyer", "Brennan", "Castillo", "Duarte", "Eriksen", "Fontaine", "Gallo",
  "Halvorsen", "Ibarra", "Jovanovic", "Keller", "Mbeki", "Nakamura", "Oyelaran", "Petrov",
];
const COMPANY = [
  "brightlake", "northwind", "copperfield", "bluepeak", "lumen", "harborview", "quillstone",
  "redfern", "silvergate", "tidewater", "oakmere", "veridian",
];
const COMPANY_SUFFIX = ["labs", "mail", "systems", "cloud", "works", "retail", "health"];
const TLD = ["io", "co", "dev", "app", "net"];
const STREET = ["Maple", "Harbor", "Juniper", "Cedar", "Willow", "Station", "Orchard", "Ridge"];
const STREET_TYPE = ["Street", "Avenue", "Road", "Lane", "Drive", "Court"];
const CITY = ["Springfield", "Riverton", "Lakeside", "Fairview", "Greenville", "Bristol"];
const STATE = ["TX", "CA", "NY", "WA", "IL", "OR"];
const SERVICES = ["billing", "auth", "orders", "search", "payments", "reports", "ledger", "inventory"];
const ENVS = ["prod", "staging", "dev", "qa"];
const INTERNAL_SUFFIX = ["internal", "corp", "lan", "local", "intranet"];
const DB_USERS = ["svc_billing", "app", "reporting", "etl_user", "admin", "readonly", "api_rw"];

// Public test / specimen values only.
const SSNS = ["078-05-1120", "219-09-9999", "123-45-6789"];
const CARDS = [
  "4111111111111111", "4242424242424242", "5555555555554444", "2223003122003222",
  "378282246310005", "6011111111111117", "3566002020360505",
];
const IBANS = [
  "GB82WEST12345698765432", "DE89370400440532013000", "FR1420041010050500013M02606",
  "NL91ABNA0417164300",
];

export interface Person {
  readonly first: string;
  readonly last: string;
  readonly full: string;
}

/** Bound generators for one document. */
export class Gen {
  constructor(readonly rng: Rng) {}

  // ── people and contact data ─────────────────────────────────────────────────────────
  person(): Person {
    const first = this.rng.pick(FIRST);
    const last = this.rng.pick(LAST);
    return { first, last, full: `${first} ${last}` };
  }

  domain(): string {
    const r = this.rng;
    return `${r.pick(COMPANY)}-${r.pick(COMPANY_SUFFIX)}.${r.pick(TLD)}`;
  }

  email(p: Person = this.person(), domain = this.domain()): string {
    const f = p.first.toLowerCase();
    const l = p.last.toLowerCase();
    const local = this.rng.pick([`${f}.${l}`, `${f[0] ?? "x"}${l}`, f, `${f}.${l}+${this.rng.pick(["billing", "test", "ops"])}`]);
    return `${local}@${domain}`;
  }

  phone(): string {
    const r = this.rng;
    const n2 = (): string => r.chars(2, DIGITS);
    return r.pick([
      `(${r.pick(["202", "415", "646", "617"])}) 555-01${n2()}`,
      `${r.pick(["212", "303", "512"])}-555-01${n2()}`,
      `+1 ${r.pick(["202", "312"])}-555-01${n2()}`,
      `+44 20 7946 0${r.chars(3, DIGITS)}`,
      `+61 491 570 15${r.int(6, 9)}`,
    ]);
  }

  address(): string {
    const r = this.rng;
    return `${r.int(10, 9999)} ${r.pick(STREET)} ${r.pick(STREET_TYPE)}, ${r.pick(CITY)}, ${r.pick(STATE)} ${r.chars(5, DIGITS)}`;
  }

  ssn(): string {
    return this.rng.pick(SSNS);
  }

  card(): string {
    const c = this.rng.pick(CARDS);
    if (c.length !== 16 || this.rng.chance(0.5)) return c;
    return c.replace(/(\d{4})(?=\d)/g, "$1 ");
  }

  iban(): string {
    const v = this.rng.pick(IBANS);
    return this.rng.chance(0.5) ? v : v.replace(/(.{4})(?=.)/g, "$1 ");
  }

  customerId(): string {
    return `cus_${this.rng.chars(14, ALNUM)}`;
  }

  // ── infrastructure ──────────────────────────────────────────────────────────────────
  service(): string {
    return this.rng.pick(SERVICES);
  }

  internalHost(): string {
    const r = this.rng;
    return `${r.pick(["db", "api", "cache", "mq", "jira", "build", "vault"])}-${r.pick(ENVS)}-${r.int(1, 9)}.${r.pick(COMPANY)}.${r.pick(INTERNAL_SUFFIX)}`;
  }

  privateIp(): string {
    const r = this.rng;
    return r.pick([
      `10.${r.int(0, 255)}.${r.int(0, 255)}.${r.int(1, 254)}`,
      `172.${r.int(16, 31)}.${r.int(0, 255)}.${r.int(1, 254)}`,
      `192.168.${r.int(0, 255)}.${r.int(1, 254)}`,
    ]);
  }

  /** Documentation ranges only (RFC 5737). */
  publicIp(): string {
    const r = this.rng;
    return `${r.pick(["192.0.2", "198.51.100", "203.0.113"])}.${r.int(1, 254)}`;
  }

  dbUser(): string {
    return this.rng.pick(DB_USERS);
  }

  vpcId(): string {
    return `${this.rng.pick(["vpc", "subnet", "sg", "i"])}-${this.rng.chars(17, HEX)}`;
  }

  arn(): string {
    const r = this.rng;
    return `arn:aws:${r.pick(["iam", "lambda", "sqs"])}:${r.pick(["", "us-east-1", "eu-west-1"])}:${r.chars(12, DIGITS)}:${r.pick(["role/deploy", "function:billing", "jobs"])}`;
  }

  bucket(): string {
    return `${this.rng.pick(COMPANY)}-${this.rng.pick(ENVS)}-${this.rng.pick(["backups", "logs", "assets"])}`;
  }

  // ── credentials ─────────────────────────────────────────────────────────────────────
  password(): string {
    const r = this.rng;
    return r.pick([
      `${r.chars(3, ALNUM)}${r.pick(["!", "#", "%", "*"])}${r.chars(6, ALNUM)}${r.int(10, 99)}`,
      `${r.pick(["Winter", "Harbor", "Falcon", "Copper"])}${r.int(2019, 2026)}${r.pick(["!", "$", "#"])}`,
      r.chars(16, ALNUM),
    ]);
  }

  awsAccessKeyId(): string {
    return `${this.rng.pick(["AKIA", "ASIA"])}${this.rng.chars(16, BASE32)}`;
  }

  awsSecretKey(): string {
    return this.rng.chars(40, B64);
  }

  gcpApiKey(): string {
    return `AIza${this.rng.chars(35, B64URL)}`;
  }

  githubToken(): string {
    return `ghp_${this.rng.chars(36, ALNUM)}`;
  }

  gitlabToken(): string {
    return `glpat-${this.rng.chars(20, ALNUM)}`;
  }

  slackBotToken(): string {
    const r = this.rng;
    return `xoxb-${r.chars(12, DIGITS)}-${r.chars(13, DIGITS)}-${r.chars(24, ALNUM)}`;
  }

  slackWebhookPath(): string {
    const r = this.rng;
    return `T${r.chars(10, UPPER_ALNUM)}/B${r.chars(10, UPPER_ALNUM)}/${r.chars(24, ALNUM)}`;
  }

  stripeKey(): string {
    return `sk_live_${this.rng.chars(this.rng.int(24, 34), ALNUM)}`;
  }

  openaiKey(): string {
    return `sk-proj-${this.rng.chars(74, B64URL)}T3BlbkFJ${this.rng.chars(74, B64URL)}`;
  }

  anthropicKey(): string {
    return `sk-ant-api03-${this.rng.chars(93, B64URL)}AA`;
  }

  npmToken(): string {
    return `npm_${this.rng.chars(36, ALNUM)}`;
  }

  sendgridKey(): string {
    return `SG.${this.rng.chars(22, B64URL)}.${this.rng.chars(43, B64URL)}`;
  }

  /** Random opaque token for Bearer headers (mixed case + digits). */
  opaqueToken(length = 40): string {
    return `${this.rng.chars(length - 2, ALNUM)}${this.rng.int(10, 99)}`;
  }

  sessionId(): string {
    return this.rng.chars(32, LOWER_ALNUM);
  }

  jwt(): string {
    const r = this.rng;
    const b64url = (json: string): string => base64UrlEncode(asciiToBytes(json) ?? new Uint8Array());
    const header = b64url(`{"alg":"${r.pick(["HS256", "RS256", "ES256"])}","typ":"JWT"}`);
    const payload = b64url(
      `{"sub":"${r.chars(8, LOWER_ALNUM)}","role":"${r.pick(["admin", "user"])}","iat":${String(r.int(1700000000, 1790000000))}}`,
    );
    return `${header}.${payload}.${r.chars(43, B64URL)}`;
  }

  /** Standard padded base64 of `user:password` (Basic auth). */
  basicCredentials(user: string, password: string): string {
    const url = base64UrlEncode(asciiToBytes(`${user}:${password}`) ?? new Uint8Array());
    const std = url.replace(/-/g, "+").replace(/_/g, "/");
    return std + "=".repeat((4 - (std.length % 4)) % 4);
  }

  /** PEM private key with random body; `nl` may be "\\n" for JSON-embedded keys. */
  privateKey(nl = "\n"): string {
    const r = this.rng;
    const label = r.pick(["RSA PRIVATE KEY", "PRIVATE KEY", "OPENSSH PRIVATE KEY", "EC PRIVATE KEY"]);
    const lines = Array.from({ length: r.int(3, 8) }, () => r.chars(64, B64));
    return `-----BEGIN ${label}-----${nl}${lines.join(nl)}${nl}${r.chars(r.int(8, 60), B64)}${nl}-----END ${label}-----`;
  }

  azureStorageKey(): string {
    return `${this.rng.chars(86, B64)}==`;
  }

  azureClientSecret(): string {
    return `${this.rng.chars(3, ALNUM)}${this.rng.int(0, 9)}Q~${this.rng.chars(34, `${ALNUM}_~.-`)}`;
  }

  hex(n: number): string {
    return this.rng.chars(n, HEX);
  }

  uuid(): string {
    const h = (n: number): string => this.rng.chars(n, HEX);
    return `${h(8)}-${h(4)}-4${h(3)}-a${h(3)}-${h(12)}`;
  }

  pick<T>(items: readonly T[]): T {
    return this.rng.pick(items);
  }

  int(min: number, max: number): number {
    return this.rng.int(min, max);
  }

  chance(p: number): boolean {
    return this.rng.chance(p);
  }

  company(): string {
    return this.rng.pick(COMPANY);
  }

  env(): string {
    return this.rng.pick(ENVS);
  }
}

/** Clean filler lines for log-like templates. */
export const NOISE_LINES = [
  "INFO  server listening on :8080",
  "DEBUG cache hit ratio=0.93 keys=18233",
  "WARN  slow query took 812ms (threshold 500ms)",
  "GET /healthz 200 1ms",
  "INFO  retrying in 2s (attempt 2/5)",
  "DEBUG worker pool size=8 queue=0",
  "INFO  migrations up to date (version 2024_05_01_1200)",
  "WARN  deprecated config key 'timeoutMs', use 'timeout'",
] as const;
