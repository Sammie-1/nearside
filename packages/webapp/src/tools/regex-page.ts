// Regex page (FR-TB-3): JavaScript, PCRE2, Python (emulated) and RE2. Parse + explain + ReDoS
// check run on the main thread (cheap, bounded by pattern length); matching runs in
// regex-worker, which is terminated and recreated if a match exceeds the time limit.

import { checkRedos, explainRegex, parseRegex, REGEX_FLAVOR_NAMES } from "@nearside/toolbox";
import type { MatchResult, RegexFlavor } from "@nearside/toolbox";
import { $, debounce, installBadge, registerServiceWorker } from "./common.js";
import type { RegexRequest, RegexResponse } from "./protocol.js";

const pattern = $("pattern", HTMLInputElement);
const flags = $("flags", HTMLInputElement);
const flavorSelect = $("flavor", HTMLSelectElement);
const text = $("text", HTMLTextAreaElement);
const replacement = $("replacement", HTMLInputElement);
const replacementLabel = $("replacement-label", HTMLLabelElement);
const status = $("status", HTMLParagraphElement);
const notes = $("notes", HTMLUListElement);
const redos = $("redos", HTMLUListElement);
const highlight = $("highlight", HTMLPreElement);
const groupsTable = $("groups", HTMLTableElement);
const explain = $("explain", HTMLOListElement);
const explainNote = $("explain-note", HTMLParagraphElement);
const flavorNote = $("flavor-note", HTMLParagraphElement);
const replacedLabel = $("replaced-label", HTMLSpanElement);
const replaced = $("replaced", HTMLPreElement);

/** A match must finish within this time or the worker is killed (catastrophic backtracking). */
const MATCH_TIMEOUT_MS = 1000;
/** First use of a WebAssembly engine in a fresh worker includes compiling it. */
const LOAD_TIMEOUT_MS = 15_000;

const DEFAULT_FLAGS: Readonly<Record<RegexFlavor, string>> = { javascript: "g", pcre: "g", python: "", re2: "g" };
const REPLACEMENT_HINT: Readonly<Record<RegexFlavor, string>> = {
  javascript: "Replace with (optional, $1 and $<name> work)",
  pcre: "Replace with (optional, $1 and ${name} work)",
  python: "Replace with (optional, \\1 and \\g<name> work; replaces every match like re.sub)",
  re2: "Replace with (optional, $1 and $<name> work)",
};
const TAGLINE_NOTE: Readonly<Record<RegexFlavor, string>> = {
  javascript: "",
  pcre: "PCRE2 runs as WebAssembly in this tab.",
  python: "Python syntax is translated to the JavaScript engine; anything that cannot be translated exactly is refused.",
  re2: "RE2 (also Go's regexp syntax) runs as WebAssembly in this tab.",
};

const flavor = (): RegexFlavor => flavorSelect.value as RegexFlavor;

let worker = new Worker(new URL("./regex-worker.js", import.meta.url), { type: "module" });
/** Flavours whose engine this worker instance has already loaded. */
let loaded = new Set<RegexFlavor>();
let nextId = 1;

function match(req: Omit<RegexRequest, "id">): Promise<RegexResponse | "timeout"> {
  const id = nextId++;
  const timeout = loaded.has(req.flavor) ? MATCH_TIMEOUT_MS : LOAD_TIMEOUT_MS;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      // Runaway pattern: kill the thread and start a fresh one for the next attempt.
      worker.terminate();
      worker = new Worker(new URL("./regex-worker.js", import.meta.url), { type: "module" });
      loaded = new Set();
      resolve("timeout");
    }, timeout);
    const w = worker;
    const onMessage = (e: MessageEvent<RegexResponse>): void => {
      if (e.data.id !== id) return;
      window.clearTimeout(timer);
      w.removeEventListener("message", onMessage);
      loaded.add(req.flavor);
      resolve(e.data);
    };
    w.addEventListener("message", onMessage);
    w.postMessage({ ...req, id });
  });
}

/**
 * Explanation and ReDoS check from the JavaScript-syntax parser. For JavaScript a parse error
 * is the pattern's error; other flavours only skip the explanation when it does not apply.
 */
function renderExplanation(source: string | undefined, strict: boolean): boolean {
  explain.replaceChildren();
  redos.replaceChildren();
  explainNote.textContent = "";
  if (source === undefined || source === "") return true;
  const parsed = parseRegex(source);
  if (!parsed.ok) {
    if (strict) {
      status.className = "error";
      status.textContent = `Column ${String(parsed.offset + 1)}: ${parsed.error}`;
      return false;
    }
    explainNote.textContent = "The explanation covers patterns that are also valid JavaScript syntax; this one uses flavour-specific syntax.";
    return true;
  }
  for (const line of explainRegex(parsed.ast)) {
    const li = document.createElement("li");
    li.style.paddingLeft = `${String(line.depth * 1.25)}em`;
    const code = document.createElement("code");
    code.textContent = source.slice(line.start, line.end);
    li.append(code, ` ${line.text}`);
    explain.append(li);
  }
  if (flavor() !== "re2") {
    for (const w of checkRedos(parsed.ast)) {
      const li = document.createElement("li");
      li.className = w.severity;
      li.textContent = `${w.severity === "high" ? "ReDoS risk" : "Slow on long input"} at "${source.slice(w.start, w.end)}": ${w.message}`;
      redos.append(li);
    }
  }
  return true;
}

function renderNotes(list: readonly string[]): void {
  notes.replaceChildren();
  for (const n of list) {
    const li = document.createElement("li");
    li.textContent = n;
    notes.append(li);
  }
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
  status.textContent = `${String(r.matches.length)}${r.truncated ? "+" : ""} match${r.matches.length === 1 ? "" : "es"}${flavor() === "javascript" ? "" : ` (${REGEX_FLAVOR_NAMES[flavor()]})`}.`;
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
  const f = flavor();
  status.textContent = "";
  renderNotes([]);
  // JavaScript: our parser is the engine's grammar, so its errors are authoritative.
  if (f === "javascript" && !renderExplanation(source, true)) {
    highlight.textContent = text.value;
    groupsTable.replaceChildren();
    return;
  }
  if (source === "") {
    renderExplanation(undefined, false);
    highlight.textContent = text.value;
    groupsTable.replaceChildren();
    return;
  }
  const rep = replacement.value;
  void match({ flavor: f, source, flags: flags.value, text: text.value, ...(rep === "" ? {} : { replacement: rep }) }).then((r) => {
    if (mine !== seq) return;
    if (r === "timeout") {
      status.className = "error";
      status.textContent = `Stopped after the time limit: this pattern backtracks catastrophically on this text (see the ReDoS check).`;
      return;
    }
    if (f !== "javascript") renderExplanation(r.explainSource ?? (f === "pcre" || f === "re2" ? source : undefined), false);
    renderNotes(r.notes);
    renderMatches(r.result);
  });
});

function applyFlavor(): void {
  const f = flavor();
  flags.value = DEFAULT_FLAGS[f];
  replacementLabel.textContent = REPLACEMENT_HINT[f];
  flavorNote.textContent = TAGLINE_NOTE[f];
  run();
}

for (const el of [pattern, flags, text, replacement]) el.addEventListener("input", run);
flavorSelect.addEventListener("change", applyFlavor);
installBadge(text, $("badge", HTMLParagraphElement));
registerServiceWorker();
