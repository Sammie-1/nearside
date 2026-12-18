// SQL page (FR-TB-10): format, explain step by step and flag risks as you type. Parsing runs
// in sql-worker with only the chosen dialect loaded. Literal values (emails, IDs, keys) get the
// Redact badge (FR-TB-6).

import { SQL_DIALECT_NAMES } from "@nearside/toolbox";
import type { SqlDialect } from "@nearside/toolbox";
import { $, debounce, installBadge, registerServiceWorker } from "./common.js";
import type { SqlRequest, SqlResponse } from "./protocol.js";

const input = $("input", HTMLTextAreaElement);
const dialectSelect = $("dialect", HTMLSelectElement);
const status = $("status", HTMLParagraphElement);
const risks = $("risks", HTMLUListElement);
const explanation = $("explanation", HTMLDivElement);
const output = $("output", HTMLPreElement);
const copy = $("copy", HTMLButtonElement);

const worker = new Worker(new URL("./sql-worker.js", import.meta.url), { type: "module" });
let seq = 0;
let formatted = "";

function lineOffset(text: string, line: number, column: number): number {
  let offset = 0;
  for (let l = 1; l < line; l++) {
    const nl = text.indexOf("\n", offset);
    if (nl === -1) return text.length;
    offset = nl + 1;
  }
  return Math.min(text.length, offset + Math.max(0, column - 1));
}

function render(r: SqlResponse): void {
  if (r.id !== seq) return; // a newer request is on its way
  risks.replaceChildren();
  explanation.replaceChildren();
  if ("failed" in r) {
    status.className = "error";
    status.textContent = "Could not analyse this SQL.";
    return;
  }
  formatted = r.formatted;
  output.textContent = formatted;
  copy.disabled = formatted === "";
  const auto = dialectSelect.value === "auto" ? " (detected)" : "";
  if (!r.parse.ok) {
    status.className = "error";
    const where = r.parse.line !== undefined ? `Line ${String(r.parse.line)}, column ${String(r.parse.column ?? 1)}: ` : "";
    status.textContent = `${where}${r.parse.error} (${SQL_DIALECT_NAMES[r.dialect]}${auto})`;
    if (r.parse.line !== undefined) {
      const at = lineOffset(input.value, r.parse.line, r.parse.column ?? 1);
      input.setSelectionRange(at, Math.min(at + 1, input.value.length));
    }
    return;
  }
  const n = r.parse.statements.length;
  status.className = "muted";
  status.textContent = `${SQL_DIALECT_NAMES[r.dialect]}${auto}: ${String(n)} statement${n === 1 ? "" : "s"}.`;

  // Risk flags first: they come from rules, never a model (FR-TB-10).
  const all = r.parse.statements.flatMap((s) => s.risks);
  const order = { high: 0, medium: 1, info: 2 } as const;
  for (const risk of [...all].sort((a, b) => order[a.severity] - order[b.severity])) {
    const li = document.createElement("li");
    li.className = risk.severity === "high" ? "high" : "";
    li.textContent = `${risk.severity === "high" ? "Risk" : risk.severity === "medium" ? "Check" : "Note"}: ${risk.message}`;
    risks.append(li);
  }

  r.parse.statements.forEach((s, i) => {
    const h = document.createElement("h2");
    h.textContent = n > 1 ? `Statement ${String(i + 1)}: ${s.kind.toUpperCase()}` : s.kind.toUpperCase();
    const ol = document.createElement("ol");
    for (const line of s.lines) {
      const li = document.createElement("li");
      li.textContent = line;
      ol.append(li);
    }
    explanation.append(h, ol);
  });
}

worker.onmessage = (e: MessageEvent<SqlResponse>) => {
  render(e.data);
};

const run = debounce(() => {
  const sql = input.value;
  seq++;
  if (sql.trim() === "") {
    output.textContent = "";
    status.textContent = "";
    risks.replaceChildren();
    explanation.replaceChildren();
    copy.disabled = true;
    return;
  }
  const dialect = dialectSelect.value as SqlDialect | "auto";
  worker.postMessage({ id: seq, sql, dialect } satisfies SqlRequest);
});

input.addEventListener("input", run);
dialectSelect.addEventListener("change", run);
copy.addEventListener("click", () => {
  navigator.clipboard.writeText(formatted).then(
    () => {
      copy.textContent = "Copied";
      window.setTimeout(() => (copy.textContent = "Copy"), 1500);
    },
    () => {
      copy.textContent = "Copy failed";
    },
  );
});
installBadge(input, $("badge", HTMLParagraphElement), () => "These are literal values in the query; Nearside would redact them before you paste it into an AI chat.");
run();
registerServiceWorker();
