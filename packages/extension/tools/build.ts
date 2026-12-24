// Builds the extension into packages/extension/dist (load unpacked from there).
//   pnpm --filter @nearside/extension build            release layout
//   pnpm --filter @nearside/extension dev              watch mode
//   tsx tools/build.ts --test=<adapters.json> --out=<dir>    harness build with loopback adapters
//   --require-model    fail if the trained NER model is missing (release builds)
// The NER model (packages/model/artifacts/ner-v1, git-ignored) is bundled when present;
// without it the extension runs rules-only and offers no model suggestions.
// Everything the extension runs is bundled here: no remote code (NFR-8).

import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as esbuild from "esbuild";
import { assertAdapter, SITE_ADAPTERS } from "@nearside/adapters";
import { buildManifest, ICON_SIZES } from "../src/manifest.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: {
    watch: { type: "boolean" },
    test: { type: "string" },
    out: { type: "string" },
    "require-model": { type: "boolean" },
  },
});

const out = resolve(values.out ?? join(ROOT, "dist"));
const testAdapters: unknown[] = values.test ? (JSON.parse(readFileSync(values.test, "utf8")) as unknown[]) : [];
const adapters = [...SITE_ADAPTERS, ...testAdapters.map(assertAdapter)];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "manifest.json"), `${JSON.stringify(buildManifest(adapters, { test: values.test !== undefined }), null, 2)}\n`);
for (const page of ["offscreen.html", "popup.html", "sidepanel.html"]) copyFileSync(join(ROOT, "static", page), join(out, page));
// Shared brand layer for the popup and side panel (bench/harness/src/brand.test.ts), and toolbar icons.
const BRAND = join(ROOT, "..", "..", "site", "brand");
for (const f of ["brand.css", "atkinson-hyperlegible-mono.woff2", "OFL.txt"]) cpSync(join(BRAND, f), join(out, "brand", f));
for (const s of ICON_SIZES) copyFileSync(join(ROOT, "static", `icon-${String(s)}.png`), join(out, `icon-${String(s)}.png`));

// ONNX Runtime Web, WASM-only build (M0 spike: WASM threads beat WebGPU on integrated GPUs).
// Loaded by the engine worker from the package at runtime; never from a CDN (NFR-8).
const ORT = join(ROOT, "node_modules", "onnxruntime-web", "dist");
mkdirSync(join(out, "ort"), { recursive: true });
for (const f of ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) {
  copyFileSync(join(ORT, f), join(out, "ort", f));
}

// NER model v1 (docs/model/ner-v1.md). model.json carries the hash the worker checks before
// loading (PRD: model weights are verified by hash; a mismatch disables the model).
const MODEL_SRC = join(ROOT, "..", "model", "artifacts", "ner-v1");
const modelFiles = ["model.int8.onnx", "vocab.txt", "manifest.json"];
if (modelFiles.every((f) => existsSync(join(MODEL_SRC, f)))) {
  const dir = join(out, "models", "ner-v1");
  mkdirSync(dir, { recursive: true });
  for (const f of ["model.int8.onnx", "vocab.txt"]) copyFileSync(join(MODEL_SRC, f), join(dir, f));
  const trained = JSON.parse(readFileSync(join(MODEL_SRC, "manifest.json"), "utf8")) as { model: string; labels: string[] };
  const sha256 = (f: string): string => createHash("sha256").update(readFileSync(join(dir, f))).digest("hex");
  const meta = {
    model: trained.model,
    labels: trained.labels,
    files: { "model.int8.onnx": sha256("model.int8.onnx"), "vocab.txt": sha256("vocab.txt") },
  };
  writeFileSync(join(dir, "model.json"), `${JSON.stringify(meta, null, 2)}\n`);
  console.log(`model → ${dir}`);
} else if (values["require-model"]) {
  throw new Error(`NER model missing at ${MODEL_SRC}: train it (packages/model/train_ner.py) or drop --require-model`);
} else {
  console.warn("NER model not found: building without model suggestions (rules only)");
}

const common: esbuild.BuildOptions = {
  bundle: true,
  outdir: out,
  target: "chrome120",
  sourcemap: values.watch ? "inline" : false,
  minify: !values.watch,
  legalComments: "none",
  logLevel: "info",
  define: values.test ? { __NEARSIDE_TEST_ADAPTERS__: JSON.stringify(testAdapters) } : {},
  tsconfig: join(ROOT, "tsconfig.json"),
};
const builds: esbuild.BuildOptions[] = [
  // Content scripts cannot be ES modules.
  { ...common, entryPoints: { content: join(ROOT, "src/content/content.ts") }, format: "iife" },
  {
    ...common,
    entryPoints: {
      sw: join(ROOT, "src/sw.ts"),
      offscreen: join(ROOT, "src/offscreen.ts"),
      popup: join(ROOT, "src/popup.ts"),
      sidepanel: join(ROOT, "src/sidepanel.ts"),
      "engine-worker": join(ROOT, "src/engine-worker.ts"),
      "model-worker": join(ROOT, "src/model-worker.ts"),
    },
    format: "esm",
  },
];

if (values.watch) {
  for (const b of builds) await (await esbuild.context(b)).watch();
} else {
  await Promise.all(builds.map((b) => esbuild.build(b)));
  console.log(`extension → ${out}`);
}
