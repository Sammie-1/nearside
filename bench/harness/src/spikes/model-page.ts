// Spike page: runs one configuration per fresh worker (so each backend starts cold, as the
// offscreen document would) and hands the result to Playwright.
import type { SpikeConfig, SpikeResult } from "./model-protocol.js";

declare global {
  interface Window {
    __modelSpike?: { run(cfg: SpikeConfig): Promise<SpikeResult> };
  }
}

window.__modelSpike = {
  run(cfg) {
    return new Promise((resolve) => {
      const worker = new Worker(new URL("./model-worker.js", import.meta.url), { type: "module" });
      worker.onmessage = (e: MessageEvent<SpikeResult>) => {
        worker.terminate();
        resolve(e.data);
      };
      worker.onerror = (e) => {
        worker.terminate();
        resolve({
          ok: false,
          env: { crossOriginIsolated: window.crossOriginIsolated, threads: 0, webgpuAdapter: null },
          error: e.message || "worker error",
        });
      };
      worker.postMessage(cfg);
    });
  },
};
