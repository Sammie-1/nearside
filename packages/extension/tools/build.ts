// Builds the extension into packages/extension/dist (load unpacked from there).
//   pnpm --filter @nearside/extension build            release layout
//   pnpm --filter @nearside/extension dev              watch mode
//   tsx tools/build.ts --test=<adapters.json> --out=<dir>    harness build with loopback adapters
// Everything the extension runs is bundled here: no remote code (NFR-8).

import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as esbuild from "esbuild";
import { assertAdapter, SITE_ADAPTERS } from "@nearside/adapters";
import { buildManifest } from "../src/manifest.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: { watch: { type: "boolean" }, test: { type: "string" }, out: { type: "string" } },
});

const out = resolve(values.out ?? join(ROOT, "dist"));
const testAdapters: unknown[] = values.test ? (JSON.parse(readFileSync(values.test, "utf8")) as unknown[]) : [];
const adapters = [...SITE_ADAPTERS, ...testAdapters.map(assertAdapter)];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "manifest.json"), `${JSON.stringify(buildManifest(adapters, { test: values.test !== undefined }), null, 2)}\n`);
for (const page of ["offscreen.html", "popup.html"]) copyFileSync(join(ROOT, "static", page), join(out, page));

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
      "engine-worker": join(ROOT, "src/engine-worker.ts"),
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
