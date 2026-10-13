// End-to-end: the REAL extension (packages/extension, test build with a loopback adapter)
// on the mock AI sites. Paste capture → service worker → offscreen engine + IndexedDB vault →
// insert, then the site's own send must carry placeholders only (FR-INT-1..3, FR-RH-2, NFR-7).
// Edge, because Chrome stable ignores --load-extension under automation.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { chromium, expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { redact } from "@nearside/engine";
import { BASE_URL, HARNESS_ROOT, SITES } from "../src/paths.js";
import { SAMPLE, rules } from "./helpers.js";

const BUILD = join(HARNESS_ROOT, "extension-test-build");
const ADAPTERS = join(HARNESS_ROOT, "src", "extension", "test-adapters.json");
const EXTENSION_ROOT = join(HARNESS_ROOT, "..", "..", "packages", "extension");

let context: BrowserContext;
let profile: string;

test.beforeAll(() => {
  execFileSync("pnpm", ["exec", "tsx", "--tsconfig", "tools/tsconfig.json", "tools/build.ts", `--test=${ADAPTERS}`, `--out=${BUILD}`], {
    cwd: EXTENSION_ROOT,
    stdio: "inherit",
    shell: true,
  });
});

test.beforeEach(async () => {
  profile = mkdtempSync(join(os.tmpdir(), "nearside-e2e-"));
  context = await chromium.launchPersistentContext(profile, {
    channel: process.env.HARNESS_EXT_CHANNEL ?? "msedge",
    headless: true,
    args: [`--disable-extensions-except=${BUILD}`, `--load-extension=${BUILD}`],
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE_URL });
  if (context.serviceWorkers().length === 0) await context.waitForEvent("serviceworker");
});

test.afterEach(async () => {
  await context.close();
  rmSync(profile, { recursive: true, force: true });
});

/** Trusted Ctrl+V of `text`; resolves when the editor content changes. */
async function paste(page: Page, text: string): Promise<string> {
  const before = await page.evaluate(() => window.__site?.getText() ?? "");
  await page.evaluate(async (t) => {
    await navigator.clipboard.writeText(t);
  }, text);
  await page.locator("[data-nearside-input]").click();
  await page.waitForFunction(() => document.activeElement?.closest("[data-nearside-input]") != null);
  await page.keyboard.press("ControlOrMeta+V");
  await page.waitForFunction((b) => (window.__site?.getText() ?? "") !== b, before, { timeout: 10_000 });
  return page.evaluate(() => window.__site?.getText() ?? "");
}

/** Critical/High originals (≥ 6 chars) the rules find in `text`. */
const originals = (text: string): string[] =>
  redact(text, { rules })
    .findings.filter((f) => f.severity === "critical" || f.severity === "high")
    .map((f) => text.slice(f.start, f.end))
    .filter((v) => v.length >= 6);

const DOCS = SAMPLE.filter((d) => originals(d.text).length > 0).slice(0, 4);

for (const site of SITES) {
  test(`${site}: the extension redacts pastes and the send carries placeholders only`, async () => {
    const page = await context.newPage();
    const bodies: string[] = [];
    page.on("request", (r) => {
      bodies.push(`${r.url()} ${r.postData() ?? ""}`);
    });
    // interceptor=off: the harness's own prototype interceptor is disabled; only the extension acts.
    await page.goto(`${BASE_URL}/${site}.html?interceptor=off`);
    await page.waitForFunction(() => window.__site !== undefined);

    for (const doc of DOCS) {
      await page.evaluate(() => {
        window.__site?.clear();
      });
      const inserted = await paste(page, doc.text);
      for (const v of originals(doc.text)) expect(inserted, `original leaked into the ${site} editor`).not.toContain(v);
      expect(inserted).toMatch(/<[A-Z_]+_\d+>/);

      const replies = page.getByTestId("assistant-message");
      const n = await replies.count();
      await page.locator("#send").click();
      await expect(replies).toHaveCount(n + 1);
    }
    const all = bodies.join("\n");
    for (const doc of DOCS) for (const v of originals(doc.text)) expect(all, "original in a request").not.toContain(v);
  });
}

test("the vault keeps one placeholder per value across pastes in a tab", async () => {
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/textarea.html?interceptor=off`);
  await page.waitForFunction(() => window.__site !== undefined);
  // Fake key id (AWS documentation example) and invented address.
  const first = await paste(page, "key AKIAIOSFODNN7EXAMPLE mail mei.kowalski@tidewater-systems.co\n");
  expect(first).toBe("key <AWS_ACCESS_KEY_1> mail <EMAIL_1>\n");
  const second = await paste(page, "again mei.kowalski@tidewater-systems.co and farid.ferreira@oakmere-works.app");
  expect(second).toBe(`${first}again <EMAIL_1> and <EMAIL_2>`);
});

test("Ctrl+Shift+Alt+V arms a one-shot bypass for the next paste (FR-INT-6)", async () => {
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/textarea.html?interceptor=off`);
  await page.waitForFunction(() => window.__site !== undefined);
  await page.evaluate(async () => {
    await navigator.clipboard.writeText("mail mei.kowalski@tidewater-systems.co");
  });
  await page.locator("[data-nearside-input]").click();
  await page.keyboard.press("ControlOrMeta+Shift+Alt+V");
  await page.keyboard.press("ControlOrMeta+V");
  await page.waitForFunction(() => (window.__site?.getText() ?? "") !== "");
  expect(await page.evaluate(() => window.__site?.getText())).toBe("mail mei.kowalski@tidewater-systems.co");
  // One-shot: the next paste is redacted again.
  const after = await paste(page, " again mei.kowalski@tidewater-systems.co");
  expect(after).toBe("mail mei.kowalski@tidewater-systems.co again <EMAIL_1>");
});
