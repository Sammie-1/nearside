import { describe, expect, it } from "vitest";
import { redact } from "../redact.js";
import { compileRules } from "../rule-engine.js";
import { B64, fake } from "./__cases__/fake.js";
import { BUILTIN_RULES } from "./index.js";

const rules = compileRules(BUILTIN_RULES);

describe("built-in rule set, end to end", () => {
  it("sanitizes the PRD Appendix A paste as specified", () => {
    // Appendix A, with a non-reserved email domain and a full-length Stripe customer ID.
    const paste = [
      "ERROR 2026-10-11 14:02:11 worker-3 Failed to connect",
      "  DATABASE_URL=postgres://svc_billing:Hx9!pQ2vLm@db-prod-2.acme.internal:5432/billing",
      "  AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE",
      "  Retrying charge for jane.okafor@acme-mail.io (cus_Q8xL2mZ9aB3cD4)",
    ].join("\n");
    expect(redact(paste, { rules }).sanitized).toBe(
      [
        "ERROR 2026-10-11 14:02:11 worker-3 Failed to connect",
        "  DATABASE_URL=postgres://<DB_USER_1>:<DB_PASSWORD_1>@<HOSTNAME_1>:5432/billing",
        "  AWS_ACCESS_KEY_ID=<AWS_ACCESS_KEY_1>",
        "  Retrying charge for <EMAIL_1> (<CUSTOMER_ID_1>)",
      ].join("\n"),
    );
  });

  it("gives the same internal host one placeholder whether it is bare or inside a URI", () => {
    const r = redact("ping db.acme.internal\npostgres://app:Fk9pw-x2@db.acme.internal/app", { rules });
    expect(r.sanitized).toBe("ping <HOSTNAME_1>\npostgres://<DB_USER_1>:<DB_PASSWORD_1>@<HOSTNAME_1>/app");
  });

  it("keeps the more specific type when JWT and Bearer cover the same span", () => {
    const jwt =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTEiLCJpYXQiOjE3MDAwMDAwMDB9." +
      fake(43, B64, 1).replace(/[+/]/g, "x");
    const r = redact(`Authorization: Bearer ${jwt}`, { rules });
    expect(r.sanitized).toBe("Authorization: Bearer <JWT_1>");
  });

  it("flags public IPs and cloud resource IDs without redacting them", () => {
    const text = "egress 203.0.113.9 via vpc-0a1b2c3d4e5f67890";
    const r = redact(text, { rules });
    expect(r.sanitized).toBe(text);
    expect(r.findings.map((f) => [f.type, f.action])).toEqual([
      ["IP_ADDRESS", "flag"],
      ["RESOURCE_ID", "flag"],
    ]);
  });
});

// PasteBench's hard-negative split in miniature: clean engineering text that must produce
// no findings at all. Add a line here for every false positive fixed.
const HARD_NEGATIVES = `
{"name":"acme-ui","version":"2.4.1","dependencies":{"react":"^18.3.1","@acme/tokens":"1.0.0"},
 "integrity":"sha512-Vq4bG0yKk3xg8Uu6nQ2p6V1yR4wTt8m3W1aZb6gQ5kz1pX9yQ2+3VtJ8sLq7RmN4eY0cP5uH6oD1iF2gK3jA9w=="}

import os
from transformers import AutoTokenizer
tokenizer = AutoTokenizer.from_pretrained("bert-base-uncased")
password = os.environ["DB_PASSWORD"]
api_key = os.getenv("API_KEY")
def check(password: str) -> bool:
    return bcrypt.checkpw(password.encode(), stored_hash)

2024-05-01T12:00:00.123+00:00 INFO request_id=550e8400-e29b-41d4-a716-446655440000 status=200 duration_ms=12
commit 9fceb02d0ae598e95dc970b74767f19372d61af8
Author: CI Bot <ci@example.com>
image: nginx@sha256:2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae
listening on http://localhost:3000 and 127.0.0.1:8080
md5: d41d8cd98f00b204e9800998ecf8427e sha1=da39a3ee5e6b4b0d3255bfef95601890afd80709
OS build 10.0.19045.3803, node v20.11.1, python 3.12.2
Order 1234567812345678 shipped at 1700000000000

apiVersion: v1
kind: Secret
metadata:
  name: db-credentials
stringData:
  password: \${DB_PASSWORD}
  token: "{{ .Values.token }}"

const session = req.session;
this.local = true;
fetch(\`https://api.example.com/v1/users/\${id}\`, { headers: { Authorization: \`Bearer \${token}\` } });
const sum = items.reduce((a, b) => a + b, 0);
.btn { color: #ff0000; margin: 0 auto; background: url("icon@2x.png"); }
git clone git@github.com:acme/app.git && cp settings.local.json ~/
docker login --username ci --password-stdin < token.txt
<img src="data:image/png;base64,${fake(4096, B64, 99)}">
`;

describe("hard negatives", () => {
  it("produce no findings", () => {
    const findings = redact(HARD_NEGATIVES, { rules }).findings.map((f) => ({
      detector: f.detector,
      text: HARD_NEGATIVES.slice(f.start, f.end),
    }));
    expect(findings).toEqual([]);
  });
});
