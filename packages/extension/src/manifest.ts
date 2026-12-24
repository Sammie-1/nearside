// MV3 manifest, generated from the adapters so host permissions, content-script matches and
// adapters can never drift apart. NFR-9: host permissions for supported AI domains only, no
// <all_urls>. NFR-8: no remote code (CSP allows only packaged scripts and WASM).

import type { SiteAdapter } from "@nearside/adapters";

export const EXTENSION_VERSION = "0.1.0";

export interface ManifestOptions {
  /** Harness build: adds loopback origins for the mock AI sites. Never for a release. */
  readonly test?: boolean;
}

export function hostPatterns(adapters: readonly SiteAdapter[], options: ManifestOptions = {}): string[] {
  const patterns = new Set<string>();
  for (const a of adapters) {
    for (const h of a.hosts) {
      const loopback = h === "127.0.0.1" || h === "localhost";
      if (loopback && !options.test) throw new Error("loopback adapters are for test builds only");
      patterns.add(`${loopback ? "http" : "https"}://${h}/*`);
    }
  }
  return [...patterns].sort();
}

export const ICON_SIZES = [16, 32, 48, 128] as const;
const ICONS = Object.fromEntries(ICON_SIZES.map((s) => [s, `icon-${String(s)}.png`]));

export function buildManifest(adapters: readonly SiteAdapter[], options: ManifestOptions = {}): Record<string, unknown> {
  const hosts = hostPatterns(adapters, options);
  return {
    manifest_version: 3,
    name: options.test ? "Nearside (test build)" : "Nearside",
    version: EXTENSION_VERSION,
    description: "Redacts secrets and personal data from what you paste into AI chats, and restores them locally.",
    minimum_chrome_version: "120",
    // contextMenus + sidePanel: "Explain with Nearside" on a selection (FR-TB-11). Neither
    // grants page access; the menu passes only the selected text the user chose to send.
    permissions: ["offscreen", "storage", "alarms", "contextMenus", "sidePanel"],
    host_permissions: hosts,
    background: { service_worker: "sw.js", type: "module" },
    action: { default_popup: "popup.html", default_title: "Nearside", default_icon: ICONS },
    icons: ICONS,
    side_panel: { default_path: "sidepanel.html" },
    content_scripts: [{ matches: hosts, js: ["content.js"], run_at: "document_start", all_frames: false }],
    // Cross-origin isolation for the offscreen document's WASM threads (M0 spike).
    cross_origin_embedder_policy: { value: "require-corp" },
    cross_origin_opener_policy: { value: "same-origin" },
    content_security_policy: { extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" },
  };
}
