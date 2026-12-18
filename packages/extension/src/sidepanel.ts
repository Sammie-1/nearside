// Side panel page (FR-TB-11). Receives a selection from the "Explain with Nearside" context
// menu through chrome.storage.session (in-memory, extension contexts only), deletes it there,
// and renders the deterministic Toolbox view. Rendering uses textContent only: the selection
// is untrusted page text.

import type { ToolKind } from "@nearside/toolbox";
import { buildPanelView, SELECTION_KEY } from "./sidepanel-model.js";
import type { PanelView } from "./sidepanel-model.js";

const input = document.getElementById("input") as HTMLTextAreaElement;
const toolSelect = document.getElementById("tool") as HTMLSelectElement;
const output = document.getElementById("output") as HTMLDivElement;

const TOOLS: readonly string[] = ["jwt", "json", "cron", "regex"];

function render(view: PanelView): void {
  output.replaceChildren();
  const heading = document.createElement("h2");
  heading.textContent = view.heading;
  output.append(heading);
  for (const s of view.sections) {
    const section = document.createElement("section");
    if (s.tone === "warn" || s.tone === "error") section.className = s.tone;
    const title = document.createElement("h3");
    title.textContent = s.title;
    section.append(title);
    for (const line of s.lines ?? []) {
      const p = document.createElement("p");
      p.textContent = line.text;
      if (line.indent) p.style.paddingLeft = `${String(line.indent)}em`;
      section.append(p);
    }
    if (s.code !== undefined) {
      const pre = document.createElement("pre");
      pre.textContent = s.code;
      section.append(pre);
    }
    output.append(section);
  }
}

function update(): void {
  if (input.value.trim() === "") {
    output.replaceChildren();
    return;
  }
  const forced = TOOLS.includes(toolSelect.value) ? (toolSelect.value as ToolKind) : undefined;
  render(buildPanelView(input.value, new Date(), forced));
}

let timer: number | undefined;
function scheduleUpdate(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(update, 50); // FR-TB-2: debounced at 50 ms
}

async function takeSelection(): Promise<void> {
  const stored: unknown = (await chrome.storage.session.get(SELECTION_KEY))[SELECTION_KEY];
  if (typeof stored !== "string") return;
  await chrome.storage.session.remove(SELECTION_KEY);
  input.value = stored;
  toolSelect.value = "auto";
  update();
}

input.addEventListener("input", scheduleUpdate);
toolSelect.addEventListener("change", update);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes[SELECTION_KEY]?.newValue !== undefined) void takeSelection();
});
void takeSelection();
