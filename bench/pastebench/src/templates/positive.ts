// Synthetic templates with injected sensitive values. Labels follow LABELLING.md; they are
// written from the template's knowledge of what it injected, never from detector output.
// Some templates deliberately contain values the current rules cannot catch (model-only
// types, unusual flags) so the rules-only baseline reports real gaps.

import { L } from "../builder.js";
import { NOISE_LINES } from "../values.js";
import type { Template } from "./types.js";

export const POSITIVE_TEMPLATES: readonly Template[] = [
  {
    name: "dotenv",
    kind: "config",
    build(b, g) {
      const env = g.env();
      const lines: ((bb: typeof b) => void)[] = [
        (x) => x.t`DATABASE_URL=postgres://${L("DB_USER", g.dbUser())}:${L("DB_PASSWORD", g.password())}@${L("HOSTNAME", g.internalHost())}:5432/${g.service()}\n`,
        (x) => x.t`REDIS_URL=redis://${L("IP_ADDRESS", g.privateIp())}:6379/0\n`,
        (x) => x.t`AWS_ACCESS_KEY_ID=${L("AWS_ACCESS_KEY", g.awsAccessKeyId())}\n`,
        (x) => x.t`AWS_SECRET_ACCESS_KEY=${L("AWS_SECRET_KEY", g.awsSecretKey())}\n`,
        (x) => x.t`STRIPE_SECRET_KEY=${L("API_KEY", g.stripeKey())}\n`,
        (x) => x.t`SENDGRID_API_KEY=${L("API_KEY", g.sendgridKey())}\n`,
        (x) => x.t`JWT_SECRET=${L("SECRET", g.opaqueToken(48))}\n`,
        (x) => x.t`LOG_LEVEL=${g.pick(["info", "debug", "warn"])}\n`,
        (x) => x.t`PORT=${g.int(3000, 9000)}\n`,
      ];
      b.t`# .env.${env}\nNODE_ENV=${env}\n`;
      for (const line of g.rng.shuffle(lines)) if (g.chance(0.8)) line(b);
    },
  },
  {
    name: "docker-compose",
    kind: "config",
    build(b, g) {
      const pw = g.password();
      const user = g.dbUser();
      // Same user in both places; every occurrence is labelled (LABELLING.md rule 4).
      b.t`services:\n  db:\n    image: postgres:16\n    environment:\n      POSTGRES_USER: ${L("DB_USER", user)}\n`;
      b.t`      POSTGRES_PASSWORD: ${L("PASSWORD", pw)}\n    ports:\n      - "5432:5432"\n`;
      b.t`  api:\n    image: ${g.company()}/api:1.${g.int(0, 9)}.${g.int(0, 9)}\n    environment:\n`;
      b.t`      DATABASE_URL: postgresql://${L("DB_USER", user)}:${L("DB_PASSWORD", pw)}@${L("HOSTNAME", "db")}:5432/app\n`;
      b.t`      AWS_ACCESS_KEY_ID: ${L("AWS_ACCESS_KEY", g.awsAccessKeyId())}\n`;
      if (g.chance(0.6)) b.t`      OPENAI_API_KEY: ${L("API_KEY", g.openaiKey())}\n`;
      b.t`    depends_on: [db]\n`;
    },
  },
  {
    name: "python-traceback",
    kind: "log",
    build(b, g) {
      const svc = g.service();
      const token = g.chance(0.5) ? L("JWT", g.jwt()) : L("BEARER_TOKEN", g.opaqueToken());
      b.t`Traceback (most recent call last):\n  File "/srv/${svc}/client.py", line ${g.int(20, 400)}, in post\n`;
      b.t`    resp = session.post(url, headers={"Authorization": "Bearer ${token}"})\n`;
      b.t`  File "/usr/lib/python3.12/site-packages/requests/models.py", line 1021, in raise_for_status\n`;
      b.t`requests.exceptions.HTTPError: 401 Client Error: Unauthorized for url: https://${L("HOSTNAME", g.internalHost())}/v2/charges?customer=${L("CUSTOMER_ID", g.customerId())}\n`;
      b.t`notified user ${L("EMAIL", g.email())} about failed charge\n`;
    },
  },
  {
    name: "ci-log",
    kind: "log",
    build(b, g) {
      b.t`Run curl -sSf -H "Authorization: token ${L("API_KEY", g.githubToken())}" https://api.github.com/repos/${g.company()}/app/releases\n`;
      b.t`##[group]Deploy\n${g.pick(NOISE_LINES)}\n`;
      b.t`Deploying ${g.service()} to ${L("IP_ADDRESS", g.privateIp())}...\n`;
      b.t`ssh deploy@${L("HOSTNAME", g.internalHost())} 'systemctl restart ${g.service()}'\n`;
      b.t`npm publish --//registry.npmjs.org/:_authToken=${L("API_KEY", g.npmToken())}\n##[endgroup]\n`;
      b.t`Error: connect ECONNREFUSED ${L("IP_ADDRESS", g.privateIp())}:5432\n`;
    },
  },
  {
    name: "curl-request",
    kind: "code",
    build(b, g) {
      const user = g.pick(["api", "ops", "billing"]);
      b.t`curl -X POST https://api.${g.domain()}/v1/payments \\\n`;
      b.t`  -H "Authorization: Basic ${L("PASSWORD", g.basicCredentials(user, g.password()))}" \\\n`;
      b.t`  -H "X-Api-Key: ${g.chance(0.5) ? L("API_KEY", g.sendgridKey()) : L("GCP_KEY", g.gcpApiKey())}" \\\n`;
      b.t`  -d '{"customer":"${L("CUSTOMER_ID", g.customerId())}","email":"${L("EMAIL", g.email())}","card":"${L("CARD_NUMBER", g.card())}"}'\n`;
    },
  },
  {
    name: "terraform",
    kind: "config",
    build(b, g) {
      b.t`provider "aws" {\n  region     = "us-east-1"\n  access_key = "${L("AWS_ACCESS_KEY", g.awsAccessKeyId())}"\n`;
      b.t`  secret_key = "${L("AWS_SECRET_KEY", g.awsSecretKey())}"\n}\n\n`;
      b.t`resource "aws_security_group" "${g.service()}" {\n  vpc_id = "${L("RESOURCE_ID", g.vpcId())}"\n`;
      b.t`  ingress {\n    from_port   = 5432\n    cidr_blocks = ["${L("IP_ADDRESS", `${g.privateIp()}/16`)}"]\n  }\n}\n`;
      b.t`role_arn = "${L("RESOURCE_ID", g.arn())}"\n`;
    },
  },
  {
    name: "appsettings-json",
    kind: "json",
    build(b, g) {
      const company = g.company();
      b.t`{\n  "ConnectionStrings": {\n    "Default": "Server=${L("HOSTNAME", g.internalHost())};Database=${g.service()};User Id=${g.dbUser()};Password=${L("PASSWORD", g.password())};"\n  },\n`;
      b.t`  "Storage": "DefaultEndpointsProtocol=https;AccountName=${company}store;AccountKey=${L("AZURE_KEY", g.azureStorageKey())};EndpointSuffix=core.windows.net",\n`;
      b.t`  "Auth": { "ClientSecret": "${L("AZURE_KEY", g.azureClientSecret())}", "Authority": "https://login.microsoftonline.com/${g.uuid()}" },\n`;
      b.t`  "Smtp": { "Host": "smtp.${g.domain()}", "Password": "${L("PASSWORD", g.password())}" }\n}\n`;
    },
  },
  {
    name: "customer-csv",
    kind: "csv",
    build(b, g) {
      b.t`id,name,email,phone,address,customer_id,signup\n`;
      const people = Array.from({ length: g.int(2, 4) }, () => {
        const p = g.person();
        return { p, email: g.email(p), phone: g.phone(), addr: g.address(), cus: g.customerId() };
      });
      const rows = g.int(3, 8);
      for (let i = 1; i <= rows; i++) {
        const c = g.pick(people); // repeats: same customer keeps the same values
        b.t`${i},${L("PERSON", c.p.full)},${L("EMAIL", c.email)},${L("PHONE", c.phone)},"${L("ADDRESS", c.addr)}",${L("CUSTOMER_ID", c.cus)},2024-03-${String(g.int(10, 28))}\n`;
      }
    },
  },
  {
    name: "support-ticket",
    kind: "prose",
    build(b, g) {
      const p = g.person();
      b.t`Hi team, customer ${L("PERSON", p.full)} (${L("EMAIL", g.email(p))}, ${L("PHONE", g.phone())}) says their card ${L("CARD_NUMBER", g.card())} was charged twice on order #${g.int(10000, 99999)}.\n`;
      b.t`Their billing address is ${L("ADDRESS", g.address())}. Can you check why the refund to IBAN ${L("IBAN", g.iban())} failed?\n`;
      b.t`Thanks, ${L("PERSON", g.person().first)}\n`;
    },
  },
  {
    name: "sql-session",
    kind: "code",
    build(b, g) {
      const user = g.dbUser();
      const svc = g.service();
      b.t`CREATE USER '${user}'@'%' IDENTIFIED BY '${L("PASSWORD", g.password())}';\n`;
      b.t`GRANT SELECT ON ${svc}.* TO '${user}'@'%';\n`;
      b.t`SELECT id, email FROM customers WHERE email = '${L("EMAIL", g.email())}' OR phone = '${L("PHONE", g.phone())}';\n`;
      b.t`UPDATE accounts SET iban = '${L("IBAN", g.iban())}' WHERE customer_id = '${L("CUSTOMER_ID", g.customerId())}';\n`;
    },
  },
  {
    name: "nginx-access-log",
    kind: "log",
    build(b, g) {
      const line = (ip: string, req: string, status: number): void => {
        b.t`${L("IP_ADDRESS", ip)} - - [12/Oct/2026:09:${String(g.int(10, 59))}:03 +0000] "${req}" ${status} ${g.int(0, 4096)} "-" "Mozilla/5.0"\n`;
      };
      line(g.publicIp(), "GET /healthz HTTP/1.1", 200);
      b.t`${L("IP_ADDRESS", g.publicIp())} - - [12/Oct/2026:09:14:05 +0000] "GET /account?session=${L("SESSION_ID", g.sessionId())} HTTP/1.1" 200 512 "-" "curl/8.4.0"\n`;
      line(g.privateIp(), "POST /api/login HTTP/1.1", 302);
      b.t`upstream request header: Cookie: sessionid=${L("SESSION_ID", g.sessionId())}; theme=dark\n`;
    },
  },
  {
    name: "npmrc-gitconfig",
    kind: "config",
    build(b, g) {
      const company = g.company();
      b.t`# ~/.npmrc\n//registry.npmjs.org/:_authToken=${L("API_KEY", g.npmToken())}\n@${company}:registry=https://npm.pkg.github.com/\n`;
      b.t`//npm.pkg.github.com/:_authToken=${L("API_KEY", g.githubToken())}\n\n# .git/config\n[remote "origin"]\n`;
      b.t`\turl = https://x-access-token:${L("API_KEY", g.githubToken())}@${L("HOSTNAME", "github.com")}/${company}/app.git\n`;
    },
  },
  {
    name: "gcp-service-account",
    kind: "json",
    build(b, g) {
      const project = `${g.company()}-${g.env()}`;
      b.t`{\n  "type": "service_account",\n  "project_id": "${project}",\n  "private_key_id": "${g.hex(40)}",\n`;
      b.t`  "private_key": "${L("PRIVATE_KEY", g.privateKey("\\n"))}\\n",\n`;
      b.t`  "client_email": "${L("EMAIL", `${g.service()}-sa@${project}.iam.gserviceaccount.com`)}",\n`;
      b.t`  "client_id": "1${g.rng.chars(20, "0123456789")}",\n  "token_uri": "https://oauth2.googleapis.com/token"\n}\n`;
    },
  },
  {
    name: "ssh-key-question",
    kind: "prose",
    build(b, g) {
      b.t`Why does ssh say "invalid format" for this key?\n\n${L("PRIVATE_KEY", g.privateKey())}\n\n`;
      b.t`I copied it from vault at https://${L("HOSTNAME", g.internalHost())}/ui/ this morning.\n`;
    },
  },
  {
    name: "payment-debug-log",
    kind: "log",
    build(b, g) {
      const p = g.person();
      b.t`DEBUG payment.attempt id=${g.hex(12)} customer=${L("CUSTOMER_ID", g.customerId())} card=${L("CARD_NUMBER", g.card())} exp=12/29 cvc=***\n`;
      b.t`${g.pick(NOISE_LINES)}\n`;
      b.t`WARN  sepa.payout iban=${L("IBAN", g.iban())} holder="${L("PERSON", p.full)}" amount=120.00 EUR\n`;
      b.t`INFO  notify email=${L("EMAIL", g.email(p))} phone=${L("PHONE", g.phone())}\n`;
    },
  },
  {
    name: "alerting-config",
    kind: "config",
    build(b, g) {
      b.t`alerting:\n  slack:\n    webhook_url: https://hooks.slack.com/services/${L("API_KEY", g.slackWebhookPath())}\n`;
      b.t`    channel: "#${g.service()}-alerts"\n  pagerduty:\n    routing_key: ${L("SECRET", g.hex(32))}\n`;
      b.t`  auth:\n    token: ${L("JWT", g.jwt())}\n`;
    },
  },
  {
    name: "shell-history",
    kind: "code",
    build(b, g) {
      const svc = g.service();
      b.t`$ mysql -h ${L("HOSTNAME", g.internalHost())} -u ${g.dbUser()} -p${L("PASSWORD", g.password())} ${svc}\n`;
      b.t`$ mysqldump -h ${L("IP_ADDRESS", g.privateIp())} -u backup -p'${L("PASSWORD", g.password())}' --single-transaction ${svc} > ${svc}.sql\n`;
      b.t`$ redis-cli -h ${L("IP_ADDRESS", g.privateIp())} -a ${L("PASSWORD", g.password())} ping\n`;
    },
  },
  {
    name: "java-stacktrace",
    kind: "log",
    build(b, g) {
      const user = g.dbUser();
      const svc = g.service();
      b.t`Caused by: org.postgresql.util.PSQLException: FATAL: password authentication failed for user "${user}"\n`;
      b.t`\tat com.${g.company()}.${svc}.db.Pool.connect(Pool.java:${g.int(10, 300)})\n`;
      b.t`\turl=jdbc:postgresql://${L("HOSTNAME", g.internalHost())}:5432/${svc}?user=${user}&password=${L("PASSWORD", g.password())}\n`;
    },
  },
  {
    name: "chat-question",
    kind: "mixed",
    build(b, g) {
      const p = g.person();
      b.t`I'm getting 403s from the API with this config, any idea?\n\n`;
      b.t`ANTHROPIC_API_KEY=${L("API_KEY", g.anthropicKey())}\nbase_url = "https://api.anthropic.com"\n`;
      b.t`proxy = "http://${L("IP_ADDRESS", g.privateIp())}:3128"\n\n`;
      b.t`My colleague ${L("PERSON", p.full)} (${L("EMAIL", g.email(p))}) saw the same with key ${L("API_KEY", g.openaiKey())}.\n`;
    },
  },
  {
    name: "k8s-secret",
    kind: "config",
    build(b, g) {
      b.t`apiVersion: v1\nkind: Secret\nmetadata:\n  name: ${g.service()}-secrets\n  namespace: ${g.env()}\ntype: Opaque\nstringData:\n`;
      b.t`  DB_PASSWORD: "${L("PASSWORD", g.password())}"\n  API_TOKEN: "${L("SECRET", g.opaqueToken())}"\n`;
      b.t`  GITLAB_TOKEN: ${L("API_KEY", g.gitlabToken())}\n  tls.key: |\n    ${L("PRIVATE_KEY", g.privateKey("\n    "))}\n`;
    },
  },
];
