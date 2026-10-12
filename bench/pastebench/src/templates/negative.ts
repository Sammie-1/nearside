// Hard negatives (PRD PasteBench "Hard-negative" split): clean code, hashes, UUIDs, base64
// blobs, commit SHAs, test fixtures and example.com. Any finding here is a false positive.

import { B64, HEX } from "../rng.js";
import type { Template } from "./types.js";

export const NEGATIVE_TEMPLATES: readonly Template[] = [
  {
    name: "package-json",
    kind: "json",
    build(b, g) {
      b.t`{\n  "name": "@${g.company()}/web",\n  "version": "${g.int(0, 9)}.${g.int(0, 20)}.${g.int(0, 30)}",\n`;
      b.t`  "dependencies": { "react": "^18.3.1", "zod": "3.23.8", "@${g.company()}/ui": "workspace:*" },\n`;
      b.t`  "integrity": "sha512-${g.rng.chars(86, B64)}=="\n}\n`;
    },
  },
  {
    name: "git-log",
    kind: "log",
    build(b, g) {
      for (let i = 0; i < g.int(2, 4); i++) {
        b.t`commit ${g.hex(40)}\nAuthor: ${g.person().full} <dev${g.int(1, 99)}@example.com>\n`;
        b.t`Date:   Mon Oct ${g.int(1, 28)} 10:${g.int(10, 59)}:00 2026 +0200\n\n    fix(${g.service()}): handle empty payloads (#${g.int(100, 999)})\n\n`;
      }
    },
  },
  {
    name: "python-env-refs",
    kind: "code",
    build(b) {
      b.t`import os\nimport getpass\nfrom transformers import AutoTokenizer\n\n`;
      b.t`tokenizer = AutoTokenizer.from_pretrained("bert-base-uncased")\n`;
      b.t`password = os.environ["DB_PASSWORD"]\napi_key = os.getenv("API_KEY")\nsecret = getpass.getpass("Secret: ")\n\n`;
      b.t`def check(password: str) -> bool:\n    return bcrypt.checkpw(password.encode(), stored_hash)\n`;
    },
  },
  {
    name: "app-log",
    kind: "log",
    build(b, g) {
      for (let i = 0; i < g.int(4, 8); i++) {
        b.t`2026-10-12T09:${g.int(10, 59)}:${g.int(10, 59)}.${g.int(100, 999)}+00:00 INFO request_id=${g.uuid()} status=${g.pick([200, 201, 204, 304])} duration_ms=${g.int(1, 900)}\n`;
      }
      b.t`listening on http://localhost:${g.int(3000, 9000)} and 127.0.0.1:${g.int(3000, 9000)}\n`;
    },
  },
  {
    name: "html-data-uri",
    kind: "code",
    build(b, g) {
      b.t`<img alt="logo" width="32" src="data:image/png;base64,${g.rng.chars(g.int(800, 3000), B64)}=">\n`;
      b.t`.btn { color: #${g.hex(6)}; background: url("icon@2x.png"); }\n`;
    },
  },
  {
    name: "helm-templates",
    kind: "config",
    build(b, g) {
      b.t`apiVersion: v1\nkind: Secret\nmetadata:\n  name: ${g.service()}-credentials\nstringData:\n`;
      b.t`  password: \${DB_PASSWORD}\n  token: "{{ .Values.token }}"\n  api_key: {{ required "apiKey" .Values.apiKey }}\n`;
      b.t`  secret: \${{ secrets.DEPLOY_SECRET }}\n`;
    },
  },
  {
    name: "test-fixtures",
    kind: "code",
    build(b, g) {
      b.t`const fixtures = {\n  email: "qa+${g.int(1, 99)}@example.com",\n  altEmail: "user@acme.test",\n`;
      b.t`  awsKeyPlaceholder: "AKIAXXXXXXXXXXXXXXXX",\n  password: "********",\n  token: "<your-token>",\n};\n`;
    },
  },
  {
    name: "versions",
    kind: "log",
    build(b, g) {
      b.t`OS build 10.0.19045.${g.int(1000, 5000)}, node v22.${g.int(0, 14)}.${g.int(0, 9)}, python 3.12.${g.int(0, 9)}\n`;
      b.t`chart ${g.service()}-${g.int(1, 9)}.${g.int(0, 9)}.${g.int(0, 9)}+build.${g.hex(7)}\n`;
      b.t`Order ${g.int(1000000, 9999999)} shipped at ${1700000000000 + g.int(0, 99999999)}\n`;
      b.t`md5: ${g.rng.chars(32, HEX)} sha1=${g.rng.chars(40, HEX)}\n`;
    },
  },
  {
    name: "sql-ddl",
    kind: "code",
    build(b, g) {
      b.t`CREATE TABLE ${g.service()}_users (\n  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n  email text NOT NULL UNIQUE,\n`;
      b.t`  password_hash text NOT NULL,\n  phone text,\n  created_at timestamptz DEFAULT now()\n);\n`;
      b.t`CREATE INDEX ON ${g.service()}_users (email);\n`;
    },
  },
  {
    name: "readme-placeholders",
    kind: "prose",
    build(b) {
      b.t`## Setup\n\nCopy \`.env.example\` and set:\n\n\`\`\`\nexport OPENAI_API_KEY=<your-api-key>\n`;
      b.t`DATABASE_URL=postgres://user:password@localhost:5432/db\nSTRIPE_SECRET_KEY=sk_live_...\npassword: ********\n\`\`\`\n`;
      b.t`Never commit real keys; see https://docs.example.com/keys for rotation.\n`;
    },
  },
];
