// Offscreen document: hosts two workers and relays service-worker requests to them.
//   engine-worker  rules + vault: the paste path, must answer within the 300 ms deadline
//   model-worker   NER model (ONNX Runtime Web): background suggestions only
// Separate workers so that loading or running the model can never delay a paste.
// Accepts only envelopes from this extension's own contexts.

import { isOffscreenEnvelope } from "./protocol.js";
import type { EngineResponse, WorkerRequest, WorkerResponse } from "./protocol.js";

interface Relay {
  post(request: WorkerRequest["request"], reply: (r: EngineResponse) => void): void;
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
  };
}

const engine = relay("./engine-worker.js");
const model = relay("./model-worker.js");

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (r: EngineResponse) => void) => {
  if (!isOffscreenEnvelope(message) || sender.id !== chrome.runtime.id || sender.tab !== undefined) return false;
  (message.request.kind === "suggest" ? model : engine).post(message.request, sendResponse);
  return true; // async response
});
