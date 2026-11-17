// JSON page: validate, format and minify as you type (debounced, in the tools worker).

import { $, ask, debounce, installBadge, registerServiceWorker } from "./common.js";

const input = $("input", HTMLTextAreaElement);
const output = $("output", HTMLPreElement);
const status = $("status", HTMLParagraphElement);
const warnings = $("warnings", HTMLUListElement);
const indent = $("indent", HTMLSelectElement);
const copy = $("copy", HTMLButtonElement);

let formatted = "";
let seq = 0;

const run = debounce(() => {
  const mine = ++seq;
  const text = input.value;
  if (text.trim() === "") {
    output.textContent = "";
    status.textContent = "";
    warnings.replaceChildren();
    copy.disabled = true;
    return;
  }
  const ind = indent.value === "tab" ? "\t" : Number(indent.value);
  void ask({ kind: "json", text, indent: ind }).then((r) => {
    if (mine !== seq || r.kind !== "json") return;
    warnings.replaceChildren();
    if (!r.check.ok || !r.formatted.ok) {
      const err = r.check.ok ? undefined : r.check.error;
      output.textContent = "";
      formatted = "";
      copy.disabled = true;
      status.className = "error";
      status.textContent = err ? `Line ${String(err.line)}, column ${String(err.column)}: ${err.message}` : "Invalid JSON";
      if (err) {
        input.focus();
        input.setSelectionRange(err.offset, Math.min(err.offset + 1, text.length));
      }
      return;
    }
    formatted = r.formatted.text;
    output.textContent = formatted;
    copy.disabled = false;
    status.className = "muted";
    status.textContent = `Valid JSON: ${String(r.check.stats.keys)} keys, depth ${String(r.check.stats.maxDepth)}.`;
    for (const w of r.check.warnings) {
      const li = document.createElement("li");
      li.textContent = `Line ${String(w.line)} (${w.path}): ${w.message}`;
      warnings.append(li);
    }
  });
});

input.addEventListener("input", run);
indent.addEventListener("change", run);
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
installBadge(input, $("badge", HTMLParagraphElement));
registerServiceWorker();
