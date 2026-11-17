// Shared helpers for Toolbox pages: element lookup, debounce, the tools-worker client and the
// Redact badge (FR-TB-6: sensitive values are badged and "Copy sanitized" is offered).

import type { Detection, ToolsRequest, ToolsResponse } from "./protocol.js";

export function $<T extends HTMLElement>(id: string, type: new () => T): T {
  const e = document.getElementById(id);
  if (!(e instanceof type)) throw new Error(`missing #${id}`);
  return e;
}

/** FR-TB-2: deterministic output updates as the user types, debounced at 50 ms. */
export const DEBOUNCE_MS = 50;

export function debounce(fn: () => void, ms = DEBOUNCE_MS): () => void {
  let t: number | undefined;
  return () => {
    window.clearTimeout(t);
    t = window.setTimeout(fn, ms);
  };
}

type Req = ToolsRequest extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never;

const worker = new Worker(new URL("./tools-worker.js", import.meta.url), { type: "module" });
const waiting = new Map<number, (r: ToolsResponse) => void>();
let nextId = 1;
worker.onmessage = (e: MessageEvent<ToolsResponse>) => {
  waiting.get(e.data.id)?.(e.data);
  waiting.delete(e.data.id);
};

export function ask(req: Req): Promise<ToolsResponse> {
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    worker.postMessage({ ...req, id });
  });
}

const LABELS: Readonly<Record<string, readonly [string, string]>> = {
  API_KEY: ["API key", "API keys"],
  AWS_ACCESS_KEY: ["AWS access key", "AWS access keys"],
  AWS_SECRET_KEY: ["AWS secret key", "AWS secret keys"],
  EMAIL: ["email", "emails"],
  JWT: ["JWT", "JWTs"],
  PASSWORD: ["password", "passwords"],
  BEARER_TOKEN: ["bearer token", "bearer tokens"],
  PRIVATE_KEY: ["private key", "private keys"],
  IP_ADDRESS: ["IP address", "IP addresses"],
};

export function describeCounts(counts: Readonly<Record<string, number>>): string {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([t, n]) => {
      const l = LABELS[t];
      const word = l ? (n === 1 ? l[0] : l[1]) : `${t.toLowerCase().replace(/_/g, " ")}${n === 1 ? "" : "s"}`;
      return `${String(n)} ${word}`;
    })
    .join(", ");
}

/**
 * Wires a Redact badge to an input: after each (debounced) change the tools worker scans the
 * text; the badge lists what was found and offers "Copy sanitized".
 */
export function installBadge(input: HTMLTextAreaElement | HTMLInputElement, badge: HTMLElement, note?: (d: Detection) => string): () => void {
  let latest: Detection | undefined;
  const text = document.createElement("span");
  const copy = document.createElement("button");
  copy.type = "button";
  copy.textContent = "Copy sanitized";
  copy.addEventListener("click", () => {
    if (!latest) return;
    navigator.clipboard.writeText(latest.sanitized).then(
      () => {
        copy.textContent = "Copied";
      },
      () => {
        copy.textContent = "Copy failed";
      },
    );
  });
  badge.replaceChildren(text, copy);
  badge.hidden = true;
  badge.setAttribute("role", "status");
  let seq = 0;
  const run = debounce(() => {
    const mine = ++seq;
    void ask({ kind: "detect", text: input.value }).then((r) => {
      if (mine !== seq || r.kind !== "detect") return;
      latest = r.result;
      const found = describeCounts(r.result.counts);
      badge.hidden = found === "";
      text.textContent = found === "" ? "" : `Sensitive: ${found}. ${note?.(r.result) ?? "Nearside would redact these before you paste this anywhere."} `;
      copy.textContent = "Copy sanitized";
    });
  }, 150);
  input.addEventListener("input", run);
  return run;
}

/** Offline support shared by every page (FR-WEB-1, FR-TB-1). */
export function registerServiceWorker(): void {
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js").catch(() => undefined);
  }
}
