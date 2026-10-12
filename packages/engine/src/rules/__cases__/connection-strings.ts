import { ALNUM, fake } from "./fake.js";
import type { RuleCases } from "./types.js";

const pw = (seed: number): string => `Fk${fake(14, ALNUM, seed)}`;

export const CONNECTION_STRING_CASES: Readonly<Record<string, RuleCases>> = {
  "db-connection-uri": {
    positives: [
      {
        text: "postgres://svc_billing:Hx9fakePw@db-prod-2.acme.internal:5432/billing",
        match: ["svc_billing", "Hx9fakePw", "db-prod-2.acme.internal"],
      },
      {
        text: `DATABASE_URL=mysql://app:${pw(2)}@10.2.14.7:3306/shop`,
        match: ["app", pw(2), "10.2.14.7"],
      },
      {
        text: `mongodb+srv://reader:${pw(3)}@cluster0.acme-data.io/db?retryWrites=true`,
        match: ["reader", pw(3), "cluster0.acme-data.io"],
      },
      {
        text: `REDIS_URL=redis://:${pw(4)}@cache.acme.internal:6379/0`,
        match: [pw(4), "cache.acme.internal"],
      },
      {
        text: `jdbc:postgresql://admin:${pw(5)}@[fd12:3456::1]:5432/app`,
        match: ["admin", pw(5), "[fd12:3456::1]"],
      },
      {
        text: `amqp://guest:pa@ss${pw(6)}@mq.acme.internal/vhost`,
        match: ["guest", `pa@ss${pw(6)}`, "mq.acme.internal"],
      },
      {
        // Unencoded '#' in the password (PasteBench v0.1 leak).
        text: "DATABASE_URL=postgres://app:yaC#CAvKD679@db.acme.internal:5432/app",
        match: ["app", "yaC#CAvKD679", "db.acme.internal"],
      },
    ],
    negatives: [
      "postgres://localhost:5432/app",
      "postgres://app@db.acme.internal/app",
      `https://deploy:${pw(7)}@git.acme.internal/repo.git`, // not a database scheme
      "postgres://${DB_USER}:${DB_PASSWORD}@${DB_HOST}/app",
      "postgres://app:${DB_PASSWORD}@db.acme.internal/app",
      "postgres://user:password@localhost:5432/db",
    ],
  },

  "url-basic-auth": {
    positives: [
      {
        text: `https://deploy:${pw(1)}@git.acme.internal/org/repo.git`,
        match: [pw(1), "git.acme.internal"],
      },
      {
        text: `git clone https://x-access-token:${pw(2)}@github.com/acme/app.git`,
        match: [pw(2), "github.com"],
      },
      { text: `ftp://backup:${pw(3)}@files.acme.io/dumps/`, match: [pw(3), "files.acme.io"] },
      { text: `SMTP_URL=smtp://mailer:${pw(4)}@smtp.acme.io:587`, match: [pw(4), "smtp.acme.io"] },
      { text: `wss://bot:${pw(5)}@ws.acme.io/socket`, match: [pw(5), "ws.acme.io"] },
    ],
    negatives: [
      "https://github.com/acme/app",
      "https://user@host.acme.io/path",
      `postgres://app:${pw(6)}@db.acme.internal/app`, // database scheme, other rule
      "https://:@host.acme.io",
      "https://ci:${TOKEN}@git.acme.io/repo.git",
      "https://user:password@example.com/",
    ],
  },
};
