// Service worker (background): message routing, offscreen-document lifecycle, vault scopes
// per tab, TTL alarms. Holds no paste text beyond relaying it (NFR-7, NFR-10).

import { adapterFor, conversationId, isTabScope, scopeFor } from "@nearside/adapters";
import { ADAPTERS } from "./adapters.js";
import { isAdminRequest, parseContentRequest, SELECTION_KEY } from "./protocol.js";
import { addToStats, localDay, parseSettings } from "./settings.js";
import type {
  EngineRequest,
  EngineResponse,
  OffscreenEnvelope,
  OriginalsResponse,
  ScanResponse,
  SuggestResponse,
  WarmResponse,
} from "./protocol.js";

const OFFSCREEN_URL = "offscreen.html";
const PURGE_ALARM = "vault-purge";

let creating: Promise<void> | undefined;

async function ensureOffscreen(): Promise<void> {
  const contexts = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] });
  if (contexts.length > 0) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: [chrome.offscreen.Reason.WORKERS],
      justification: "Run the detection engine and encrypted vault in a worker, off the AI site's main thread.",
    })
    .finally(() => {
      creating = undefined;
    });
  await creating;
}

async function engine(request: EngineRequest): Promise<EngineResponse> {
  await ensureOffscreen();
  const envelope: OffscreenEnvelope = { target: "offscreen", request };
  const r: unknown = await chrome.runtime.sendMessage(envelope);
  return typeof r === "object" && r !== null && "ok" in r ? (r as EngineResponse) : { ok: false };
}

// ── Tab-session scopes (PRD open question 6) ────────────────────────────────────────────
// chrome.storage.session survives service-worker restarts and is cleared with the browser.

interface TabState {
  /** Increments each time the tab shows a new chat without a conversation ID. */
  readonly epoch: number;
  readonly url: string;
}

const tabKey = (tabId: number): string => `tab:${String(tabId)}`;

async function tabState(tabId: number): Promise<TabState | undefined> {
  const key = tabKey(tabId);
  const v = (await chrome.storage.session.get(key))[key] as TabState | undefined;
  return v;
}

async function scopeForTab(tabId: number, url: string): Promise<string | undefined> {
  const adapter = adapterFor(url, ADAPTERS);
  if (!adapter) return undefined;
  const state = (await tabState(tabId)) ?? { epoch: 1, url };
  if (state.url !== url) await chrome.storage.session.set({ [tabKey(tabId)]: { ...state, url } });
  return scopeFor(url, adapter, { tabId, epoch: state.epoch });
}

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url === undefined) return;
  const url = change.url;
  void (async () => {
    const adapter = adapterFor(url, ADAPTERS);
    const prev = await tabState(tabId);
    if (!adapter || prev?.url === url) return;
    let epoch = prev?.epoch ?? 1;
    const sameSite = prev !== undefined && adapterFor(prev.url, ADAPTERS)?.site === adapter.site;
    const hadId = sameSite && conversationId(prev.url, adapter) !== undefined;
    const hasId = conversationId(url, adapter) !== undefined;
    if (sameSite && !hadId && hasId) {
      // A new chat just got its ID: carry the tab-session mappings over. The vault refuses
      // if the conversation already has a record.
      const from = scopeFor(prev.url, adapter, { tabId, epoch });
      if (isTabScope(from)) await engine({ kind: "rekey", from, to: scopeFor(url, adapter, { tabId, epoch }) });
    }
    // Any move to a page without an ID is a new chat: fresh tab-session scope.
    if (prev !== undefined && !hasId) epoch++;
    await chrome.storage.session.set({ [tabKey(tabId)]: { epoch, url } satisfies TabState });
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void chrome.storage.session.remove(tabKey(tabId));
});

// ── Content-script requests ─────────────────────────────────────────────────────────────

type ContentResponse = ScanResponse | WarmResponse | OriginalsResponse | SuggestResponse;

async function onContent(message: unknown, sender: chrome.runtime.MessageSender): Promise<ContentResponse> {
  const req = parseContentRequest(message);
  // Only our own content scripts in a top-level frame of a supported site.
  if (!req || sender.id !== chrome.runtime.id || sender.tab?.id === undefined || sender.frameId !== 0 || !sender.url) {
    return { ok: false, reason: "bad-request" };
  }
  if (req.kind === "warm") {
    // Resolves once the worker has compiled the rules and opened the vault.
    const r = await engine({ kind: "ping" });
    return { ready: r.ok };
  }
  if (req.kind === "suggest") {
    // No vault access: the model only proposes spans; accepting them goes through "scan".
    if (adapterFor(sender.url, ADAPTERS) === undefined) return { ok: false };
    const r = await engine({ kind: "suggest", text: req.text });
    return r.ok && r.kind === "suggest"
      ? { ok: true, available: r.available, suggestions: r.suggestions, modelMs: r.modelMs }
      : { ok: false };
  }
  const scope = await scopeForTab(sender.tab.id, sender.url);
  if (scope === undefined) return { ok: false, reason: "unsupported-site" };
  if (req.kind === "originals") {
    // The scope comes from the browser-verified sender URL: a tab can only read its own
    // conversation's mappings, whatever the message claims.
    const r = await engine({ kind: "originals", scope });
    return r.ok && r.kind === "originals" ? { ok: true, entries: r.entries } : { ok: false };
  }
  const r = await engine({ kind: "scan", scope, text: req.text, ...(req.extra ? { extra: req.extra } : {}) });
  if (!r.ok || r.kind !== "scan") return { ok: false, reason: "engine-error" };
  if (req.extra === undefined) recordStats(r.findings.filter((f) => f.action === "redact").map((f) => f.type));
  return { ok: true, sanitized: r.sanitized, findings: r.findings, timings: { engineMs: r.engineMs } };
}

// ── Local counters for the popup (FR-UI-4): types only, serialised writes ───────────────

let statsChain: Promise<void> = Promise.resolve();
function recordStats(types: readonly string[]): void {
  statsChain = statsChain
    .then(async () => {
      const { stats } = await chrome.storage.local.get("stats");
      await chrome.storage.local.set({ stats: addToStats(stats, localDay(), types) });
    })
    .catch(() => undefined);
}

// ── Settings → engine (vault TTL, FR-RH-8) ──────────────────────────────────────────────

async function applySettings(): Promise<void> {
  const { settings } = await chrome.storage.local.get("settings");
  await engine({ kind: "config", ttlMs: parseSettings(settings).vaultTtlHours * 3_600_000 });
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "settings" in changes) void applySettings();
});

const POPUP_URL = chrome.runtime.getURL("popup.html");

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (r: ContentResponse | { ok: boolean }) => void) => {
  if (typeof message === "object" && message !== null && (message as { target?: unknown }).target === "offscreen") {
    return false; // for the offscreen document
  }
  if (isAdminRequest(message)) {
    // Only the extension's own popup page (toolbar or opened in a tab). Content scripts always
    // report the web page's URL, and pages cannot load non-web-accessible extension pages.
    if (sender.id !== chrome.runtime.id || sender.url !== POPUP_URL) {
      sendResponse({ ok: false });
      return false;
    }
    engine({ kind: "wipe" }).then(
      (r) => {
        sendResponse({ ok: r.ok });
      },
      () => {
        sendResponse({ ok: false });
      },
    );
    return true;
  }
  onContent(message, sender).then(sendResponse, () => {
    sendResponse({ ok: false, reason: "engine-error" });
  });
  return true;
});

// ── Vault TTL (FR-RH-8) ─────────────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  void chrome.alarms.create(PURGE_ALARM, { periodInMinutes: 15 });
  void applySettings();
});
chrome.runtime.onStartup.addListener(() => {
  void chrome.alarms.create(PURGE_ALARM, { periodInMinutes: 15 });
  void applySettings().then(() => engine({ kind: "purge" }));
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === PURGE_ALARM) void engine({ kind: "purge" });
});

// ── "Explain with Nearside" (FR-TB-11) ──────────────────────────────────────────────────

const EXPLAIN_MENU = "nearside-explain";
/** Same cap as the side panel's input. */
const MAX_SELECTION = 200_000;

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: EXPLAIN_MENU, title: "Explain with Nearside", contexts: ["selection"] });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== EXPLAIN_MENU || !info.selectionText || tab?.windowId === undefined) return;
  // sidePanel.open needs the user gesture, so it must run before any await.
  void chrome.sidePanel.open({ windowId: tab.windowId });
  void chrome.storage.session.set({ [SELECTION_KEY]: info.selectionText.slice(0, MAX_SELECTION) });
});
