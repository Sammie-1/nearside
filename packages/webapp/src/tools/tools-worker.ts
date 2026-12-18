// Toolbox worker: Redact detection for every tool input (FR-TB-6) and JSON validation and
// formatting off the main thread (FR-TB-2, NFR-17). No network, no storage, no logging.

import { BUILTIN_RULES, compileRules, redact } from "@nearside/engine";
import { checkJson, formatJson } from "@nearside/toolbox";
import type { Detection, ToolsRequest, ToolsResponse } from "./protocol.js";

interface WorkerScope {
  onmessage: ((e: MessageEvent<ToolsRequest>) => void) | null;
  postMessage(message: ToolsResponse): void;
}
const ctx = self as unknown as WorkerScope;
const rules = compileRules(BUILTIN_RULES);

function detect(text: string): Detection {
  const r = redact(text, { rules });
  const counts: Record<string, number> = {};
  const spans = [];
  for (const f of r.findings) {
    if (f.action !== "redact") continue;
    counts[f.type] = (counts[f.type] ?? 0) + 1;
    spans.push({ start: f.start, end: f.end, type: f.type });
  }
  return { sanitized: r.sanitized, counts, spans };
}

ctx.onmessage = (e) => {
  const req = e.data;
  try {
    if (req.kind === "detect") {
      ctx.postMessage({ id: req.id, kind: "detect", result: detect(req.text) });
    } else {
      ctx.postMessage({ id: req.id, kind: "json", check: checkJson(req.text), formatted: formatJson(req.text, req.indent) });
    }
  } catch {
    ctx.postMessage({ id: req.id, kind: "error" });
  }
};
