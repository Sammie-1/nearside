// Bundles the mock sites, the paste interceptor and its worker with esbuild, and writes one
// HTML page per site. Output: bench/harness/dist/ (git-ignored).

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { DIST, ENGINE_SRC, HARNESS_ROOT, SITES } from "./paths.js";

const entries = {
  probe: "src/probe.ts",
  interceptor: "src/interceptor/interceptor.ts",
  worker: "src/interceptor/worker.ts",
  "model-page": "src/spikes/model-page.ts",
  "model-worker": "src/spikes/model-worker.ts",
  ...Object.fromEntries(SITES.map((s) => [`site-${s}`, `src/sites/${s}.ts`])),
};

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });

await build({
  absWorkingDir: HARNESS_ROOT,
  entryPoints: entries,
  outdir: DIST,
  bundle: true,
  format: "esm",
  target: "chrome120",
  sourcemap: true,
  minify: false,
  alias: { "@nearside/engine": ENGINE_SRC },
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warning",
});

// Script order matters: the probe and interceptor register capture-phase paste listeners on
// window before the site's editor exists, as a document_start content script would (FR-INT-1).
for (const site of SITES) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mock AI chat (${site})</title>
<script type="module" src="probe.js"></script>
<script type="module" src="interceptor.js"></script>
<style>
  body { font: 14px/1.5 system-ui, sans-serif; margin: 0; padding: 16px; max-width: 760px; }
  #messages > div { white-space: pre-wrap; border: 1px solid #ccc; border-radius: 6px; padding: 8px; margin: 8px 0; }
  .editor { border: 1px solid #888; border-radius: 6px; padding: 8px; min-height: 80px; max-height: 40vh; overflow: auto; white-space: pre-wrap; }
  textarea.editor { width: 100%; box-sizing: border-box; font: inherit; }
  [role="alert"] { color: #a00; margin: 8px 0; }
</style>
</head>
<body>
<main>
  <h1>Mock AI chat: ${site}</h1>
  <div id="messages"></div>
  <form id="composer"><div id="editor-host"></div><button id="send" type="submit">Send</button></form>
</main>
<script type="module" src="site-${site}.js"></script>
</body>
</html>
`;
  writeFileSync(join(DIST, `${site}.html`), html);
}
// M0 runtime spike page (Gate 1): ONNX Runtime Web in a worker.
writeFileSync(
  join(DIST, "model.html"),
  `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Model runtime spike</title></head>
<body><h1>Model runtime spike</h1><script type="module" src="model-page.js"></script></body>
</html>
`,
);
console.log(`harness built → ${DIST}`);
