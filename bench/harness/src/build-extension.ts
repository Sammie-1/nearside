// Assembles the HARNESS-ONLY offscreen-spike extension into bench/harness/extension-dist/:
// the stub (manifest, service worker, offscreen document), the spike's model worker, ONNX
// Runtime Web and the INT8 models, all shipped inside the package as the PRD requires.
// Run after `pnpm run build` and the model export.

import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DIST, HARNESS_ROOT, MODEL_ARTIFACTS, ORT_DIST } from "./paths.js";

export const EXTENSION_DIST = join(HARNESS_ROOT, "extension-dist");
const STUB = join(HARNESS_ROOT, "extension-stub");

const ORT_FILES = [
  "ort.all.min.mjs",
  "ort-wasm-simd-threaded.jsep.mjs",
  "ort-wasm-simd-threaded.jsep.wasm",
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
];
const MODEL_FILES = ["manifest.json", "model.int8.onnx", "vocab.txt"];

function copy(from: string, to: string): void {
  if (!existsSync(from)) throw new Error(`missing ${from}`);
  mkdirSync(join(to, ".."), { recursive: true });
  copyFileSync(from, to);
}

rmSync(EXTENSION_DIST, { recursive: true, force: true });
for (const f of readdirSync(STUB)) copy(join(STUB, f), join(EXTENSION_DIST, f));
copy(join(DIST, "model-worker.js"), join(EXTENSION_DIST, "model-worker.js"));
for (const f of ORT_FILES) copy(join(ORT_DIST, f), join(EXTENSION_DIST, "ort", f));
for (const model of ["bert-tiny", "bert-mini"]) {
  for (const f of MODEL_FILES) copy(join(MODEL_ARTIFACTS, model, f), join(EXTENSION_DIST, "models", model, f));
}

let bytes = 0;
const walk = (dir: string): void => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else bytes += statSync(p).size;
  }
};
walk(EXTENSION_DIST);
console.log(`extension stub → ${EXTENSION_DIST} (${(bytes / 1e6).toFixed(1)} MB unpacked)`);
