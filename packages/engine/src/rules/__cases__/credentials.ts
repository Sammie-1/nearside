import { asciiToBytes, base64UrlEncode } from "../../base64url.js";
import { ALNUM, B64, B64URL, HEX, LOWER_ALNUM, fake } from "./fake.js";
import type { RuleCases } from "./types.js";

/** Standard, padded base64 of an ASCII string (Basic auth, docker config). */
function b64(text: string): string {
  const bytes = asciiToBytes(text);
  if (!bytes) throw new Error("non-ASCII");
  const url = base64UrlEncode(bytes).replace(/-/g, "+").replace(/_/g, "/");
  return url + "=".repeat((4 - (url.length % 4)) % 4);
}

const b64url = (json: string): string => {
  const bytes = asciiToBytes(json);
  if (!bytes) throw new Error("non-ASCII");
  return base64UrlEncode(bytes);
};

const HS256 = b64url('{"alg":"HS256","typ":"JWT"}');
const jwtOf = (seed: number, header = HS256, sig = fake(43, B64URL, seed)): string =>
  `${header}.${b64url(`{"sub":"user-${String(seed)}","name":"Test User","iat":1700000000}`)}.${sig}`;

const pw = (seed: number): string => `Fk${fake(12, ALNUM, seed)}9`;
const hi = (seed: number, len = 32): string => `${fake(len - 1, ALNUM, seed)}7`;

export const CREDENTIAL_CASES: Readonly<Record<string, RuleCases>> = {
  "password-assignment": {
    positives: [
      { text: "DB_PASSWORD=Hx9fakePw!", match: "Hx9fakePw!" },
      { text: '{"password": "correct horse battery fake"}', match: "correct horse battery fake" },
      { text: `password: '${pw(3)}'`, match: pw(3) },
      { text: `$dbPassword = "${pw(4)}";`, match: pw(4) },
      { text: `spring.datasource.password=${pw(5)}`, match: pw(5) },
      { text: `if password == "${pw(6)}":`, match: pw(6) },
      { text: `ADMIN_PASS=${pw(7)}`, match: pw(7) },
      { text: `environment:\n  POSTGRES_PASSWORD: ${pw(8)}\n`, match: pw(8) },
    ],
    negatives: [
      "password: string;",
      'password = os.environ["DB_PASSWORD"]',
      "password: ${{ secrets.DB_PASSWORD }}",
      "PWD=/home/dev/project",
      "password = None",
      'password: "********"',
      "POSTGRES_PASSWORD_FILE=/run/secrets/db",
      '<input type="password" name="password">',
      "password_hash = bcrypt.hashpw(pw, salt)",
      "compass = north",
      "password=<DB_PASSWORD_1>",
      "ansible_password: !vault |",
    ],
  },

  "sql-password": {
    positives: [
      { text: "CREATE USER 'app'@'%' IDENTIFIED BY 'Fake-Pw-123';", match: "Fake-Pw-123" },
      { text: "ALTER USER reporting WITH PASSWORD 'fake_pw_9x';", match: "fake_pw_9x" },
      { text: "CREATE ROLE etl LOGIN PASSWORD 'etl-fake-2024';", match: "etl-fake-2024" },
      {
        text: "GRANT ALL ON db.* TO 'u'@'h' IDENTIFIED BY PASSWORD '*FAKEHASH0123456789';",
        match: "*FAKEHASH0123456789",
      },
      { text: "create user bob password = 'bob-fake-pw'", match: "bob-fake-pw" },
    ],
    negatives: [
      "ALTER USER app WITH PASSWORD NULL;",
      "CREATE USER x IDENTIFIED BY '';",
      "ALTER USER app PASSWORD '${DB_PASSWORD}';",
      "SELECT password FROM users WHERE id = 1;",
      "CREATE USER x IDENTIFIED WITH caching_sha2_password;",
    ],
  },

  "mysql-cli-password": {
    positives: [
      { text: "mysql -u root -pFakeRootPw1 shop", match: "FakeRootPw1" },
      {
        text: "mysqldump -h db.acme.internal -u backup -p'fake pw 2' app > dump.sql",
        match: "fake pw 2",
      },
      { text: 'mysqladmin -uroot -p"Fake-Pw-3" status', match: "Fake-Pw-3" },
      { text: 'docker exec db mysql -uapp -pFakePw4 -e "select 1"', match: "FakePw4" },
      { text: "mysqlsh --sql -u ci -pFakePw5 -h db", match: "FakePw5" },
    ],
    negatives: [
      "mysql -u root -p shop",
      "mysql -u root -P3306 shop",
      "mysql --port=3306 -u root",
      "psql -U app -h db -p 5432",
      "mysql -u root -p$MYSQL_PWD shop",
    ],
  },

  "redis-cli-password": {
    positives: [
      { text: "redis-cli -h 10.0.0.5 -a FakeRedis1 ping", match: "FakeRedis1" },
      { text: "$ redis-cli -a 'fake pw 2' --no-auth-warning", match: "fake pw 2" },
      { text: 'redis-cli --pass "FakeRedis3" info', match: "FakeRedis3" },
      { text: "docker exec cache redis-cli -a FakeRedis4 KEYS '*'", match: "FakeRedis4" },
      { text: "redis-cli -n 2 -a FakeRedis5", match: "FakeRedis5" },
    ],
    negatives: [
      "redis-cli -h cache -p 6379 ping",
      "redis-cli -a $REDIS_PASSWORD ping",
      "redis-cli --askpass",
      "valkey -a FakePw ping",
      "redis-cli -a",
    ],
  },

  "cli-password-flag": {
    positives: [
      { text: "app --password=FakePw1 --user admin", match: "FakePw1" },
      { text: "./deploy.sh --db-password 'fake pw 2'", match: "fake pw 2" },
      { text: "keytool -importkeystore -storepass FakeStore3 -keystore k.jks", match: "FakeStore3" },
      { text: 'pg_tool --pass="FakePw4" --host db', match: "FakePw4" },
      { text: "keytool -genkey -keypass FakeKey5", match: "FakeKey5" },
    ],
    negatives: [
      "docker login --username ci --password-stdin",
      "app --password $PASSWORD",
      "app --password --verbose",
      "app --passwordfile /tmp/pw",
      "app --password-file=/tmp/pw",
      "app --pass",
    ],
  },

  "curl-user-password": {
    positives: [
      { text: "curl -u admin:FakePw1 https://api.acme.io/v1", match: "FakePw1" },
      { text: 'curl --user "deploy:FakePw2" https://api.acme.io', match: "FakePw2" },
      { text: "curl -s -u :FakeToken3 https://api.acme.io", match: "FakeToken3" },
      { text: "curl -X POST --user=ci:FakePw4 https://api.acme.io", match: "FakePw4" },
      { text: "curl -u 'svc:FakePw5' https://api.acme.io", match: "FakePw5" },
    ],
    negatives: [
      "curl -u admin https://api.acme.io",
      "curl -u admin:$PASSWORD https://api.acme.io",
      'curl -H "X-User: a:b" https://api.acme.io',
      "wget --user=a --password=b https://api.acme.io",
      'curl -u "$USER:$PASS" https://api.acme.io',
    ],
  },

  "generic-secret-assignment": {
    positives: [
      { text: `API_KEY=${hi(1)}`, match: hi(1) },
      { text: `{"client_secret": "${hi(2, 40)}"}`, match: hi(2, 40) },
      { text: `secret: '${fake(40, HEX, 3)}'`, match: fake(40, HEX, 3) },
      { text: `const githubToken = "${hi(4, 36)}";`, match: hi(4, 36) },
      { text: `SIGNING_KEY := "${fake(44, B64, 5)}"`, match: fake(44, B64, 5) },
      { text: `credentials = ${hi(6, 30)}`, match: hi(6, 30) },
      { text: `pagerduty:\n  routing_key: ${fake(32, HEX, 7)}`, match: fake(32, HEX, 7) },
      { text: `LICENSE_KEY="${hi(8, 28)}"`, match: hi(8, 28) },
    ],
    negatives: [
      "token: string",
      'api_key = os.environ["API_KEY"]',
      'tokenizer = AutoTokenizer.from_pretrained("bert-base-uncased")',
      "secret: ${{ secrets.DEPLOY_KEY }}",
      'nextPageToken: "CAoQAA"',
      'secret_name = "prod-database-credentials-for-billing"',
      `token = "${"a".repeat(30)}"`,
      'access_token = "abcdefghijklmnopqrstuvwxyzABCD"', // no digit
      'idempotency_key = "3f2b8c1e-9a4d-4c7e-8b2a-6d1f0e9c5a74"', // UUIDs are identifiers
      'primary_key = "id"',
      'cache_key = "user:profile:v2"',
      "keyboard = layout-us-intl-2024-v1-qwerty",
    ],
  },

  jwt: {
    positives: [
      { text: jwtOf(1), match: jwtOf(1) },
      { text: `Authorization: Bearer ${jwtOf(2)}`, match: jwtOf(2) },
      { text: `{"id_token": "${jwtOf(3)}"}`, match: jwtOf(3) },
      { text: `callback?token=${jwtOf(4)}&next=/home`, match: jwtOf(4) },
      {
        text: `alg none: ${jwtOf(5, b64url('{"alg":"none"}'), "")}`,
        match: jwtOf(5, b64url('{"alg":"none"}'), ""),
      },
    ],
    negatives: [
      jwtOf(6, b64url('{"typ":"JWT"}')), // header without alg
      `${HS256}.${b64url('{"sub":"user-7","iat":1700000000}')}`, // two segments
      jwtOf(8, b64url('{"broken')),
      `x${jwtOf(9)}`,
      `${HS256}.eyJhIjoxfQ.${fake(43, B64URL, 10)}`, // payload too short
    ],
  },

  "bearer-token": {
    positives: [
      { text: `Authorization: Bearer ${hi(1, 40)}`, match: hi(1, 40) },
      { text: `curl -H "authorization: bearer ${hi(2, 40)}"`, match: hi(2, 40) },
      { text: `headers = {"Authorization": "Bearer ${hi(3, 40)}"}`, match: hi(3, 40) },
      { text: `BEARER ${hi(4, 24)}`, match: hi(4, 24) },
      { text: `Bearer ${hi(5, 40)}==`, match: `${hi(5, 40)}==` },
    ],
    negatives: [
      "Bearer token",
      "Authorization: Bearer ${TOKEN}",
      "Bearer authentication-scheme-docs",
      `Bearer ${"a".repeat(20)}`,
      "the bearer of bad news",
    ],
  },

  "basic-auth-header": {
    positives: [
      { text: `Authorization: Basic ${b64("admin:Fake-Pw-1")}`, match: b64("admin:Fake-Pw-1") },
      {
        text: `curl -H "authorization: basic ${b64("ci:Fake-Pw-2")}" https://x.acme.io`,
        match: b64("ci:Fake-Pw-2"),
      },
      { text: `{"Authorization": "Basic ${b64("svc:Fake-Pw-3")}"}`, match: b64("svc:Fake-Pw-3") },
      { text: `AUTHORIZATION: BASIC ${b64("ops:Fake-Pw-4")}`, match: b64("ops:Fake-Pw-4") },
      { text: `Authorization: Basic ${b64(":onlypassword9")}`, match: b64(":onlypassword9") },
    ],
    negatives: [
      `Authorization: Basic ${b64("nocolonhere")}`,
      'Authorization: Basic realm="api"',
      `Authorization: Bearer ${b64("admin:Fake-Pw-6")}`,
      'WWW-Authenticate: Basic realm="Restricted"',
      "Authorization: Basic $CREDS",
    ],
  },

  "session-cookie": {
    positives: [
      {
        text: `Cookie: sessionid=${fake(32, LOWER_ALNUM, 1)}; csrftoken=abc`,
        match: fake(32, LOWER_ALNUM, 1),
      },
      {
        text: `Set-Cookie: PHPSESSID=${fake(26, LOWER_ALNUM, 2)}; path=/`,
        match: fake(26, LOWER_ALNUM, 2),
      },
      {
        text: `JSESSIONID=${fake(32, HEX, 3).toUpperCase()}`,
        match: fake(32, HEX, 3).toUpperCase(),
      },
      {
        text: `connect.sid=s%3A${fake(32, ALNUM, 4)}.${fake(43, ALNUM, 5)}`,
        match: `s%3A${fake(32, ALNUM, 4)}.${fake(43, ALNUM, 5)}`,
      },
      { text: `_myapp_session=${fake(40, ALNUM, 6)}`, match: fake(40, ALNUM, 6) },
    ],
    negatives: [
      "sessionid=abc",
      `session=${"a".repeat(20)}`,
      `sid=${fake(15, ALNUM, 7)}`,
      "user_session_count=5",
      `session: ${fake(32, ALNUM, 8)}`,
    ],
  },

  "npmrc-auth-token": {
    positives: [
      {
        text: `//registry.npmjs.org/:_authToken=npm_${fake(36, ALNUM, 1)}`,
        match: `npm_${fake(36, ALNUM, 1)}`,
      },
      {
        text: `//npm.pkg.github.com/:_authToken=ghp_${fake(36, ALNUM, 2)}`,
        match: `ghp_${fake(36, ALNUM, 2)}`,
      },
      { text: `//registry.acme.internal/:_auth=${fake(24, ALNUM, 3)}`, match: fake(24, ALNUM, 3) },
      {
        text: `@acme:registry=https://npm.acme.io/\n//npm.acme.io/:_authToken=${fake(40, HEX, 4)}`,
        match: fake(40, HEX, 4),
      },
      {
        text: `echo "//registry.npmjs.org/:_authToken=${fake(36, ALNUM, 5)}" > .npmrc`,
        match: fake(36, ALNUM, 5),
      },
    ],
    negatives: [
      "//registry.npmjs.org/:_authToken=${NPM_TOKEN}",
      "//registry.npmjs.org/:_authToken=",
      "//registry.npmjs.org/:_authToken=short",
      `_authToken=${fake(36, ALNUM, 6)}`,
      `//registry.npmjs.org/:_authTok=${fake(36, ALNUM, 7)}`,
    ],
  },

  "docker-config-auth": {
    positives: [
      {
        text: `{"auths": {"registry.acme.io": {"auth": "${b64("ci:Fake-Pw-1")}"}}}`,
        match: b64("ci:Fake-Pw-1"),
      },
      { text: `"auth":"${b64("bot:Fake-Pw-2")}"`, match: b64("bot:Fake-Pw-2") },
      { text: `  "auth" : "${b64("deploy:Fake-Pw-3")}",`, match: b64("deploy:Fake-Pw-3") },
      {
        text: `{"https://index.docker.io/v1/": {"auth": "${b64("me:Fake-Pw-4")}"}}`,
        match: b64("me:Fake-Pw-4"),
      },
      { text: `"auth": "${b64(`svc:${fake(30, ALNUM, 5)}`)}"`, match: b64(`svc:${fake(30, ALNUM, 5)}`) },
    ],
    negatives: [
      '"auth": ""',
      `"auth": "${b64("nocolonhere")}"`,
      '"auth": "Bearer x"',
      '"auths": {}',
      '"auth": "$DOCKER_AUTH"',
    ],
  },
};
