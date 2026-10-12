// M0 runtime spike for Gate 1: "BERT-mini INT8 under 30 ms p95 on 8 KB" (PRD § Milestones).
// Runs BERT-mini and BERT-tiny (untrained heads) through ONNX Runtime Web on each backend
// in Chrome, over 1–64 KB of PasteBench text, and writes bench/results/model-spike.json.
// Requires: cd packages/model && uv run python export_onnx.py --model bert-mini (and bert-tiny).
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { MODEL_ARTIFACTS, RESULTS_DIR } from "../src/paths.js";
import type { Backend, ModelName, Precision, SpikeResult, SpikeText } from "../src/spikes/model-protocol.js";
import { textOfSize } from "./helpers.js";

const MODELS: readonly ModelName[] = ["bert-tiny", "bert-mini"];
const CONFIGS: readonly { backend: Backend; precision: Precision }[] = [
  { backend: "wasm-1t", precision: "int8" },
  { backend: "wasm-mt", precision: "int8" },
  { backend: "wasm-mt", precision: "fp32" },
  { backend: "webgpu", precision: "fp32" },
];
const GATE_KB = 8;
const GATE_MS = 30;

const TEXTS: readonly SpikeText[] = [
  { label: "1 KB", text: textOfSize(1), runs: 10, batched: false },
  { label: "4 KB", text: textOfSize(4), runs: 10, batched: false },
  { label: "8 KB", text: textOfSize(8), runs: 10, batched: true },
  { label: "64 KB", text: textOfSize(64), runs: 2, batched: false },
];

const present = MODELS.every((m) => existsSync(join(MODEL_ARTIFACTS, m, "manifest.json")));

test.skip(!present, "export the models first: cd packages/model && uv run python export_onnx.py");

test("model runtime spike", async ({ page, browser }) => {
  test.setTimeout(60 * 60_000);
  await page.goto("/model.html");
  await page.waitForFunction(() => window.__modelSpike !== undefined);
  expect(await page.evaluate(() => window.crossOriginIsolated), "COOP/COEP headers").toBe(true);

  const results: ({ model: ModelName; backend: Backend; precision: Precision } & SpikeResult)[] = [];
  for (const model of MODELS) {
    for (const { backend, precision } of CONFIGS) {
      console.log(`running ${model} ${backend} ${precision}`);
      const r = await page.evaluate(
        (cfg) => window.__modelSpike?.run(cfg),
        { model, backend, precision, warmup: 2, texts: TEXTS },
      );
      if (!r) throw new Error("spike page not ready");
      results.push({ model, backend, precision, ...r });
    }
  }

  const gate = results.flatMap((r) => {
    if (!r.ok) return [];
    const row = r.rows.find((x) => x.label === `${String(GATE_KB)} KB`);
    if (!row) return [];
    const best = Math.min(row.sequentialMs.p95, row.batchedMs?.p95 ?? Infinity);
    return [{ model: r.model, backend: r.backend, precision: r.precision, p95Ms: best, meets30ms: best < GATE_MS }];
  });

  const out = {
    benchmark: "model-runtime-spike",
    createdAt: new Date().toISOString(),
    browser: `${browser.browserType().name()} ${browser.version()}`,
    hardware: {
      cpu: os.cpus()[0]?.model,
      cores: os.cpus().length,
      memoryGb: Math.round(os.totalmem() / 2 ** 30),
      gateLaptop: process.env.NEARSIDE_GATE_LAPTOP === "1",
    },
    note:
      "Untrained token-classification heads: timings only. Model time excludes the rules engine. " +
      "8 KB of engineering text is ~4,000 WordPiece tokens (9 chunks of 512 with 64 overlap).",
    gate: { criterion: `p95 model time < ${String(GATE_MS)} ms on ${String(GATE_KB)} KB`, results: gate },
    results,
  };
  mkdirSync(RESULTS_DIR, { recursive: true });
  const file = join(RESULTS_DIR, "model-spike.json");
  writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);

  console.log(`\n${out.browser} on ${out.hardware.cpu ?? "?"} (gate laptop: ${String(out.hardware.gateLaptop)})`);
  console.table(
    results.flatMap((r) =>
      r.ok
        ? r.rows.map((x) => ({
            model: r.model,
            backend: r.backend,
            prec: r.precision,
            size: x.label,
            tokens: x.tokens,
            chunks: x.chunks,
            "tokenize p95": x.tokenizeMs.p95,
            "model p50": x.sequentialMs.p50,
            "model p95": x.sequentialMs.p95,
            "batched p95": x.batchedMs?.p95 ?? "",
            "load ms": Math.round(r.loadMs),
          }))
        : [{ model: r.model, backend: r.backend, prec: r.precision, size: `error: ${r.error}` }],
    ),
  );
  console.log(`wrote ${file}`);
});
