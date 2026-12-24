// End-to-end: the REAL extension (packages/extension, test build with a loopback adapter)
// on the mock AI sites. Paste capture → service worker → offscreen engine + IndexedDB vault →
// insert, then the site's own send must carry placeholders only (FR-INT-1..3, FR-RH-2, NFR-7).
// Edge, because Chrome stable ignores --load-extension under automation.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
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
  // Most tests check redaction itself; the review panel has its own tests below.
  await setSettings({ review: "off" });
});

test.afterEach(async () => {
  await context.close();
  rmSync(profile, { recursive: true, force: true });
});

/** Writes extension settings through the service worker (chrome.storage.local). */
async function setSettings(settings: Record<string, unknown>): Promise<void> {
  const sw = context.serviceWorkers()[0];
  if (!sw) throw new Error("no service worker");
  // Runs in the service worker, where chrome.* exists; the harness has no chrome typings.
  await sw.evaluate(async (s) => {
    const api = (globalThis as unknown as { chrome: { storage: { local: { set(v: object): Promise<void> } } } }).chrome;
    await api.storage.local.set({ settings: s });
  }, settings);
}

/**
 * Clicks a control inside the extension's CLOSED shadow root via the accessibility tree
 * (CDP). Test tooling only: the product's shadow roots stay closed in every build.
 */
async function clickByRole(page: Page, role: string, name: string): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const { root } = (await cdp.send("DOM.getDocument", { depth: 0 })) as { root: { backendNodeId: number } };
  const { nodes } = (await cdp.send("Accessibility.queryAXTree", { backendNodeId: root.backendNodeId, role, accessibleName: name })) as {
    nodes: { backendDOMNodeId?: number }[];
  };
  const id = nodes[0]?.backendDOMNodeId;
  if (id === undefined) throw new Error(`no ${role} named ${name}`);
  const { model } = (await cdp.send("DOM.getBoxModel", { backendNodeId: id })) as { model: { content: number[] } };
  const [x1 = 0, y1 = 0, , , x3 = 0, y3 = 0] = model.content;
  await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2);
  await cdp.detach();
}

async function axButtons(page: Page): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as { nodes: { role?: { value?: string }; name?: { value?: string }; properties?: { name: string; value: { value: unknown } }[] }[] };
  await cdp.detach();
  return nodes
    .filter((n) => n.role?.value === "button")
    .map((n) => `${n.name?.value ?? ""}${n.properties?.some((p) => p.name === "focused" && p.value.value === true) ? " [focused]" : ""}`);
}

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

test.describe("review panel and toast (FR-UI-1/2/3, FR-INT-6)", () => {
  const KEY = "AKIAIOSFODNN7EXAMPLE"; // AWS documentation example: Critical
  const MAIL = "mei.kowalski@tidewater-systems.co";

  async function open(page: Page): Promise<void> {
    await setSettings({ review: "critical" });
    await page.goto(`${BASE_URL}/textarea.html?interceptor=off`);
    await page.waitForFunction(() => window.__site !== undefined);
  }

  async function pasteForReview(page: Page, text: string): Promise<void> {
    await page.evaluate(async (t) => {
      await navigator.clipboard.writeText(t);
    }, text);
    await page.locator("[data-nearside-input]").click();
    await page.keyboard.press("ControlOrMeta+V");
    await page.waitForTimeout(400); // the panel opens; nothing is inserted yet
  }

  test("Critical findings open a blocking panel; Enter inserts the redacted text", async () => {
    const page = await context.newPage();
    await open(page);
    await pasteForReview(page, `key ${KEY} mail ${MAIL}`);
    expect(await page.evaluate(() => window.__site?.getText())).toBe("");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => (window.__site?.getText() ?? "") !== "");
    expect(await page.evaluate(() => window.__site?.getText())).toBe("key <AWS_ACCESS_KEY_1> mail <EMAIL_1>");
  });

  test("Esc cancels the paste and the site never sees the keys", async () => {
    const page = await context.newPage();
    await open(page);
    await page.evaluate(() => {
      (window as unknown as { siteKeys: string[] }).siteKeys = [];
      document.addEventListener("keydown", (e) => (window as unknown as { siteKeys: string[] }).siteKeys.push(e.key));
    });
    await pasteForReview(page, `key ${KEY}`);
    // The Ctrl+V itself reached the site before the panel opened; from here on, nothing may.
    await page.evaluate(() => ((window as unknown as { siteKeys: string[] }).siteKeys.length = 0));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => window.__site?.getText())).toBe("");
    expect(await page.evaluate(() => (window as unknown as { siteKeys: string[] }).siteKeys)).toEqual([]);
  });

  test("a highlight can be kept as is from the keyboard", async () => {
    const page = await context.newPage();
    await open(page);
    await pasteForReview(page, `key ${KEY} mail ${MAIL}`);
    // Focus starts on Insert; Shift+Tab ×3 reaches the last highlight (the email).
    for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+Tab");
    expect(await axButtons(page)).toContain("email, will be redacted [focused]");
    await page.keyboard.press("Space");
    expect(await axButtons(page)).toContain("email, kept as is [focused]");
    for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => (window.__site?.getText() ?? "") !== "");
    expect(await page.evaluate(() => window.__site?.getText())).toBe(`key <AWS_ACCESS_KEY_1> mail ${MAIL}`);
  });

  test("Insert original on the toast swaps the sanitized paste for the original", async () => {
    const page = await context.newPage();
    await setSettings({ review: "off" });
    await page.goto(`${BASE_URL}/textarea.html?interceptor=off`);
    await page.waitForFunction(() => window.__site !== undefined);
    const inserted = await paste(page, `mail ${MAIL}`);
    expect(inserted).toBe("mail <EMAIL_1>");
    await clickByRole(page, "button", "Insert original");
    await page.waitForFunction((m) => window.__site?.getText() === `mail ${m}`, MAIL);
  });
});

test.describe("restore (FR-RH-3, FR-RH-4)", () => {
  const MAIL = "mei.kowalski@tidewater-systems.co"; // invented
  const REPLY = "Looks like <EMAIL_1> is the problem. Try rotating <EMAIL_1>.";

  async function askAndGetReply(page: Page): Promise<void> {
    await page.goto(`${BASE_URL}/textarea.html?interceptor=off`);
    await page.waitForFunction(() => window.__site !== undefined);
    expect(await paste(page, `mail ${MAIL} bounces`)).toBe("mail <EMAIL_1> bounces");
    const replies = page.getByTestId("assistant-message");
    await page.locator("#send").click();
    await expect(replies).toHaveText([REPLY]);
  }

  async function axText(page: Page): Promise<string> {
    const cdp = await page.context().newCDPSession(page);
    const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as { nodes: { name?: { value?: string } }[] };
    await cdp.detach();
    return nodes.map((n) => n.name?.value ?? "").join("\n");
  }

  test("Restore shows originals in the overlay only; Copy yields the restored answer", async () => {
    const page = await context.newPage();
    await askAndGetReply(page);
    await expect.poll(() => axButtons(page)).toContain("Restore values");
    await clickByRole(page, "button", "Restore values");
    await expect.poll(() => axText(page)).toContain(MAIL);
    // Site-owned nodes keep the placeholders; nothing restored lands in the page's DOM.
    await expect(page.getByTestId("assistant-message")).toHaveText(REPLY);
    expect(await page.evaluate(() => document.documentElement.outerHTML)).not.toContain(MAIL);
    await clickByRole(page, "button", "Copy");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
      `Looks like ${MAIL} is the problem. Try rotating ${MAIL}.`,
    );
  });

  test("after a restore, Ctrl+C inside an answer copies originals", async () => {
    const page = await context.newPage();
    await askAndGetReply(page);
    await expect.poll(() => axButtons(page)).toContain("Restore values");
    await clickByRole(page, "button", "Restore values");
    await expect.poll(() => axText(page)).toContain(MAIL);
    await page.evaluate(() => {
      const node = document.querySelector("[data-testid='assistant-message']");
      if (!node) throw new Error("no answer");
      const range = document.createRange();
      range.selectNodeContents(node);
      const sel = document.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    });
    await page.keyboard.press("ControlOrMeta+C");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(MAIL);
  });

  test("the restore button survives answer updates (focus and clicks are kept)", async () => {
    const page = await context.newPage();
    await askAndGetReply(page);
    await expect.poll(() => axButtons(page)).toContain("Restore values");
    const buttonId = async (): Promise<number | undefined> => {
      const cdp = await page.context().newCDPSession(page);
      const { root } = (await cdp.send("DOM.getDocument", { depth: 0 })) as { root: { backendNodeId: number } };
      const { nodes } = (await cdp.send("Accessibility.queryAXTree", { backendNodeId: root.backendNodeId, role: "button", accessibleName: "Restore values" })) as {
        nodes: { backendDOMNodeId?: number }[];
      };
      await cdp.detach();
      return nodes[0]?.backendDOMNodeId;
    };
    const label = async (): Promise<string | undefined> => /\d+ placeholders? in the latest answer/.exec(await axText(page))?.[0];
    const [before, labelBefore] = [await buttonId(), await label()];
    expect(labelBefore).toBeDefined();
    expect(before).toBeDefined();
    await page.evaluate((mail) => {
      const all = document.querySelectorAll("[data-testid=assistant-message]");
      all[all.length - 1]?.append(` And ${mail} too.`);
    }, "<EMAIL_2>");
    await expect.poll(label).not.toBe(labelBefore);
    expect(await buttonId()).toBe(before);
  });

  test("a different tab's conversation cannot restore these values", async () => {
    const page = await context.newPage();
    await askAndGetReply(page);
    // Same answer text injected into a fresh tab: its scope has no mappings.
    const other = await context.newPage();
    await other.goto(`${BASE_URL}/textarea.html?interceptor=off`);
    await other.evaluate((reply) => {
      const bot = document.createElement("div");
      bot.dataset.testid = "assistant-message";
      bot.textContent = reply;
      document.body.append(bot);
    }, REPLY);
    await expect.poll(() => axButtons(other)).toContain("Restore values");
    await clickByRole(other, "button", "Restore values");
    await other.waitForTimeout(500);
    expect(await axText(other)).not.toContain(MAIL);
  });
});

test.describe("popup and settings (FR-UI-4, FR-CFG-1, FR-RH-8)", () => {
  const MAIL = "mei.kowalski@tidewater-systems.co"; // invented

  async function openPopup(): Promise<Page> {
    const sw = context.serviceWorkers()[0];
    if (!sw) throw new Error("no service worker");
    const id = new URL(sw.url()).host;
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${id}/popup.html`);
    return popup;
  }

  test("turning Nearside off for a site lets the site handle pastes", async () => {
    await setSettings({ review: "off", disabledSites: ["127.0.0.1"] });
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/textarea.html?interceptor=off`);
    await page.waitForFunction(() => window.__site !== undefined);
    await page.waitForTimeout(300); // settings load
    expect(await paste(page, `mail ${MAIL}`)).toBe(`mail ${MAIL}`);
  });

  test("the popup shows today's counts and saves settings", async () => {
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/textarea.html?interceptor=off`);
    await page.waitForFunction(() => window.__site !== undefined);
    await paste(page, `mail ${MAIL}`);
    const popup = await openPopup();
    await expect(popup.locator("#today")).toContainText("1 paste scanned, 1 value redacted");
    await expect(popup.locator("#today")).not.toContainText(MAIL);
    await popup.locator("#review").selectOption("always");
    await expect(popup.locator("#status")).toHaveText("Saved.");
    const sw = context.serviceWorkers()[0];
    const stored = await sw?.evaluate(async () => {
      const api = (globalThis as unknown as { chrome: { storage: { local: { get(k: string): Promise<Record<string, unknown>> } } } }).chrome;
      return (await api.storage.local.get("settings")).settings;
    });
    expect(stored).toMatchObject({ review: "always" });
  });

  test("wipe all (two clicks) removes every saved value", async () => {
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/textarea.html?interceptor=off`);
    await page.waitForFunction(() => window.__site !== undefined);
    await paste(page, `mail ${MAIL}`);
    await page.locator("#send").click();
    await expect(page.getByTestId("assistant-message")).toHaveCount(1);

    const popup = await openPopup();
    await popup.locator("#wipe").click();
    await expect(popup.locator("#wipe")).toHaveText("Click again to wipe everything");
    await popup.locator("#wipe").click();
    await expect(popup.locator("#status")).toHaveText("All saved values wiped.");

    await page.bringToFront();
    await expect.poll(() => axButtons(page)).toContain("Restore values");
    await clickByRole(page, "button", "Restore values");
    await page.waitForTimeout(500);
    const cdp = await page.context().newCDPSession(page);
    const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as { nodes: { name?: { value?: string } }[] };
    expect(nodes.map((n) => n.name?.value ?? "").join("\n")).not.toContain(MAIL);
  });
});

test.describe("model suggestions (FR-DET-2, docs/model/ner-v1.md)", () => {
  // Needs the trained model bundled into the test build (packages/model/artifacts/ner-v1).
  const hasModel = (): boolean => existsSync(join(BUILD, "models", "ner-v1", "model.json"));
  // Invented person; the line is prose, so the gate sends it to the model.
  const LINE = "Customer Ngozi Eze called about the late refund.";

  test("a name the rules miss is suggested after insertion and redacted only when accepted", async () => {
    test.skip(!hasModel(), "train the NER model first (packages/model/train_ner.py)");
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/textarea.html?interceptor=off`);
    await page.waitForFunction(() => window.__site !== undefined);
    // Rules-first: inserted immediately, unchanged (no rule finding).
    expect(await paste(page, LINE)).toBe(LINE);
    await expect.poll(() => axButtons(page), { timeout: 15_000 }).toContain("Review");
    await clickByRole(page, "button", "Review");
    await expect.poll(() => axButtons(page)).toContain("person, will be redacted");
    await page.keyboard.press("Enter");
    await page.waitForFunction((l) => window.__site?.getText() !== l, LINE);
    expect(await page.evaluate(() => window.__site?.getText())).toBe("Customer <PERSON_1> called about the late refund.");
  });

  test("turning suggestions off skips the model pass", async () => {
    test.skip(!hasModel(), "train the NER model first (packages/model/train_ner.py)");
    await setSettings({ review: "off", suggest: false });
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/textarea.html?interceptor=off`);
    await page.waitForFunction(() => window.__site !== undefined);
    await page.waitForTimeout(300);
    expect(await paste(page, LINE)).toBe(LINE);
    await page.waitForTimeout(2000);
    expect(await axButtons(page)).not.toContain("Review");
  });
});

test.describe("Explain with Nearside side panel (FR-TB-11)", () => {
  type SessionApi = {
    chrome: { storage: { session: { set(v: object): Promise<void>; get(k: string): Promise<Record<string, unknown>> } } };
  };

  async function openPanel(): Promise<Page> {
    const sw = context.serviceWorkers()[0];
    if (!sw) throw new Error("no service worker");
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${new URL(sw.url()).host}/sidepanel.html`);
    return panel;
  }

  /** What the context-menu handler does: hand the selection over in session storage. */
  async function handOver(text: string): Promise<void> {
    await context.serviceWorkers()[0]?.evaluate(async (t) => {
      await (globalThis as unknown as SessionApi).chrome.storage.session.set({ toolboxSelection: t });
    }, text);
  }

  test("explains a handed-over selection, then deletes it from session storage", async () => {
    const panel = await openPanel();
    await handOver("0 */6 * * 1-5");
    await expect(panel.locator("#output h2")).toHaveText("Cron expression");
    await expect(panel.locator("#output")).toContainText("Next runs (UTC)");
    await expect(panel.locator("#input")).toHaveValue("0 */6 * * 1-5");
    const left = await context.serviceWorkers()[0]?.evaluate(async () => {
      return (await (globalThis as unknown as SessionApi).chrome.storage.session.get("toolboxSelection")).toolboxSelection;
    });
    expect(left).toBeUndefined();
  });

  test("renders selection text as text, never as markup", async () => {
    const panel = await openPanel();
    await handOver('<img src=x onerror="document.title=1">');
    await expect(panel.locator("#output h2")).toHaveText("Not recognised");
    await expect(panel.locator("#output img")).toHaveCount(0);
    expect(await panel.title()).toBe("Nearside Toolbox");
  });

  test("editing the input and forcing a tool re-runs the explanation", async () => {
    const panel = await openPanel();
    await panel.locator("#input").fill('{"ok": true, "n": [1, 2]}');
    await expect(panel.locator("#output h2")).toHaveText("JSON");
    await panel.locator("#tool").selectOption("regex");
    await expect(panel.locator("#output h2")).toHaveText("Regular expression");
  });
});
