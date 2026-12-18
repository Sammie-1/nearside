// Offscreen document: hosts two workers and relays service-worker requests to them.
//   engine-worker  rules + vault: the paste path, must answer within the 300 ms deadline
//   model-worker   NER model (ONNX Runtime Web): background suggestions only
// Separate workers so that loading or running the model can never delay a paste. The model
// worker is terminated after 10 min without use (NFR-4: frees ORT/WASM memory entirely) and
// started again by the next suggestion request or supported-site visit (the "ping" warm-up).
// Accepts only envelopes from this extension's own contexts.

import { IdleResource, MODEL_IDLE_MS } from "./idle.js";
import { isOffscreenEnvelope } from "./protocol.js";
import type { EngineResponse, WorkerRequest, WorkerResponse } from "./protocol.js";

interface Relay {
  post(request: WorkerRequest["request"], reply: (r: EngineResponse) => void): void;
  /** Requests sent and not yet answered. */
  pending(): number;
  terminate(): void;
}

function relay(script: string): Relay {
  const worker = new Worker(new URL(script, import.meta.url), { type: "module" });
  const waiting = new Map<number, (r: EngineResponse) => void>();
  let nextId = 1;
  worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
    waiting.get(e.data.id)?.(e.data.response);
    waiting.delete(e.data.id);
  };
  worker.onerror = () => {
    for (const resolve of waiting.values()) resolve({ ok: false });
    waiting.clear();
  };
  return {
    post(request, reply) {
      const id = nextId++;
      waiting.set(id, reply);
      worker.postMessage({ id, request } satisfies WorkerRequest);
    },
    pending: () => waiting.size,
    terminate() {
      worker.terminate();
    },
  };
}

const engine = relay("./engine-worker.js");
const model = new IdleResource(
  () => relay("./model-worker.js"), // the worker loads (pre-warms) the model at startup
  (r) => {
    r.terminate();
  },
  (r) => r.pending() > 0,
  MODEL_IDLE_MS,
);

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (r: EngineResponse) => void) => {
  if (!isOffscreenEnvelope(message) || sender.id !== chrome.runtime.id || sender.tab !== undefined) return false;
  const { request } = message;
  if (request.kind === "suggest") {
    model.get().post(request, sendResponse);
    return true; // async response
  }
  // "ping" is the service worker's warm-up for a supported-site visit: also get the model
  // loading in the background (NFR-3, NFR-4).
  if (request.kind === "ping") model.get();
  engine.post(request, sendResponse);
  return true; // async response
});
