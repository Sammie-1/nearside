// Web app e2e (FR-WEB-1..3, NFR-7): build packages/webapp, serve dist on loopback, scrub,
// copy, restore, then reload offline. Every request must be a same-origin static file.
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { extname, join, normalize } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { HARNESS_ROOT } from "../src/paths.js";

const WEBAPP = join(HARNESS_ROOT, "..", "..", "packages", "webapp");
const DIST = join(WEBAPP, "dist");
const PORT = 4319;
const ORIGIN = `http://127.0.0.1:${String(PORT)}`;
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};
// Fake values only.
const KEY = "AKIAIOSFODNN7EXAMPLE";
const MAIL = "mei.kowalski@tidewater-systems.co";

let server: Server;

/** Windows' clipboard stores line breaks as CRLF; compare text, not platform line endings. */
const clipboardText = (page: Page): Promise<string> =>
  page.evaluate(async () => (await navigator.clipboard.readText()).replaceAll("\r\n", "\n"));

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

test("scrub, copy, restore, offline, no egress", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN });
  const requests: string[] = [];
  page.on("request", (r) => requests.push(`${r.method()} ${r.url()} ${r.postData() ?? ""}`));

  await page.goto(`${ORIGIN}/`);
  await page.locator("#input").fill(`key ${KEY}\nmail ${MAIL}`);
  await expect(page.locator("#output")).toHaveText("key <AWS_ACCESS_KEY_1>\nmail <EMAIL_1>");
  await expect(page.locator("#output mark")).toHaveCount(2);
  await expect(page.locator("#summary")).toHaveText("2 values replaced.");

  await page.locator("#copy-sanitized").click();
  await expect.poll(() => clipboardText(page)).toBe("key <AWS_ACCESS_KEY_1>\nmail <EMAIL_1>");
  await expect(page.locator("#session")).toHaveText("2 values remembered in this tab for Restore.");

  await page.getByRole("tab", { name: "2. Restore" }).click();
  await page.locator("#answer").fill("Rotate <AWS_ACCESS_KEY_1> and tell <EMAIL_1>; ignore <API_KEY_4>.");
  await expect(page.locator("#restored")).toHaveText(`Rotate ${KEY} and tell ${MAIL}; ignore <API_KEY_4>.`);
  await expect(page.locator("#restored .unknown")).toHaveCount(1);
  await page.locator("#copy-restored").click();
  await expect.poll(() => clipboardText(page)).toContain(MAIL);

  // NFR-7: only GETs for our own static files; no request carries content.
  for (const r of requests) {
    expect(r.startsWith(`GET ${ORIGIN}/`), r).toBe(true);
    expect(r).not.toContain(KEY);
    expect(r).not.toContain("tidewater");
  }

  // FR-WEB-1: works offline once loaded (service worker precache).
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload(); // let the service worker control the page
  await context.setOffline(true);
  await page.reload();
  await page.locator("#input").fill(`mail ${MAIL}`);
  await expect(page.locator("#output")).toHaveText("mail <EMAIL_1>");
  await context.setOffline(false);
});

test("Forget everything clears the session", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN });
  await page.goto(`${ORIGIN}/`);
  await page.locator("#input").fill(`mail ${MAIL}`);
  await page.locator("#copy-sanitized").click();
  await expect(page.locator("#session")).toHaveText("1 value remembered in this tab for Restore.");
  await page.locator("#clear").click();
  await expect(page.locator("#session")).toHaveText("No values remembered yet.");
  await page.getByRole("tab", { name: "2. Restore" }).click();
  await page.locator("#answer").fill("Hi <EMAIL_1>");
  await expect(page.locator("#restored")).toHaveText("Hi <EMAIL_1>");
});
