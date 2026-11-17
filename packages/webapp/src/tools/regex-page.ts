// Regex page: parse + explain + ReDoS check on the main thread (cheap, bounded by pattern
// length); matching in regex-worker, terminated and recreated if it exceeds the time limit.

import { checkRedos, explainRegex, parseRegex } from "@nearside/toolbox";
import type { MatchResult } from "@nearside/toolbox";
import { $, debounce, installBadge, registerServiceWorker } from "./common.js";
import type { RegexRequest, RegexResponse } from "./protocol.js";

const pattern = $("pattern", HTMLInputElement);
const flags = $("flags", HTMLInputElement);
const text = $("text", HTMLTextAreaElement);
const replacement = $("replacement", HTMLInputElement);
const status = $("status", HTMLParagraphElement);
const redos = $("redos", HTMLUListElement);
const highlight = $("highlight", HTMLPreElement);
const groupsTable = $("groups", HTMLTableElement);
const explain = $("explain", HTMLOListElement);
const replacedLabel = $("replaced-label", HTMLSpanElement);
const replaced = $("replaced", HTMLPreElement);

/** A match must finish within this time or the worker is killed (catastrophic backtracking). */
const MATCH_TIMEOUT_MS = 1000;

let worker = new Worker(new URL("./regex-worker.js", import.meta.url), { type: "module" });
let nextId = 1;

function match(req: Omit<RegexRequest, "id">): Promise<MatchResult | "timeout"> {
  const id = nextId++;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      // Runaway pattern: kill the thread and start a fresh one for the next attempt.
      worker.terminate();
      worker = new Worker(new URL("./regex-worker.js", import.meta.url), { type: "module" });
      resolve("timeout");
    }, MATCH_TIMEOUT_MS);
    const w = worker;
    const onMessage = (e: MessageEvent<RegexResponse>): void => {
      if (e.data.id !== id) return;
      window.clearTimeout(timer);
      w.removeEventListener("message", onMessage);
      resolve(e.data.result);
    };
    w.addEventListener("message", onMessage);
    w.postMessage({ ...req, id });
  });
}

function renderExplanation(source: string): boolean {
  explain.replaceChildren();
  redos.replaceChildren();
  if (source === "") return true;
  const parsed = parseRegex(source);
  if (!parsed.ok) {
    status.className = "error";
    status.textContent = `Column ${String(parsed.offset + 1)}: ${parsed.error}`;
    return false;
  }
  for (const line of explainRegex(parsed.ast)) {
    const li = document.createElement("li");
    li.style.paddingLeft = `${String(line.depth * 1.25)}em`;
    const code = document.createElement("code");
    code.textContent = source.slice(line.start, line.end);
    li.append(code, ` ${line.text}`);
    explain.append(li);
  }
  for (const w of checkRedos(parsed.ast)) {
    const li = document.createElement("li");
    li.className = w.severity;
    li.textContent = `${w.severity === "high" ? "ReDoS risk" : "Slow on long input"} at "${source.slice(w.start, w.end)}": ${w.message}`;
    redos.append(li);
  }
  return true;
}

function renderMatches(r: MatchResult): void {
  highlight.replaceChildren();
  groupsTable.replaceChildren();
  replaced.hidden = replacedLabel.hidden = true;
  if (!r.ok) {
    status.className = "error";
    status.textContent = r.error;
    return;
  }
  const t = text.value;
  let pos = 0;
  for (const m of r.matches) {
    if (m.end === m.index) continue; // empty matches are listed in the table only
    highlight.append(t.slice(pos, m.index));
    const mark = document.createElement("mark");
    mark.textContent = t.slice(m.index, m.end);
    highlight.append(mark);
    pos = m.end;
  }
  highlight.append(t.slice(pos));
  status.className = "muted";
  status.textContent = `${String(r.matches.length)}${r.truncated ? "+" : ""} match${r.matches.length === 1 ? "" : "es"}.`;
  if (r.matches.length > 0) {
    const head = groupsTable.createTHead().insertRow();
    const first = r.matches[0];
    const names = Object.keys(first?.named ?? {});
    for (const h of ["#", "Match", ...(first?.groups.map((_, k) => `Group ${String(k + 1)}`) ?? [])]) head.insertCell().textContent = h;
    const body = groupsTable.createTBody();
    r.matches.slice(0, 50).forEach((m, k) => {
      const row = body.insertRow();
      row.insertCell().textContent = String(k + 1);
      row.insertCell().textContent = m.text;
      for (const g of m.groups) row.insertCell().textContent = g ?? "—";
    });
    if (names.length > 0) groupsTable.caption ??= groupsTable.createCaption();
    if (groupsTable.caption) groupsTable.caption.textContent = names.length ? `Named groups: ${names.join(", ")}` : "";
  }
  if (r.replaced !== undefined) {
    replaced.textContent = r.replaced;
    replaced.hidden = replacedLabel.hidden = false;
  }
}

let seq = 0;
const run = debounce(() => {
  const mine = ++seq;
  const source = pattern.value;
  status.textContent = "";
  if (!renderExplanation(source) || source === "") {
    highlight.textContent = text.value;
    groupsTable.replaceChildren();
    return;
  }
  const rep = replacement.value;
  void match({ source, flags: flags.value, text: text.value, ...(rep === "" ? {} : { replacement: rep }) }).then((r) => {
    if (mine !== seq) return;
    if (r === "timeout") {
      status.className = "error";
      status.textContent = `Stopped after ${String(MATCH_TIMEOUT_MS / 1000)} s: this pattern backtracks catastrophically on this text (see the ReDoS check).`;
      return;
    }
    renderMatches(r);
  });
});

for (const el of [pattern, flags, text, replacement]) el.addEventListener("input", run);
installBadge(text, $("badge", HTMLParagraphElement));
registerServiceWorker();
