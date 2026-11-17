// Builds the web app into packages/webapp/dist (static files; host anywhere, works offline).
//   pnpm --filter @nearside/webapp build        release build
//   pnpm --filter @nearside/webapp dev          watch mode
// All code is bundled; the page loads nothing from other origins (FR-WEB-1).

import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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
    "regex-worker": join(ROOT, "src/tools/regex-worker.ts"),
  },
};

async function buildServiceWorker(): Promise<void> {
  // Precache list and version: everything shipped, hashed so a new build replaces the cache.
  const files = ["./", ...readdirSync(out).filter((f) => f !== "sw.js")];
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
  await buildServiceWorker();
} else {
  await esbuild.build(app);
  await buildServiceWorker();
  console.log(`web app → ${out}`);
}
