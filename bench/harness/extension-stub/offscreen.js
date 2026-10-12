// HARNESS ONLY. Offscreen document: reports whether it is cross-origin isolated, then runs
// the same model worker as the page spike (copied into the package with ORT and the model).

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== "offscreen" || msg.type !== "run") return false;
  const worker = new Worker(new URL("./model-worker.js", import.meta.url), { type: "module" });
  worker.onmessage = (e) => {
    worker.terminate();
    sendResponse({ documentIsolated: self.crossOriginIsolated, result: e.data });
  };
  worker.onerror = (e) => {
    worker.terminate();
    sendResponse({ documentIsolated: self.crossOriginIsolated, result: { ok: false, error: e.message || "worker error" } });
  };
  worker.postMessage(msg.config);
  return true; // async response
});
