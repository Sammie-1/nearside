// URL → adapter → vault scope (FR-RH-2; PRD open question 6). Callers pass a URL the browser
// vouches for (sender.url / tab.url in the service worker), never one a page supplied.

import type { SiteAdapter } from "./schema.js";

// Scheme, host, optional port, path. No URL global: the package is DOM-free.
const URL_PARTS = /^(https?):\/\/([^/?#:@]+)(?::(\d+))?([^?#]*)/i;

export interface UrlParts {
  readonly scheme: string;
  readonly host: string;
  readonly path: string;
}

export function urlParts(url: string): UrlParts | undefined {
  const m = URL_PARTS.exec(url);
  if (!m) return undefined;
  return { scheme: (m[1] ?? "").toLowerCase(), host: (m[2] ?? "").toLowerCase(), path: m[4] === "" ? "/" : (m[4] ?? "/") };
}

/** Adapter for a page URL. HTTPS only, except loopback hosts used by the test harness. */
export function adapterFor(url: string, adapters: readonly SiteAdapter[]): SiteAdapter | undefined {
  const u = urlParts(url);
  if (!u) return undefined;
  const loopback = u.host === "127.0.0.1" || u.host === "localhost";
  if (u.scheme !== "https" && !loopback) return undefined;
  return adapters.find((a) => a.hosts.includes(u.host));
}

/** Conversation ID from the URL path, or undefined for a new chat without one. */
export function conversationId(url: string, adapter: SiteAdapter): string | undefined {
  const u = urlParts(url);
  if (!u) return undefined;
  const id = new RegExp(adapter.conversationId.pattern).exec(u.path)?.[1];
  return id === undefined || id === "" ? undefined : id;
}

export interface TabSession {
  readonly tabId: number;
  /** Increments on each top-level navigation without a conversation ID. */
  readonly epoch: number;
}

/**
 * Vault scope: `site:conversationId`, or `site:tab-<id>-<epoch>` until the URL gains an ID
 * (then the vault re-keys it, PRD open question 6).
 */
export function scopeFor(url: string, adapter: SiteAdapter, session: TabSession): string {
  const id = conversationId(url, adapter);
  return id !== undefined
    ? `${adapter.site}:${id}`
    : `${adapter.site}:tab-${String(session.tabId)}-${String(session.epoch)}`;
}

/** True for tab-session scopes, which may be re-keyed to a conversation scope. */
export function isTabScope(scope: string): boolean {
  return /:tab-\d+-\d+$/.test(scope);
}

/** The site part of a scope, used to stop one site's content script reading another's vault. */
export function siteOfScope(scope: string): string {
  const i = scope.indexOf(":");
  return i < 0 ? scope : scope.slice(0, i);
}
