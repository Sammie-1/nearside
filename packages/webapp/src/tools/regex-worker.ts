// Regex worker: runs user patterns, which can backtrack catastrophically. Its own thread, so
// the page terminates and recreates it on timeout without losing anything else. Engines load
// on demand per flavour (FR-TB-3): PCRE2 and RE2 are WebAssembly chunks fetched from this
// app only when first used. WebAssembly compiles here, not in the page: the pages' <meta> CSP
// does not apply to workers. If the app is ever served with a CSP header, this worker's
// response needs script-src 'self' 'wasm-unsafe-eval' (nothing broader).

import { loadRegexEngine } from "@nearside/toolbox/regex-engines";
import type { RegexRequest, RegexResponse } from "./protocol.js";

interface WorkerScope {
  onmessage: ((e: MessageEvent<RegexRequest>) => void) | null;
  postMessage(message: RegexResponse): void;
}
const ctx = self as unknown as WorkerScope;

ctx.onmessage = (e) => {
  const { id, flavor, source, flags, text, replacement } = e.data;
  loadRegexEngine(flavor).then(
    (engine) => {
      const run = engine.run(source, flags, text, 1000, replacement);
      ctx.postMessage({
        id,
        result: run.result,
        notes: run.notes,
        ...(run.explainSource === undefined ? {} : { explainSource: run.explainSource }),
      });
    },
    () => {
      ctx.postMessage({ id, result: { ok: false, error: "This regex engine could not start in this browser." }, notes: [] });
    },
  );
};
