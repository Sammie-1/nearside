// Cron page (FR-TB-5): explanation and the next 10 runs, in local time and UTC.

import { detectDialect, explainCron, nextRuns, parseCron } from "@nearside/toolbox";
import type { CronDialect } from "@nearside/toolbox";
import { $, debounce, registerServiceWorker } from "./common.js";

const expr = $("expr", HTMLInputElement);
const dialect = $("dialect", HTMLSelectElement);
const explanation = $("explanation", HTMLParagraphElement);
const note = $("note", HTMLParagraphElement);
const runs = $("runs", HTMLTableElement);

const NAMES: Readonly<Record<CronDialect, string>> = { unix: "Unix", k8s: "Kubernetes", quartz: "Quartz", aws: "AWS EventBridge" };
const local = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "medium" });
const utc = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" });

const run = debounce(() => {
  runs.replaceChildren();
  note.textContent = "";
  const e = expr.value.trim();
  if (e === "") {
    explanation.textContent = "";
    return;
  }
  const d = dialect.value === "auto" ? detectDialect(e) : (dialect.value as CronDialect);
  const r = parseCron(e, d);
  if (!r.ok) {
    explanation.className = "big error";
    explanation.textContent = r.error;
    return;
  }
  explanation.className = "big";
  explanation.textContent = explainCron(r.spec);
  const next = nextRuns(r.spec, new Date(), 10, "utc");
  note.textContent =
    `${NAMES[r.spec.dialect]} syntax${dialect.value === "auto" ? " (detected)" : ""}.` +
    (r.spec.timeZone ? ` Runs below ignore the ${r.spec.timeZone} time zone: they are computed in UTC.` : "") +
    (next.length === 0 ? " This schedule never runs." : "");
  if (next.length === 0) return;
  const head = runs.createTHead().insertRow();
  for (const h of ["#", "Your time", "UTC"]) head.insertCell().textContent = h;
  const body = runs.createTBody();
  next.forEach((t, k) => {
    const row = body.insertRow();
    row.insertCell().textContent = String(k + 1);
    row.insertCell().textContent = local.format(t);
    row.insertCell().textContent = utc.format(t);
  });
});

expr.addEventListener("input", run);
dialect.addEventListener("change", run);
run();
registerServiceWorker();
