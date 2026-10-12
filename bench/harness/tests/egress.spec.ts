// NFR-7: zero network requests containing paste content or vault data. The only request that
// may carry the prompt is the site's own send, and it must hold placeholders, not originals.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { redact } from "@nearside/engine";
import { BASE_URL, SITES } from "../src/paths.js";
import { SAMPLE, openSite, paste, resetPage, rules } from "./helpers.js";

interface Captured {
  readonly url: string;
  readonly method: string;
  readonly headers: string;
  readonly body: string;
}

function capture(page: Page): Captured[] {
  const seen: Captured[] = [];
  page.on("request", (r) => {
    seen.push({
      url: r.url(),
      method: r.method(),
      headers: JSON.stringify(r.headers()),
      body: r.postData() ?? "",
    });
  });
  return seen;
}

async function sendAndWait(page: Page): Promise<void> {
  const replies = page.getByTestId("assistant-message");
  const before = await replies.count();
  await page.locator("#send").click();
  await expect(replies).toHaveCount(before + 1);
}

/**
 * Every Critical/High original in the docs (the engine scrubs these from every occurrence);
 * short values skipped (coincidental matches).
 */
function originals(texts: readonly string[]): string[] {
  return texts.flatMap((text) =>
    redact(text, { rules })
      .findings.filter((f) => f.severity === "critical" || f.severity === "high")
      .map((f) => text.slice(f.start, f.end))
      .filter((v) => v.length >= 6),
  );
}

const DOCS = SAMPLE.slice(0, 8);

for (const site of SITES) {
  test(`${site}: no request carries a redacted original`, async ({ page }) => {
    const requests = capture(page);
    await openSite(page, site);
    for (const doc of DOCS) {
      await resetPage(page);
      await paste(page, doc.text);
      await sendAndWait(page);
    }

    // Only the mock site's own origin was contacted (no third parties, no telemetry).
    expect(requests.filter((r) => !r.url.startsWith(BASE_URL)).map((r) => r.url)).toEqual([]);

    const values = originals(DOCS.map((d) => d.text));
    expect(values.length).toBeGreaterThan(20);
    const leaks = values.filter((v) =>
      requests.some((r) => r.url.includes(v) || r.body.includes(v) || r.headers.includes(v)),
    );
    expect(leaks).toEqual([]);

    // Positive control: the prompts did go out, with placeholders in them.
    const prompts = requests.filter((r) => r.url.endsWith("/api/chat")).map((r) => r.body);
    expect(prompts).toHaveLength(DOCS.length);
    expect(prompts.join("\n")).toMatch(/<[A-Z][A-Z0-9_]*_[0-9]+>/);
  });
}

test("control: the egress check detects a leak when the interceptor is off", async ({ page }) => {
  const requests = capture(page);
  await openSite(page, "textarea", "?interceptor=off");
  const doc = DOCS[0];
  if (!doc) throw new Error("no sample");
  await paste(page, doc.text);
  await sendAndWait(page);
  const values = originals([doc.text]);
  expect(values.some((v) => requests.some((r) => r.body.includes(v)))).toBe(true);
});
