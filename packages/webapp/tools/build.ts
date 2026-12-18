// Builds the web app into packages/webapp/dist (static files; host anywhere, works offline).
//   pnpm --filter @nearside/webapp build        release build
//   pnpm --filter @nearside/webapp dev          watch mode
// All code is bundled; the page loads nothing from other origins (FR-WEB-1).

import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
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
    sql: join(ROOT, "src/tools/sql-page.ts"),
  },
};
// The SQL worker is code-split: each dialect parser (200–300 KB) is its own chunk, loaded only
// when that dialect is used (FR-TB-10, NFR-19).
const sqlWorker: esbuild.BuildOptions = {
  ...common,
  entryPoints: { "sql-worker": join(ROOT, "src/tools/sql-worker.ts") },
  splitting: true,
  chunkNames: "chunks/[name]-[hash]",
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
  await (await esbuild.context(sqlWorker)).watch();
  await buildServiceWorker();
} else {
  await esbuild.build(app);
  await esbuild.build(sqlWorker);
  await buildServiceWorker();
  console.log(`web app → ${out}`);
}
