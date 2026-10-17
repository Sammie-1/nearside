// PasteBench CLI.
//   generate  write the dataset as JSONL (bench/pastebench/data/)
//   run       generate in memory, score the rules-only engine, write bench/results/*.json
//   ner       model v1 data: gated, masked model input + PERSON/ADDRESS spans as JSONL
//             (--out FILE.jsonl; --train drops unlabelled-name negatives such as git-log)
//   gate      RQ6: model-gate input reduction and reach, write bench/results/pastebench-gate.json
//             (token counts need packages/model/artifacts/bert-mini/vocab.txt; else chars only)
// Options: --seed N  --synthetic N  --hard-negative N  --out DIR

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  BUILTIN_RULES,
  buildModelInput,
  chunkTokens,
  compileRules,
  gateLines,
  redact,
  WordPieceTokenizer,
} from "@nearside/engine";
import type { CompiledRule, MaskSpan } from "@nearside/engine";
import { DEFAULT_OPTIONS, GENERATOR_VERSION, generate } from "./generate.js";
import type { GenerateOptions } from "./generate.js";
import { SCHEMA_VERSION, validateDoc } from "./schema.js";
import type { PasteDoc } from "./schema.js";
import { compose, evaluateGate, interleave } from "./gate-eval.js";
import { toNerRecords } from "./ner-export.js";
import type { GateReport, TokenCounter } from "./gate-eval.js";
import { score } from "./score.js";
import type { MatchReport, Prediction } from "./score.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const DATA_DIR = join(HERE, "..", "data");
const RESULTS_DIR = join(HERE, "..", "..", "results");
const VOCAB = join(HERE, "..", "..", "..", "packages", "model", "artifacts", "bert-mini", "vocab.txt");

function options(values: Readonly<Record<string, string | boolean | undefined>>): GenerateOptions {
  const num = (v: string | boolean | undefined, d: number): number => {
    if (v === undefined) return d;
    if (typeof v !== "string") throw new Error("expected a number");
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

function hardware(): { cpu: string | undefined } & Record<string, unknown> {
  return {
    cpu: os.cpus()[0]?.model,
    cores: os.cpus().length,
    memoryGb: Math.round(os.totalmem() / 2 ** 30),
    platform: `${os.platform()} ${os.release()}`,
    node: process.version,
    gateLaptop: process.env.NEARSIDE_GATE_LAPTOP === "1",
  };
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
    hardware: hardware(),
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

const ruleMasks =
  (rules: readonly CompiledRule[]) =>
  (doc: PasteDoc): MaskSpan[] =>
    redact(doc.text, { rules }).findings.map((f) => ({ start: f.start, end: f.end, type: f.type }));

const COMPOSITE_KB = 8;
const COMPOSITE_SAMPLES = 40;

interface Dist {
  p50: number;
  p95: number;
  max: number;
}

function dist(xs: readonly number[]): Dist {
  const s = [...xs].sort((a, b) => a - b);
  return { p50: percentile(s, 0.5), p95: percentile(s, 0.95), max: s.at(-1) ?? 0 };
}

function runNer(opts: GenerateOptions, file: string, forTraining: boolean): void {
  const docs = checkedDocs(opts);
  const { records, stats } = toNerRecords(docs, ruleMasks(compileRules(BUILTIN_RULES)), { forTraining });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${records.map((r) => JSON.stringify(r)).join("\n")}\n`);
  console.log(
    `ner: ${String(stats.records)} records, ${String(stats.spans)} spans, ${String(stats.unreachable)} gold spans hidden by the gate/masks → ${file}`,
  );
}

function runGate(opts: GenerateOptions, out: string): void {
  const docs = checkedDocs(opts);
  const masksOf = ruleMasks(compileRules(BUILTIN_RULES));
  let countTokens: TokenCounter | undefined;
  if (existsSync(VOCAB)) {
    const tok = new WordPieceTokenizer(readFileSync(VOCAB, "utf8").split("\n").slice(0, -1));
    countTokens = (t) => tok.encode(t).ids.length;
  } else {
    console.warn("vocab.txt not found (export the model first): reporting characters, not tokens");
  }

  const syn = docs.filter((d) => d.split === "synthetic");
  const neg = docs.filter((d) => d.split === "hard-negative");
  const rotate = <T>(xs: readonly T[], k: number): T[] => [...xs.slice(k), ...xs.slice(0, k)];
  // 8 KB pastes: "dense" matches the M0 runtime spike input (synthetic only); "mixed" alternates
  // synthetic and hard-negative documents; "clean" has no gold spans.
  const sources: Record<string, readonly PasteDoc[]> = { dense: syn, mixed: interleave(syn, neg), clean: neg };
  const composites = Object.entries(sources).map(([name, src]) => {
    const pastes = Array.from({ length: COMPOSITE_SAMPLES }, (_, k) =>
      compose(rotate(src, (k * 7) % src.length), COMPOSITE_KB * 1024, `${name}-${String(k)}`),
    );
    const tokens: number[] = [];
    const modelTokens: number[] = [];
    const chunks: number[] = [];
    const gateMs: number[] = [];
    for (const p of pastes) {
      const masks = masksOf(p);
      for (let i = 0; i < 3; i++) gateLines(p.text, masks); // warm up
      const t0 = performance.now();
      const input = buildModelInput(p.text, gateLines(p.text, masks), masks);
      gateMs.push(performance.now() - t0);
      if (countTokens) {
        tokens.push(countTokens(p.text));
        const n = input.text.length === 0 ? 0 : countTokens(input.text);
        modelTokens.push(n);
        chunks.push(chunkTokens(n).length);
      }
    }
    return {
      name,
      kb: COMPOSITE_KB,
      samples: pastes.length,
      report: evaluateGate(pastes, masksOf, countTokens),
      perPaste: {
        gateMs: dist(gateMs),
        ...(countTokens
          ? { tokens: dist(tokens), modelTokens: dist(modelTokens), chunks512: dist(chunks) }
          : {}),
      },
    };
  });

  const result = {
    benchmark: "pastebench-gate",
    experiment: "RQ6",
    createdAt: new Date().toISOString(),
    commit: gitCommit(),
    dataset: { schemaVersion: SCHEMA_VERSION, generatorVersion: GENERATOR_VERSION, ...opts },
    unit: countTokens ? "BERT uncased WordPiece tokens" : "characters",
    hardware: hardware(),
    note:
      "Gate = packages/engine/src/gate.ts over rules-only findings. Reach = model-needed gold spans " +
      "(no overlapping rule finding) wholly inside a gated line. The gate was tuned on these " +
      "templates, so reach is an upper bound for real pastes. gateMs is indicative only unless " +
      "gateLaptop is true.",
    synthetic: evaluateGate(syn, masksOf, countTokens),
    hardNegative: evaluateGate(neg, masksOf, countTokens),
    composites,
  };
  mkdirSync(out, { recursive: true });
  const file = join(out, "pastebench-gate.json");
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);

  const line = (name: string, r: GateReport): void => {
    const n = r.modelNeeded.overall;
    console.log(
      `${name.padEnd(14)} kept ${pct(r.keptShare)}% of ${result.unit}   ` +
        `lines ${String(r.input.gatedLines)}/${String(r.input.lines)}   ` +
        `model-needed reach ${pct(n.recall)}% (${String(n.reached)}/${String(n.total)})`,
    );
  };
  console.log(`PasteBench v${GENERATOR_VERSION} (seed ${String(opts.seed)}), RQ6 model gate`);
  line("synthetic", result.synthetic);
  for (const [type, r] of Object.entries(result.synthetic.modelNeeded.byType)) {
    console.log(`  ${type.padEnd(12)} reach ${pct(r.recall)}% (${String(r.reached)}/${String(r.total)})`);
  }
  line("hard-negative", result.hardNegative);
  for (const c of composites) {
    line(`${String(c.kb)} KB ${c.name}`, c.report);
    const p = c.perPaste;
    const tokens = p.tokens && p.modelTokens && p.chunks512
      ? `tokens p50 ${String(p.tokens.p50)} -> model ${String(p.modelTokens.p50)} (p95 ${String(p.modelTokens.p95)}), ` +
        `512-token chunks p95 ${String(p.chunks512.p95)}, `
      : "";
    console.log(`  per paste: ${tokens}gate p95 ${p.gateMs.p95.toFixed(2)} ms (${result.hardware.cpu ?? "unknown CPU"})`);
  }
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
    train: { type: "boolean" },
  },
});

const command = positionals[0];
const opts = options(values);
if (command === "generate") runGenerate(opts, values.out ?? DATA_DIR);
else if (command === "run") runBench(opts, values.out ?? RESULTS_DIR);
else if (command === "gate") runGate(opts, values.out ?? RESULTS_DIR);
else if (command === "ner") {
  if (values.out === undefined) throw new Error("ner needs --out FILE.jsonl");
  runNer(opts, values.out, values.train === true);
}
else {
  console.error("usage: cli.ts <generate|run|gate|ner> [--seed N] [--synthetic N] [--hard-negative N] [--out DIR]");
  process.exitCode = 2;
}
