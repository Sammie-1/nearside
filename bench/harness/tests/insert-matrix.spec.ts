// FR-INT-3 spike: which insertion strategy each editor accepts, for multi-line text.
// Reports the full matrix; asserts only that each site's default strategy works.
import { expect, test } from "@playwright/test";
import { redact } from "@nearside/engine";
import { SITES } from "../src/paths.js";
import { INSERT_STRATEGIES } from "../src/interceptor/protocol.js";
import { SAMPLE, editorText, norm, openSite, paste, resetPage, rules } from "./helpers.js";

test("insertion strategy matrix", async ({ page }, testInfo) => {
  const doc = SAMPLE.find((d) => d.template === "docker-compose") ?? SAMPLE[0];
  if (!doc) throw new Error("no sample");
  const expected = redact(doc.text, { rules }).sanitized;
  const rows: { site: string; strategy: string; exact: boolean; normalized: boolean; isDefault: boolean }[] = [];

  for (const site of SITES) {
    for (const strategy of INSERT_STRATEGIES) {
      await openSite(page, site, `?strategy=${strategy}`);
      await resetPage(page);
      await paste(page, doc.text);
      const actual = await editorText(page);
      rows.push({
        site,
        strategy,
        exact: actual === expected,
        normalized: norm(actual) === norm(expected),
        isDefault: false,
      });
    }
    // Which strategy does the site use when none is forced?
    await openSite(page, site);
    const def = await page.evaluate(() => window.__nearside?.strategy);
    for (const r of rows) if (r.site === site) r.isDefault = r.strategy === def;
  }

  console.table(rows);
  await testInfo.attach("insert-matrix.json", { body: JSON.stringify(rows, null, 2), contentType: "application/json" });
  for (const r of rows.filter((x) => x.isDefault)) {
    expect(r.normalized, `${r.site} default strategy ${r.strategy}`).toBe(true);
  }
});
