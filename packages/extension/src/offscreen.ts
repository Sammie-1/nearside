// Offscreen document: hosts the engine worker and relays service-worker requests to it.
// Accepts only envelopes from this extension's own contexts.

import { isOffscreenEnvelope } from "./protocol.js";
import type { EngineResponse, WorkerRequest, WorkerResponse } from "./protocol.js";

const worker = new Worker(new URL("./engine-worker.js", import.meta.url), { type: "module" });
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

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (r: EngineResponse) => void) => {
  if (!isOffscreenEnvelope(message) || sender.id !== chrome.runtime.id || sender.tab !== undefined) return false;
  const id = nextId++;
  waiting.set(id, sendResponse);
  worker.postMessage({ id, request: message.request } satisfies WorkerRequest);
  return true; // async response
});
