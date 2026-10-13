// Extension-owned notices in a closed shadow root (CLAUDE.md: our UI never lives in
// site-owned nodes). Minimal until the FR-UI-1 toast lands: a status line that announces
// blocked or partial pastes to screen readers (FR-UI-6). Never shows paste content.

const AUTO_HIDE_MS = 4000;

let root: ShadowRoot | undefined;
let line: HTMLDivElement | undefined;
let timer: number | undefined;

function ensure(): HTMLDivElement {
  if (root && line?.isConnected) return line;
  const host = document.createElement("nearside-notice");
  host.style.cssText = "all:initial;position:fixed;z-index:2147483647;right:16px;bottom:16px;";
  root = host.attachShadow({ mode: "closed" });
  line = document.createElement("div");
  line.setAttribute("role", "status");
  line.setAttribute("aria-live", "polite");
  line.style.cssText =
    "font:13px/1.4 system-ui,sans-serif;color:#fff;background:#1f2937;border-radius:8px;" +
    "padding:8px 12px;max-width:360px;box-shadow:0 4px 12px rgba(0,0,0,.25);display:none;";
  root.append(line);
  document.documentElement.append(host);
  return line;
}

export function showNotice(message: string, tone: "info" | "warn" | "error" = "info"): void {
  const el = ensure();
  el.textContent = message;
  el.style.background = tone === "error" ? "#991b1b" : tone === "warn" ? "#92400e" : "#1f2937";
  el.style.display = "block";
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    el.style.display = "none";
  }, AUTO_HIDE_MS);
}
