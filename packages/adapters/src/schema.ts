// Site adapter schema (FR-INT-7, PRD Appendix C). Adapters are data, never code (NFR-8):
// selectors, the insert method and a conversation-ID pattern, so a site DOM change ships as
// a config update. Pure and DOM-free; CSS selectors are checked for shape only here and
// against the DOM by the content script's health check.

import { findRe2Issues } from "@nearside/engine";

export const ADAPTER_SCHEMA = 1;

/**
 * Editor-compatible insert strategies measured in the M0 harness (FR-INT-3). "auto" picks
 * setRangeText for textarea/input and synthetic-paste for contenteditable editors (generic
 * handling, FR-INT-10).
 */
export const INSERT_METHODS = ["execCommand", "synthetic-paste", "setRangeText", "beforeinput", "auto"] as const;
export type InsertMethod = (typeof INSERT_METHODS)[number];

export interface SiteAdapter {
  readonly schema: typeof ADAPTER_SCHEMA;
  /** Scope prefix and display name, e.g. "claude.ai". */
  readonly site: string;
  readonly version: number;
  /** Exact hostnames this adapter applies to. Must match the manifest host permissions. */
  readonly hosts: readonly string[];
  /**
   * Date (YYYY-MM-DD) the selectors were last confirmed on the live site, or null while
   * they are unconfirmed (PRD Appendix C: "must be confirmed during Milestone 1").
   */
  readonly verified: string | null;
  readonly input: { readonly selector: string; readonly insert: InsertMethod };
  /** RE2-subset pattern over the URL path; group 1 is the conversation ID. */
  readonly conversationId: { readonly from: "url-path"; readonly pattern: string };
  readonly responses: { readonly container: string; readonly copyButton?: string };
  readonly health: { readonly mustExist: readonly string[] };
}

const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$|^127\.0\.0\.1$|^localhost$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isSelector = (x: unknown): x is string => typeof x === "string" && x.trim() !== "" && x.length <= 500 && !/[<{}]/.test(x);

/** Problems with an adapter, empty when valid. */
export function validateAdapter(x: unknown): string[] {
  const p: string[] = [];
  if (!isObject(x)) return ["adapter must be an object"];
  if (x.schema !== ADAPTER_SCHEMA) p.push("unknown schema");
  if (typeof x.site !== "string" || !HOST.test(x.site)) p.push("site must be a hostname");
  if (typeof x.version !== "number" || !Number.isInteger(x.version) || x.version < 1) p.push("version must be a positive integer");
  if (!Array.isArray(x.hosts) || x.hosts.length === 0 || !x.hosts.every((h) => typeof h === "string" && HOST.test(h))) {
    p.push("hosts must be a non-empty list of lower-case hostnames");
  }
  if (!(x.verified === null || (typeof x.verified === "string" && DATE.test(x.verified)))) p.push("verified must be YYYY-MM-DD or null");

  const input = x.input;
  if (!isObject(input) || !isSelector(input.selector)) p.push("input.selector must be a CSS selector");
  else if (!(INSERT_METHODS as readonly unknown[]).includes(input.insert)) p.push("input.insert is not a known method");

  const conv = x.conversationId;
  if (!isObject(conv) || conv.from !== "url-path" || typeof conv.pattern !== "string") {
    p.push("conversationId must be { from: 'url-path', pattern }");
  } else {
    for (const issue of findRe2Issues(conv.pattern)) p.push(`conversationId.pattern: ${issue.message}`);
    try {
      const groups = new RegExp(`${conv.pattern}|`).exec("")?.length ?? 0;
      if (groups < 2) p.push("conversationId.pattern needs a capture group");
    } catch {
      p.push("conversationId.pattern does not compile");
    }
  }

  const responses = x.responses;
  if (!isObject(responses) || !isSelector(responses.container)) p.push("responses.container must be a CSS selector");
  else if (responses.copyButton !== undefined && !isSelector(responses.copyButton)) p.push("responses.copyButton must be a CSS selector");

  const health = x.health;
  if (!isObject(health) || !Array.isArray(health.mustExist) || !health.mustExist.every(isSelector)) {
    p.push("health.mustExist must be a list of CSS selectors");
  }
  return p;
}

export function assertAdapter(x: unknown): SiteAdapter {
  const problems = validateAdapter(x);
  if (problems.length > 0) throw new Error(`invalid site adapter: ${problems.join("; ")}`);
  return x as SiteAdapter;
}
