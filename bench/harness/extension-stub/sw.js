// HARNESS ONLY. Service worker: opens the offscreen document (where the model will live in
// M1) and relays a spike run to it. Playwright calls globalThis.runSpike(config).

const OFFSCREEN = "offscreen.html";

async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (contexts.length > 0) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN,
    reasons: ["WORKERS"],
    justification: "Run the on-device detection model in a worker off the page's main thread.",
  });
}

globalThis.runSpike = async (config) => {
  await ensureOffscreen();
  return chrome.runtime.sendMessage({ target: "offscreen", type: "run", config });
};
