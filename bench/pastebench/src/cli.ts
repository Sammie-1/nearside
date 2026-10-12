// PasteBench CLI.
//   generate  write the dataset as JSONL (bench/pastebench/data/)
//   run       generate in memory, score the rules-only engine, write bench/results/*.json
// Options: --seed N  --synthetic N  --hard-negative N  --out DIR

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { BUILTIN_RULES, compileRules, redact } from "@nearside/engine";
import { DEFAULT_OPTIONS, GENERATOR_VERSION, generate } from "./generate.js";
import type { GenerateOptions } from "./generate.js";
import { SCHEMA_VERSION, validateDoc } from "./schema.js";
import type { PasteDoc } from "./schema.js";
import { score } from "./score.js";
import type { MatchReport, Prediction } from "./score.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const DATA_DIR = join(HERE, "..", "data");
const RESULTS_DIR = join(HERE, "..", "..", "results");

function options(values: Record<string, string | undefined>): GenerateOptions {
  const num = (v: string | undefined, d: number): number => {
    if (v === undefined) return d;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) throw new Error(`expected a non-negative integer, got "${v}"`);
    return n;
  };
  return {
    seed: num(values.seed, DEFAULT_OPTIONS.seed),
    synthetic: num(values.synthetic, DEFAULT_OPTIONS.synthetic),
    hardNegative: num(values["hard-negative"], DEFAULT_OPTIONS.hardNegative),
  };
}

function checkedDocs(opts: GenerateOptions): PasteDoc[] {
  const docs = generate(opts);
  const bad = docs
    .map((d) => ({ id: d.id, problems: validateDoc(d) }))
    .filter((r) => r.problems.length > 0);
  if (bad.length > 0) {
    throw new Error(`invalid documents: ${JSON.stringify(bad.slice(0, 5))}`);
  }
  return docs;
}

function gitCommit(): string | undefined {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return undefined;
  }
}

function percentile(sorted: readonly number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
}

const pct = (x: number): string => (x * 100).toFixed(1).padStart(5);

function printReport(title: string, r: MatchReport, partial: MatchReport): void {
  console.log(`\n${title}`);
  console.log("type               gold   P(%)   R(%)  F1(%)  partial F1(%)");
  for (const [type, m] of Object.entries(r.byType).sort(([a], [b]) => a.localeCompare(b))) {
    const p = partial.byType[type];
    console.log(
      `${type.padEnd(17)} ${String(m.tp + m.fn).padStart(5)}  ${pct(m.precision)}  ${pct(m.recall)}  ${pct(m.f1)}  ${pct(p?.f1 ?? 0)}`,
    );
  }
  console.log("\nseverity           gold   P(%)   R(%)  F1(%)");
  for (const [sev, m] of Object.entries(r.bySeverity)) {
    console.log(`${sev.padEnd(17)} ${String(m.tp + m.fn).padStart(5)}  ${pct(m.precision)}  ${pct(m.recall)}  ${pct(m.f1)}`);
  }
  const o = r.overall;
  console.log(`${"overall".padEnd(17)} ${String(o.tp + o.fn).padStart(5)}  ${pct(o.precision)}  ${pct(o.recall)}  ${pct(o.f1)}`);
}

function runGenerate(opts: GenerateOptions, out: string): void {
  const docs = checkedDocs(opts);
  mkdirSync(out, { recursive: true });
  for (const split of ["synthetic", "hard-negative"] as const) {
    const lines = docs.filter((d) => d.split === split).map((d) => JSON.stringify(d));
    writeFileSync(join(out, `${split}.jsonl`), `${lines.join("\n")}\n`);
  }
  const manifest = { schemaVersion: SCHEMA_VERSION, generatorVersion: GENERATOR_VERSION, ...opts };
  writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`wrote ${String(docs.length)} documents to ${out}`);
}

function runBench(opts: GenerateOptions, out: string): void {
  const docs = checkedDocs(opts);
  const rules = compileRules(BUILTIN_RULES);
  const timings: number[] = [];
  // Warm up the regex engine before timing.
  for (const d of docs.slice(0, 50)) redact(d.text, { rules });

  const report = score(docs, (doc) => {
    const t0 = performance.now();
    const { findings } = redact(doc.text, { rules });
    timings.push(performance.now() - t0);
    return findings.map<Prediction>((f) => ({
      start: f.start,
      end: f.end,
      type: f.type,
      action: f.action,
      detector: f.detector,
    }));
  });
  timings.sort((a, b) => a - b);
  const bytes = docs.map((d) => d.text.length).sort((a, b) => a - b);

  const result = {
    benchmark: "pastebench",
    detector: "rules-only",
    createdAt: new Date().toISOString(),
    commit: gitCommit(),
    dataset: { schemaVersion: SCHEMA_VERSION, generatorVersion: GENERATOR_VERSION, ...opts },
    engine: { rules: BUILTIN_RULES.length },
    hardware: {
      cpu: os.cpus()[0]?.model,
      cores: os.cpus().length,
      memoryGb: Math.round(os.totalmem() / 2 ** 30),
      platform: `${os.platform()} ${os.release()}`,
      node: process.version,
      gateLaptop: process.env.NEARSIDE_GATE_LAPTOP === "1",
    },
    latencyMs: {
      note: "Per-document redact() in Node, warm. Indicative only unless gateLaptop is true.",
      docBytes: { p50: percentile(bytes, 0.5), max: bytes.at(-1) ?? 0 },
      p50: percentile(timings, 0.5),
      p95: percentile(timings, 0.95),
      p99: percentile(timings, 0.99),
    },
    ...report,
  };

  mkdirSync(out, { recursive: true });
  const file = join(out, "pastebench-rules-only.json");
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);

  const s = report.synthetic;
  console.log(`PasteBench v${GENERATOR_VERSION} (seed ${String(opts.seed)}), rules-only, ${String(BUILTIN_RULES.length)} rules`);
  console.log(`synthetic: ${String(s.documents)} docs   hard-negative: ${String(report.hardNegative.documents)} docs`);
  printReport("strict span match (synthetic)", s.strict, s.partial);
  console.log(
    `\nCritical leak rate: ${pct(s.leak.rate)}% (${String(s.leak.docsLeaking)}/${String(s.leak.docsWithCritical)} docs)`,
  );
  const hn = report.hardNegative;
  console.log(
    `Hard negatives: ${String(hn.findings)} findings (${String(hn.redactedFindings)} redacted) over ${String(hn.lines)} lines = ` +
      `${hn.fpPer1kLines.toFixed(2)} per 1k lines (${hn.redactedFpPer1kLines.toFixed(2)} redacted)`,
  );
  console.log(
    `Latency (indicative, ${result.hardware.cpu ?? "unknown CPU"}): p50 ${result.latencyMs.p50.toFixed(2)} ms, p95 ${result.latencyMs.p95.toFixed(2)} ms`,
  );
  console.log(`\nwrote ${file}`);
}

const { positionals, values } = parseArgs({
  // `pnpm … bench -- --seed 7` forwards the "--", which would end option parsing.
  args: process.argv.slice(2).filter((a) => a !== "--"),
  allowPositionals: true,
  options: {
    seed: { type: "string" },
    synthetic: { type: "string" },
    "hard-negative": { type: "string" },
    out: { type: "string" },
  },
});

const command = positionals[0];
const opts = options(values);
if (command === "generate") runGenerate(opts, values.out ?? DATA_DIR);
else if (command === "run") runBench(opts, values.out ?? RESULTS_DIR);
else {
  console.error("usage: cli.ts <generate|run> [--seed N] [--synthetic N] [--hard-negative N] [--out DIR]");
  process.exitCode = 2;
}
