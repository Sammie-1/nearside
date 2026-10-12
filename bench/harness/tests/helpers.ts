import type { Page } from "@playwright/test";
import { BUILTIN_RULES, compileRules } from "@nearside/engine";
import { generate } from "@nearside/pastebench";
import type { PasteDoc } from "@nearside/pastebench";
import type {} from "../src/interceptor/interceptor.js";
import type { PasteTiming } from "../src/probe.js";
import type {} from "../src/sites/common.js";

export const rules = compileRules(BUILTIN_RULES);

const all = generate({ seed: 20261012, synthetic: 120, hardNegative: 40 });

/** One synthetic document per template (every editor sees every template). */
export const SAMPLE: readonly PasteDoc[] = [
  ...new Map(all.filter((d) => d.split === "synthetic").map((d) => [d.template, d])).values(),
];
export const CLEAN: readonly PasteDoc[] = [
  ...new Map(all.filter((d) => d.split === "hard-negative").map((d) => [d.template, d])).values(),
];
export const SYNTHETIC_TEXTS: readonly string[] = all.filter((d) => d.split === "synthetic").map((d) => d.text);

/** Deterministic paste of exactly `kb` KB built from PasteBench documents (dense findings). */
export function textOfSize(kb: number): string {
  let s = "";
  for (let i = 0; s.length < kb * 1024; i++) s += (SYNTHETIC_TEXTS[i % SYNTHETIC_TEXTS.length] ?? "") + "\n";
  return s.slice(0, kb * 1024);
}

/** Editors legitimately differ in blank lines and trailing whitespace. */
export const norm = (s: string): string => s.replace(/\s+/g, " ").trim();

export async function openSite(page: Page, site: string, query = ""): Promise<void> {
  await page.goto(`/${site}.html${query}`);
  await page.waitForFunction(() => window.__site !== undefined);
}

export async function resetPage(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__nearside?.reset();
    window.__site?.clear();
    window.__probe.reset();
  });
}

/** Pastes that never registered and were pressed again; reported, never silently hidden. */
export const pasteRetries = { count: 0 };

/** Real, trusted paste: write the system clipboard, focus the editor, press Ctrl/Cmd+V. */
export async function paste(page: Page, text: string): Promise<PasteTiming> {
  const before = await page.evaluate(() => window.__probe.results.length);
  await page.evaluate(async (t) => {
    await navigator.clipboard.writeText(t);
  }, text);
  // Click like a user (programmatic focus is async in Lexical), then wait until the editor
  // really has focus: pressing earlier occasionally sends Ctrl+V nowhere.
  await page.locator("[data-nearside-input]").click();
  await page.waitForFunction(() => document.activeElement?.closest("[data-nearside-input]") != null);
  for (let attempt = 0; ; attempt++) {
    await page.keyboard.press("ControlOrMeta+V");
    try {
      await page.waitForFunction((n) => window.__probe.results.length > n, before, { timeout: 5_000 });
      break;
    } catch (e) {
      // Retry only when no paste event fired at all (nothing was inserted or measured).
      const fired = await page.evaluate(() => window.__probe.results.length);
      if (attempt > 0 || fired > before) throw e;
      pasteRetries.count++;
    }
  }
  return page.evaluate(() => window.__probe.results[window.__probe.results.length - 1] as PasteTiming);
}

export const editorText = (page: Page): Promise<string> =>
  page.evaluate(() => window.__site?.getText() ?? "");
