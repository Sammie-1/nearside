// Toolbox pages e2e (FR-TB-1..6, NFR-7): JSON, regex, JWT and cron on the built web app,
// served on loopback. Every request must be a same-origin static GET carrying no content.
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { extname, join, normalize } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { HARNESS_ROOT } from "../src/paths.js";

const WEBAPP = join(HARNESS_ROOT, "..", "..", "packages", "webapp");
const DIST = join(WEBAPP, "dist");
const PORT = 4320;
const ORIGIN = `http://127.0.0.1:${String(PORT)}`;
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};

let server: Server;

test.beforeAll(async () => {
  execFileSync("pnpm", ["run", "build"], { cwd: WEBAPP, stdio: "inherit", shell: true });
  server = createServer((req, res) => {
    const path = normalize(decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/")).replace(/^[/\\]+/, "") || "index.html";
    if (path.includes("..")) {
      res.writeHead(403).end();
      return;
    }
    readFile(join(DIST, path)).then(
      (data) => res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" }).end(data),
      () => res.writeHead(404).end(),
    );
  });
  await new Promise<void>((resolve) => server.listen(PORT, "127.0.0.1", resolve));
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
});

/** NFR-7: every request is a same-origin GET and carries none of `secrets`. */
function watchEgress(page: Page): (secrets: readonly string[]) => void {
  const seen: string[] = [];
  page.on("request", (r) => seen.push(`${r.method()} ${r.url()} ${r.postData() ?? ""}`));
  return (secrets) => {
    for (const r of seen) {
      expect(r.startsWith(`GET ${ORIGIN}/`), r).toBe(true);
      for (const s of secrets) expect(r).not.toContain(s);
    }
  };
}

test("JSON: formats keeping big integers, locates errors, flags duplicates and secrets", async ({ page }) => {
  const check = watchEgress(page);
  await page.goto(`${ORIGIN}/json.html`);
  await page.locator("#input").fill('{"id":12345678901234567890,"id":2,"key":"AKIAIOSFODNN7EXAMPLE"}');
  await expect(page.locator("#output")).toHaveText('{\n  "id": 12345678901234567890,\n  "id": 2,\n  "key": "AKIAIOSFODNN7EXAMPLE"\n}');
  await expect(page.locator("#warnings li")).toHaveCount(2);
  await expect(page.locator("#badge")).toContainText("1 AWS access key");
  await page.locator("#indent").selectOption("0");
  await expect(page.locator("#output")).toHaveText('{"id":12345678901234567890,"id":2,"key":"AKIAIOSFODNN7EXAMPLE"}');
  await page.locator("#input").fill('{"a": 1,}');
  await expect(page.locator("#status")).toHaveText('Line 1, column 9: trailing comma before "}"');
  check(["AKIAIOSFODNN7EXAMPLE"]);
});

test("Regex: matches, groups, explanation, ReDoS warning, and a runaway pattern is stopped", async ({ page }) => {
  await page.goto(`${ORIGIN}/regex.html`);
  await page.locator("#pattern").fill("(?<year>\\d{4})-(\\d{2})");
  await page.locator("#text").fill("Released 2026-11, patched 2027-02.");
  await expect(page.locator("#highlight mark")).toHaveText(["2026-11", "2027-02"]);
  await expect(page.locator("#status")).toHaveText("2 matches.");
  await expect(page.locator("#groups tbody tr")).toHaveCount(2);
  await expect(page.locator("#explain li").first()).toContainText('capture group "year"');
  await page.locator("#replacement").fill("$<year>");
  await expect(page.locator("#replaced")).toHaveText("Released 2026, patched 2027.");

  // Catastrophic backtracking: flagged statically, and the worker is killed after 1 s.
  await page.locator("#replacement").fill("");
  await page.locator("#pattern").fill("^(a+)+$");
  await expect(page.locator("#redos li").first()).toContainText("ReDoS risk");
  await page.locator("#text").fill(`${"a".repeat(40)}b`);
  await expect(page.locator("#status")).toContainText("backtracks catastrophically", { timeout: 5000 });
  // The page stays responsive and the fresh worker matches again.
  await page.locator("#pattern").fill("b$");
  await expect(page.locator("#status")).toHaveText("1 match.");
});

test("JWT: decodes, explains claims, warns about live tokens and verifies locally", async ({ page }) => {
  const check = watchEgress(page);
  // Built per run with a throwaway secret: no token literal in the repo.
  const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const input = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "user-1", iss: "https://auth.example.test", exp: now + 3600 })}`;
  const secret = "throwaway-test-secret";
  const token = `${input}.${createHmac("sha256", secret).update(input).digest("base64url")}`;

  await page.goto(`${ORIGIN}/jwt.html`);
  await page.locator("#token").fill(token);
  await expect(page.locator("#status")).toContainText("Signed with HS256");
  await expect(page.locator("#claims tbody tr")).toHaveCount(3);
  await expect(page.locator("#claims")).toContainText("Expiration time");
  await expect(page.locator("#warnings")).toContainText("looks live");
  await page.locator("#key").fill(secret);
  await page.locator("#verify").click();
  await expect(page.locator("#verdict")).toHaveText("Signature valid (HS256).");
  await page.locator("#key").fill("wrong-secret");
  await page.locator("#verify").click();
  await expect(page.locator("#verdict")).toHaveText("Signature does not match this key (HS256).");
  check([token, secret]);
});

test("Cron: explains and lists the next 10 runs; reports errors", async ({ page }) => {
  await page.goto(`${ORIGIN}/cron.html`);
  await expect(page.locator("#explanation")).toHaveText("At 09:00, on Monday through Friday.");
  await expect(page.locator("#runs tbody tr")).toHaveCount(10);
  await page.locator("#expr").fill("cron(0 18 ? * MON-FRI *)");
  await expect(page.locator("#explanation")).toHaveText("At 18:00, on Monday through Friday.");
  await expect(page.locator("#note")).toContainText("AWS EventBridge syntax (detected)");
  await page.locator("#expr").fill("30 2 31 2 *");
  await expect(page.locator("#note")).toContainText("never runs");
  await page.locator("#expr").fill("61 * * * *");
  await expect(page.locator("#explanation")).toHaveText("minute: 61 is outside 0–59");
});

test("SQL: explains from the parse, flags risks, loads only the dialect in use", async ({ page }) => {
  const check = watchEgress(page);
  const chunks: string[] = [];
  page.on("request", (r) => {
    const m = /\/chunks\/([a-z]+)-/.exec(r.url());
    if (m?.[1] && m[1] !== "chunk") chunks.push(m[1]);
  });
  await page.goto(`${ORIGIN}/sql.html`);
  // The sample: a join query and an UPDATE without WHERE.
  await expect(page.locator("#status")).toHaveText("PostgreSQL (detected): 2 statements.");
  await expect(page.locator("#risks li.high")).toHaveText("Risk: UPDATE without WHERE changes every row in accounts.");
  await expect(page.locator("#explanation")).toContainText("Inner join orders (as o) on o.customer_id = c.id.");
  await expect(page.locator("#explanation")).toContainText("Returns at most 20 rows.");
  await expect(page.locator("#output")).toContainText("FROM customers c\nJOIN orders o ON o.customer_id = c.id");

  // Literal values are badged (FR-TB-6), and the email never leaves the page.
  const mail = "mei.kowalski@tidewater-systems.co"; // invented
  await page.locator("#input").fill(`select id from users where email = '${mail}'`);
  await expect(page.locator("#badge")).toContainText("1 email");
  await expect(page.locator("#risks li")).toHaveCount(0);

  // Errors carry a position.
  await page.locator("#input").fill("select id\nfrom where x = 1");
  await expect(page.locator("#status")).toContainText("Line 2, column");

  // Another dialect loads its own chunk on demand.
  await page.locator("#dialect").selectOption("mysql");
  await page.locator("#input").fill("select `id` from `users` limit 5, 10");
  await expect(page.locator("#explanation")).toContainText("Returns at most 10 rows, skipping the first 5.");
  expect([...new Set(chunks)].sort()).toEqual(["mysql", "postgresql"]);
  check([mail]);
});

test("Regex flavours: PCRE2 and RE2 run as WebAssembly, Python is emulated (FR-TB-3)", async ({ page }) => {
  const check = watchEgress(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto(`${ORIGIN}/regex.html`);

  // PCRE2: possessive quantifiers and \K, which JavaScript cannot express.
  await page.locator("#flavor").selectOption("pcre");
  await page.locator("#text").fill("foobar foobaz");
  await page.locator("#pattern").fill("foo\\Kba[rz]");
  await expect(page.locator("#highlight mark")).toHaveText(["bar", "baz"], { timeout: 20_000 });
  await expect(page.locator("#status")).toHaveText("2 matches (PCRE2).");
  await page.locator("#pattern").fill("(a");
  await expect(page.locator("#status")).toContainText("missing closing parenthesis");

  // Python: (?P<name>...) syntax and \g<name> / \1 replacements, with the emulation noted.
  await page.locator("#flavor").selectOption("python");
  await page.locator("#text").fill("Released 2026-11, patched 2027-02.");
  await page.locator("#pattern").fill("(?P<year>\\d{4})-(\\d{2})");
  await page.locator("#replacement").fill("\\2/\\g<year>");
  await expect(page.locator("#replaced")).toHaveText("Released 11/2026, patched 02/2027.");
  await expect(page.locator("#notes")).toContainText("Emulated");
  await page.locator("#pattern").fill("(?>a)");
  await expect(page.locator("#status")).toContainText("Atomic groups");

  // RE2: a pattern that backtracks catastrophically elsewhere finishes at once, no ReDoS check.
  await page.locator("#flavor").selectOption("re2");
  await page.locator("#replacement").fill("");
  await page.locator("#pattern").fill("^(a+)+$");
  await page.locator("#text").fill(`${"a".repeat(30)}b`);
  await expect(page.locator("#status")).toHaveText("0 matches (RE2 / Go).", { timeout: 20_000 });
  await expect(page.locator("#notes")).toContainText("linear time");
  await expect(page.locator("#redos li")).toHaveCount(0);
  await page.locator("#pattern").fill("(a)\\1");
  await expect(page.locator("#status")).toContainText("invalid escape sequence");

  expect(errors).toEqual([]);
  check([]);
});
