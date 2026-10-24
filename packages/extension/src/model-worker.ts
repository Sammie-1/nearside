// Model worker, inside the offscreen document: the gated NER pass (FR-DET-2) on its own
// thread, so the rules/vault worker answers pastes even while the model loads or runs.
// Returns suggestions only; it has no vault access. Nothing here logs.

import { BUILTIN_RULES, compileRules, DEFAULT_ACTION, planRedaction, runModelPass } from "@nearside/engine";
import { loadModel } from "./model.js";
import type { LoadedModel } from "./model.js";
import type { EngineRequest, EngineResponse, WorkerRequest, WorkerResponse } from "./protocol.js";

interface WorkerScope {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse): void;
}
const ctx = self as unknown as WorkerScope;

const rules = compileRules(BUILTIN_RULES);
// Pre-warmed at startup (NFR-3). Unavailable (no model in the build, failed hash, ORT error)
// means rules only: suggestions are an extra, never a dependency.
const model: Promise<LoadedModel | undefined> = loadModel().catch(() => undefined);

async function handle(req: EngineRequest): Promise<EngineResponse> {
  if (req.kind !== "suggest") return { ok: false };
  const m = await model;
  if (!m) return { ok: true, kind: "suggest", available: false, suggestions: [], modelMs: 0 };
  const t0 = performance.now();
  // The model sees what the rules leave: their findings are masked as <TYPE>.
  const masks = planRedaction(req.text, rules)
    .findings.filter((f) => DEFAULT_ACTION[f.severity] === "redact")
    .map((f) => ({ start: f.start, end: f.end, type: f.type }));
  const r = await runModelPass(req.text, masks, m.tokenizer, m.run);
  return { ok: true, kind: "suggest", available: true, suggestions: r.suggestions, modelMs: performance.now() - t0 };
}

ctx.onmessage = (e) => {
  const { id, request } = e.data;
  handle(request).then(
    (response) => {
      ctx.postMessage({ id, response });
    },
    () => {
      ctx.postMessage({ id, response: { ok: false } });
    },
  );
};
