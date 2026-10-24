// Toolbar popup (FR-UI-4, FR-CFG-1, FR-RH-8): on/off globally and for the current site,
// today's local counts, settings, and wipe-all. Reads and writes chrome.storage.local
// directly; the wipe goes through the service worker, which accepts it only from this page.

import { adapterFor } from "@nearside/adapters";
import { ADAPTERS } from "./adapters.js";
import { localDay, parseSettings, TTL_CHOICES_HOURS } from "./settings.js";
import type { DailyStats, Settings } from "./settings.js";

function $<T extends HTMLElement>(id: string, type: new () => T): T {
  const e = document.getElementById(id);
  if (!(e instanceof type)) throw new Error(`popup: missing #${id}`);
  return e;
}

const enabled = $("enabled", HTMLInputElement);
const siteOn = $("site-on", HTMLInputElement);
const review = $("review", HTMLSelectElement);
const failMode = $("failMode", HTMLSelectElement);
const allowBypass = $("allowBypass", HTMLInputElement);
const suggest = $("suggest", HTMLInputElement);
const ttl = $("ttl", HTMLSelectElement);
const wipe = $("wipe", HTMLButtonElement);
const status = $("status", HTMLSpanElement);

const ttlLabel = (h: number): string => (h < 24 ? `${String(h)} hour${h === 1 ? "" : "s"}` : `${String(h / 24)} day${h === 24 ? "" : "s"}`);
for (const h of TTL_CHOICES_HOURS) ttl.append(new Option(ttlLabel(h), String(h)));

let settings: Settings;
let site: string | undefined;

async function save(patch: Partial<Settings>): Promise<void> {
  settings = parseSettings({ ...settings, ...patch });
  await chrome.storage.local.set({ settings });
  status.textContent = "Saved.";
}

function render(): void {
  enabled.checked = settings.enabled;
  review.value = settings.review;
  failMode.value = settings.failMode;
  allowBypass.checked = settings.allowBypass;
  suggest.checked = settings.suggest;
  ttl.value = String(settings.vaultTtlHours);
  if (site !== undefined) siteOn.checked = !settings.disabledSites.includes(site);
  siteOn.disabled = !settings.enabled;
}

function renderStats(raw: unknown): void {
  const s = raw as Partial<DailyStats> | undefined;
  if (s?.day !== localDay() || !s.pastes) return;
  const top = Object.entries(s.byType ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([t, n]) => `${t.toLowerCase().replace(/_/g, " ")} ${String(n)}`)
    .join(", ");
  $("today", HTMLParagraphElement).textContent = `${String(s.pastes)} paste${s.pastes === 1 ? "" : "s"} scanned, ${String(s.redacted ?? 0)} value${s.redacted === 1 ? "" : "s"} redacted${top ? ` (${top})` : ""}.`;
}

async function init(): Promise<void> {
  const stored = await chrome.storage.local.get(["settings", "stats"]);
  settings = parseSettings(stored.settings);
  renderStats(stored.stats);
  // tabs.query exposes the URL only for hosts we have permission for: exactly our sites.
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  site = tab?.url ? adapterFor(tab.url, ADAPTERS)?.site : undefined;
  if (site === undefined) {
    $("site-none", HTMLParagraphElement).hidden = false;
  } else {
    $("site-row", HTMLLabelElement).hidden = false;
    $("site-name", HTMLSpanElement).textContent = `Protect ${site}`;
  }
  render();

  enabled.addEventListener("change", () => {
    void save({ enabled: enabled.checked }).then(render);
  });
  siteOn.addEventListener("change", () => {
    if (site === undefined) return;
    const others = settings.disabledSites.filter((s) => s !== site);
    void save({ disabledSites: siteOn.checked ? others : [...others, site] });
  });
  review.addEventListener("change", () => {
    void save({ review: review.value as Settings["review"] });
  });
  failMode.addEventListener("change", () => {
    void save({ failMode: failMode.value as Settings["failMode"] });
  });
  allowBypass.addEventListener("change", () => {
    void save({ allowBypass: allowBypass.checked });
  });
  suggest.addEventListener("change", () => {
    void save({ suggest: suggest.checked });
  });
  ttl.addEventListener("change", () => {
    void save({ vaultTtlHours: Number(ttl.value) });
  });

  // Two-step confirm: wiping cannot be undone and stops every restore.
  let armed = false;
  wipe.addEventListener("click", () => {
    if (!armed) {
      armed = true;
      wipe.textContent = "Click again to wipe everything";
      status.textContent = "Restoring past answers will no longer be possible.";
      return;
    }
    wipe.disabled = true;
    chrome.runtime.sendMessage({ kind: "wipe-all" }).then(
      (r: unknown) => {
        const ok = typeof r === "object" && r !== null && (r as { ok?: unknown }).ok === true;
        status.textContent = ok ? "All saved values wiped." : "Wipe failed.";
        wipe.textContent = "Wipe all saved values";
        wipe.disabled = false;
        armed = false;
      },
      () => {
        status.textContent = "Wipe failed.";
        wipe.disabled = false;
      },
    );
  });
}

void init();
