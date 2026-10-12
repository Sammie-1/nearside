// Paste latency on real editors in Chrome (PRD § Latency budget, NFR-1/2/6). For each editor
// and paste size, times native paste vs. intercepted paste with the same probe, so the
// difference is what Nearside adds. Writes bench/results/harness-latency.json.
//
// Numbers are only gate evidence when run on a gate laptop on battery
// (NEARSIDE_GATE_LAPTOP=1). Anything else is indicative.
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { RESULTS_DIR, SITES } from "../src/paths.js";
import type { LongTaskEntry } from "../src/probe.js";
import { SYNTHETIC_TEXTS, openSite, paste, pasteRetries, resetPage } from "./helpers.js";

const SIZES_KB = [1, 4, 8, 32, 64] as const;
const RUNS = (kb: number): number => (kb <= 8 ? 30 : 12);
const WARMUP = 3;

/** Deterministic paste of exactly `kb` KB built from PasteBench documents (dense findings). */
function textOfSize(kb: number): string {
  let s = "";
  for (let i = 0; s.length < kb * 1024; i++) s += `${SYNTHETIC_TEXTS[i % SYNTHETIC_TEXTS.length] ?? ""}\n`;
  return s.slice(0, kb * 1024);
}

function stats(xs: readonly number[]): { n: number; p50: number; p95: number; p99: number; max: number } {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number): number => round(s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? NaN);
  return { n: s.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: round(s.at(-1) ?? NaN) };
}
const round = (x: number): number => Math.round(x * 100) / 100;

interface Sample {
  totalMs: number;
  engineMs?: number;
  scanMs?: number;
  insertCallMs?: number;
}

async function measure(page: Page, text: string, runs: number): Promise<{ samples: Sample[]; longTasks: LongTaskEntry[] }> {
  const samples: Sample[] = [];
  const longTasks: LongTaskEntry[] = [];
  for (let i = 0; i < WARMUP + runs; i++) {
    await resetPage(page); // also clears the probe's long-task list
    const timing = await paste(page, text);
    const rec = await page.evaluate(() => window.__nearside?.records.at(-1));
    if (i < WARMUP) continue;
    longTasks.push(...(await page.evaluate(() => window.__probe.longTasks.slice())));
    if (timing.totalMs === null) throw new Error("paste inserted nothing");
    samples.push({
      totalMs: timing.totalMs,
      ...(rec?.engineMs === undefined ? {} : { engineMs: rec.engineMs }),
      ...(rec?.scanMs === undefined ? {} : { scanMs: rec.scanMs }),
      ...(rec?.insertCallMs === undefined ? {} : { insertCallMs: rec.insertCallMs }),
    });
  }
  return { samples, longTasks };
}

test("paste latency by editor and size", async ({ page, browser }) => {
  test.setTimeout(30 * 60_000);
  const rows: Record<string, unknown>[] = [];

  // HARNESS_SITES=lexical,textarea limits the run (debugging); default is every site.
  const only = process.env.HARNESS_SITES?.split(",");
  for (const site of SITES.filter((s) => !only || only.includes(s))) {
    for (const kb of SIZES_KB) {
      const text = textOfSize(kb);
      console.log(`measuring ${site} ${String(kb)} KB`);
      await openSite(page, site, "?interceptor=off");
      const native = await measure(page, text, RUNS(kb));
      await openSite(page, site);
      const nearside = await measure(page, text, RUNS(kb));

      const n = stats(native.samples.map((s) => s.totalMs));
      const w = stats(nearside.samples.map((s) => s.totalMs));
      rows.push({
        site,
        kb,
        nativeMs: n,
        nearsideMs: w,
        addedMs: { p50: round(w.p50 - n.p50), p95: round(w.p95 - n.p95) },
        stagesMs: {
          engine: stats(nearside.samples.flatMap((s) => (s.engineMs === undefined ? [] : [s.engineMs]))),
          scanRoundTrip: stats(nearside.samples.flatMap((s) => (s.scanMs === undefined ? [] : [s.scanMs]))),
          insertCall: stats(nearside.samples.flatMap((s) => (s.insertCallMs === undefined ? [] : [s.insertCallMs]))),
        },
        longTasksOver50ms: { native: native.longTasks.length, nearside: nearside.longTasks.length },
      });
    }
  }

  const result = {
    benchmark: "harness-latency",
    createdAt: new Date().toISOString(),
    browser: `${browser.browserType().name()} ${browser.version()}`,
    hardware: {
      cpu: os.cpus()[0]?.model,
      cores: os.cpus().length,
      memoryGb: Math.round(os.totalmem() / 2 ** 30),
      platform: `${os.platform()} ${os.release()}`,
      gateLaptop: process.env.NEARSIDE_GATE_LAPTOP === "1",
    },
    method:
      "Trusted Ctrl+V paste via the system clipboard. totalMs = paste event timestamp → last editor " +
      "change (150 ms settle). addedMs = intercepted − native at the same percentile. Rules-only engine " +
      "in a Web Worker; no model. Headless Chrome unless HARNESS_HEADED=1.",
    pasteRetries: pasteRetries.count,
    rows,
  };
  mkdirSync(RESULTS_DIR, { recursive: true });
  const file = join(RESULTS_DIR, "harness-latency.json");
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);

  console.log(`\n${result.browser} on ${result.hardware.cpu ?? "?"} (gate laptop: ${String(result.hardware.gateLaptop)})`);
  console.table(
    rows.map((r) => {
      const n = r.nativeMs as { p50: number; p95: number };
      const w = r.nearsideMs as { p50: number; p95: number };
      const a = r.addedMs as { p50: number; p95: number };
      const e = (r.stagesMs as { engine: { p95: number } }).engine;
      const lt = r.longTasksOver50ms as { native: number; nearside: number };
      return {
        site: r.site,
        KB: r.kb,
        "native p50/p95": `${String(n.p50)} / ${String(n.p95)}`,
        "nearside p50/p95": `${String(w.p50)} / ${String(w.p95)}`,
        "added p50/p95": `${String(a.p50)} / ${String(a.p95)}`,
        "engine p95": e.p95,
        "long tasks n/ns": `${String(lt.native)} / ${String(lt.nearside)}`,
      };
    }),
  );
  console.log(`wrote ${file}`);
});
