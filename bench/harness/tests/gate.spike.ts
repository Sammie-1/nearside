// RQ6 follow-up to the M0 runtime spike: model time on GATED 8 KB pastes (packages/engine
// gate.ts: prose-like lines only, rule findings masked). Same worker, models and backends as
// model.spike.ts; writes bench/results/model-gate-spike.json. Sets the gated-model budget
// that the restated Gate 1 asks for (PRD § Milestones).
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { BUILTIN_RULES, buildModelInput, compileRules, gateLines, redact } from "@nearside/engine";
import { compose, generate, interleave } from "@nearside/pastebench";
import type { PasteDoc } from "@nearside/pastebench";
import { MODEL_ARTIFACTS, RESULTS_DIR } from "../src/paths.js";
import type { Backend, ModelName, Precision, SpikeResult, SpikeText } from "../src/spikes/model-protocol.js";

const MODELS: readonly ModelName[] = ["bert-tiny", "bert-mini"];
const CONFIGS: readonly { backend: Backend; precision: Precision }[] = [
  { backend: "wasm-1t", precision: "int8" },
  { backend: "wasm-mt", precision: "int8" },
  { backend: "webgpu", precision: "fp32" },
];
const KB = 8;
const SAMPLES = 40;

const rules = compileRules(BUILTIN_RULES);
const docs = generate({ seed: 20261012, synthetic: 500, hardNegative: 100 });
const syn = docs.filter((d) => d.split === "synthetic");
const neg = docs.filter((d) => d.split === "hard-negative");
const rotate = <T>(xs: readonly T[], k: number): T[] => [...xs.slice(k), ...xs.slice(0, k)];

function gatedText(p: PasteDoc): string {
  const masks = redact(p.text, { rules }).findings.map((f) => ({ start: f.start, end: f.end, type: f.type }));
  return buildModelInput(p.text, gateLines(p.text, masks), masks).text;
}

/** Gated model input of the median and the p95-length paste among SAMPLES 8 KB composites. */
function texts(name: string, src: readonly PasteDoc[]): SpikeText[] {
  const gated = Array.from({ length: SAMPLES }, (_, k) =>
    gatedText(compose(rotate(src, (k * 7) % src.length), KB * 1024, `${name}-${String(k)}`)),
  ).sort((a, b) => a.length - b.length);
  const pick = (q: number): string => gated[Math.min(gated.length - 1, Math.floor(q * gated.length))] ?? "";
  return [
    { label: `${String(KB)} KB ${name} gated p50`, text: pick(0.5), runs: 20, batched: true },
    { label: `${String(KB)} KB ${name} gated p95`, text: pick(0.95), runs: 20, batched: true },
  ];
}

const GATED: readonly SpikeText[] = [...texts("dense", syn), ...texts("mixed", interleave(syn, neg))];
/** Same inputs packed into line-aligned windows (no overlap) of 128 and 256 tokens. */
const TEXTS: readonly SpikeText[] = [
  ...GATED,
  ...[128, 256].flatMap((w) => GATED.map((t) => ({ ...t, label: `${t.label} lw${String(w)}`, lineWindow: w }))),
];

const present = MODELS.every((m) => existsSync(join(MODEL_ARTIFACTS, m, "manifest.json")));
test.skip(!present, "export the models first: cd packages/model && uv run python export_onnx.py");

test("gated model runtime spike", async ({ page, browser }) => {
  test.setTimeout(30 * 60_000);
  await page.goto("/model.html");
  await page.waitForFunction(() => window.__modelSpike !== undefined);
  expect(await page.evaluate(() => window.crossOriginIsolated), "COOP/COEP headers").toBe(true);

  const results: ({ model: ModelName; backend: Backend; precision: Precision } & SpikeResult)[] = [];
  for (const model of MODELS) {
    for (const { backend, precision } of CONFIGS) {
      console.log(`running ${model} ${backend} ${precision}`);
      const r = await page.evaluate((cfg) => window.__modelSpike?.run(cfg), {
        model,
        backend,
        precision,
        warmup: 3,
        texts: TEXTS,
      });
      if (!r) throw new Error("spike page not ready");
      results.push({ model, backend, precision, ...r });
    }
  }

  const out = {
    benchmark: "model-gate-spike",
    experiment: "RQ6",
    createdAt: new Date().toISOString(),
    browser: `${browser.browserType().name()} ${browser.version()}`,
    hardware: {
      cpu: os.cpus()[0]?.model,
      cores: os.cpus().length,
      memoryGb: Math.round(os.totalmem() / 2 ** 30),
      gateLaptop: process.env.NEARSIDE_GATE_LAPTOP === "1",
    },
    note:
      "Untrained heads: timings only. Input = gated model text of 8 KB PasteBench composites " +
      "(median and p95 length of 40). Model time only; the gate itself is ~1 ms (pastebench-gate.json).",
    results,
  };
  mkdirSync(RESULTS_DIR, { recursive: true });
  const file = join(RESULTS_DIR, "model-gate-spike.json");
  writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);

  console.log(`\n${out.browser} on ${out.hardware.cpu ?? "?"} (gate laptop: ${String(out.hardware.gateLaptop)})`);
  console.table(
    results.flatMap((r) =>
      r.ok
        ? r.rows.map((x) => ({
            model: r.model,
            backend: r.backend,
            size: x.label,
            tokens: x.tokens,
            chunks: x.chunks,
            "model p50": x.sequentialMs.p50,
            "model p95": x.sequentialMs.p95,
            "batched p95": x.batchedMs?.p95 ?? "",
          }))
        : [{ model: r.model, backend: r.backend, size: `error: ${r.error}` }],
    ),
  );
  console.log(`wrote ${file}`);
});
