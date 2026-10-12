// Paste interception on real editors (FR-INT-1, FR-INT-3, FR-INT-4, NFR-11).
import { expect, test } from "@playwright/test";
import { redact } from "@nearside/engine";
import { SITES } from "../src/paths.js";
import { CLEAN, SAMPLE, editorText, norm, openSite, paste, resetPage, rules } from "./helpers.js";

/** Short originals (e.g. DB user "app") can occur in page markup by coincidence. */
const MIN_CHECKED_LENGTH = 8;
const SCRUBBED_EVERYWHERE: ReadonlySet<string> = new Set(["critical", "high"]);

for (const site of SITES) {
  test.describe(site, () => {
    test("inserts sanitized text and leaves no redacted original anywhere in the DOM", async ({ page }) => {
      await openSite(page, site);
      for (const doc of SAMPLE) {
        await resetPage(page);
        const timing = await paste(page, doc.text);
        expect(timing.totalMs, `${doc.id}: nothing was inserted`).not.toBeNull();

        const expected = redact(doc.text, { rules });
        expect(norm(await editorText(page)), `${doc.id} (${doc.template})`).toBe(norm(expected.sanitized));

        // Critical/High values must be gone everywhere (the engine propagates them to every
        // occurrence). Medium ones (e.g. a public host from a credentialed URL) are replaced
        // where found, which the text comparison above already checks.
        const dom = await page.content();
        for (const f of expected.findings) {
          const original = doc.text.slice(f.start, f.end);
          if (!SCRUBBED_EVERYWHERE.has(f.severity) || original.length < MIN_CHECKED_LENGTH) continue;
          expect(dom.includes(original), `${doc.id}: ${f.type} original reached the DOM`).toBe(false);
        }
      }
    });

    test("inserts clean text unchanged", async ({ page }) => {
      await openSite(page, site);
      for (const doc of CLEAN) {
        await resetPage(page);
        await paste(page, doc.text);
        expect(norm(await editorText(page)), doc.id).toBe(norm(doc.text));
      }
    });

    test("fails closed when the scan fails: nothing inserted, user told", async ({ page }) => {
      await openSite(page, site, "?failWorker=1");
      const doc = SAMPLE[0];
      if (!doc) throw new Error("no sample");
      const timing = await paste(page, doc.text);
      expect(timing.totalMs).toBeNull();
      expect(await editorText(page)).toBe("");
      await expect(page.getByRole("alert")).toBeVisible();
      expect(await page.evaluate(() => window.__nearside?.records.at(-1)?.blocked)).toBe(true);
    });

    test("fails closed when the scan misses its deadline", async ({ page }) => {
      await openSite(page, site, "?deadlineMs=0");
      const big = SAMPLE.map((d) => d.text).join("\n").repeat(8);
      await paste(page, big);
      expect(await editorText(page)).toBe("");
      await expect(page.getByRole("alert")).toBeVisible();
    });

    test("control: without the interceptor the original does reach the editor", async ({ page }) => {
      await openSite(page, site, "?interceptor=off");
      const doc = SAMPLE.find((d) => d.template === "dotenv") ?? SAMPLE[0];
      if (!doc) throw new Error("no sample");
      await paste(page, doc.text);
      const secret = redact(doc.text, { rules }).findings.find((f) => f.action === "redact");
      if (!secret) throw new Error("control doc has no finding");
      expect(await editorText(page)).toContain(doc.text.slice(secret.start, secret.end));
    });
  });
}
