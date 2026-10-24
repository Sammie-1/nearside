// Engine worker: rules and the in-memory session, off the page's main thread. No network,
// no storage, no logging (NFR-7, NFR-10).

import { BUILTIN_RULES, compileRules } from "@nearside/engine";
import type { WorkerRequest, WorkerResponse } from "./protocol.js";
import { ScrubSession } from "./session.js";

interface WorkerScope {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse): void;
}
const ctx = self as unknown as WorkerScope;
const session = new ScrubSession(compileRules(BUILTIN_RULES));

ctx.onmessage = (e) => {
  const req = e.data;
  try {
    if (req.kind === "clear") {
      session.clear();
      ctx.postMessage({ id: req.id, kind: "cleared" });
    } else if (req.kind === "restore") {
      ctx.postMessage({ id: req.id, kind: "restore", result: session.restore(req.text) });
    } else {
      const result = req.kind === "commit" ? session.commit(req.text) : session.preview(req.text);
      ctx.postMessage({ id: req.id, kind: "scrub", result, size: session.size });
    }
  } catch {
    ctx.postMessage({ id: req.id, kind: "error" });
  }
};
