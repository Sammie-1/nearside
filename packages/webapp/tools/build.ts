// Builds the web app into packages/webapp/dist (static files; host anywhere, works offline).
//   pnpm --filter @nearside/webapp build        release build
//   pnpm --filter @nearside/webapp dev          watch mode
// All code is bundled; the page loads nothing from other origins (FR-WEB-1).

import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as esbuild from "esbuild";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: { watch: { type: "boolean" }, out: { type: "string" } },
});
const out = resolve(values.out ?? join(ROOT, "dist"));
const STATIC = join(ROOT, "static");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const statics = readdirSync(STATIC);
for (const f of statics) copyFileSync(join(STATIC, f), join(out, f));
// Shared brand layer: colours, type, font and its licence (bench/harness/src/brand.test.ts).
const BRAND = join(ROOT, "..", "..", "site", "brand");
for (const f of ["brand.css", "atkinson-hyperlegible-mono.woff2", "OFL.txt"]) cpSync(join(BRAND, f), join(out, "brand", f));
copyFileSync(join(BRAND, "icon.svg"), join(out, "icon.svg"));
// RE2's Emscripten glue loads re2.wasm from the worker's own directory. Resolved through the
// toolbox package, which depends on re2-wasm (pinned, patched: see patches/).
const toolboxRequire = createRequire(join(ROOT, "..", "toolbox", "package.json"));
copyFileSync(toolboxRequire.resolve("re2-wasm/build/wasm/re2.wasm"), join(out, "re2.wasm"));

const common: esbuild.BuildOptions = {
  bundle: true,
  outdir: out,
  format: "esm",
  target: "es2022",
  minify: !values.watch,
  sourcemap: values.watch ? "inline" : false,
  legalComments: "none",
  logLevel: "info",
  tsconfig: join(ROOT, "tsconfig.json"),
};
const app: esbuild.BuildOptions = {
  ...common,
  entryPoints: {
    main: join(ROOT, "src/main.ts"),
    "engine-worker": join(ROOT, "src/engine-worker.ts"),
    // Toolbox pages (FR-TB-1) and their workers.
    json: join(ROOT, "src/tools/json-page.ts"),
    regex: join(ROOT, "src/tools/regex-page.ts"),
    jwt: join(ROOT, "src/tools/jwt-page.ts"),
    cron: join(ROOT, "src/tools/cron-page.ts"),
    "tools-worker": join(ROOT, "src/tools/tools-worker.ts"),
    sql: join(ROOT, "src/tools/sql-page.ts"),
  },
};
// Workers with heavy, optional engines are code-split: each SQL dialect parser (200–300 KB) and
// each regex engine (PCRE2, RE2 WebAssembly) is its own chunk, loaded only when used
// (FR-TB-3, FR-TB-10, NFR-19).
const splitWorkers: esbuild.BuildOptions = {
  ...common,
  entryPoints: {
    "sql-worker": join(ROOT, "src/tools/sql-worker.ts"),
    "regex-worker": join(ROOT, "src/tools/regex-worker.ts"),
  },
  splitting: true,
  chunkNames: "chunks/[name]-[hash]",
  // The WebAssembly engines' Emscripten glue reaches for these only when running under Node
  // (a dynamic import / require inside an ENVIRONMENT_IS_NODE branch); never in a browser.
  external: ["fs", "path", "node:*"],
};

async function buildServiceWorker(): Promise<void> {
  // Precache list and version: everything shipped (including the SQL dialect chunks, so every
  // tool works offline after the first visit), hashed so a new build replaces the cache.
  const shipped = readdirSync(out, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => relative(out, join(d.parentPath, d.name)).split(sep).join("/"))
    .filter((f) => f !== "sw.js");
  const files = ["./", ...shipped];
  const hash = createHash("sha256");
  for (const f of files.slice(1).sort()) hash.update(f).update(readFileSync(join(out, f)));
  await esbuild.build({
    ...common,
    entryPoints: { sw: join(ROOT, "src/sw.ts") },
    define: {
      __NEARSIDE_PRECACHE__: JSON.stringify(files),
      __NEARSIDE_VERSION__: JSON.stringify(hash.digest("hex").slice(0, 12)),
    },
  });
}

if (values.watch) {
  await (await esbuild.context(app)).watch();
  await (await esbuild.context(splitWorkers)).watch();
  await buildServiceWorker();
} else {
  await esbuild.build(app);
  await esbuild.build(splitWorkers);
  await buildServiceWorker();
  console.log(`web app → ${out}`);
}
