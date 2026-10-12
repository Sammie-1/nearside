// PRD M0 checklist: "Runtime spike confirms offscreen-document model loading and cross-origin
// isolation for WASM threads." Loads the HARNESS-ONLY stub extension in Playwright's Chromium
// (Chrome stable no longer loads unpacked extensions under automation), opens the offscreen
// document and runs the model worker there.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { chromium, expect, test } from "@playwright/test";
import { HARNESS_ROOT, MODEL_ARTIFACTS } from "../src/paths.js";
import type { SpikeConfig, SpikeResult } from "../src/spikes/model-protocol.js";
import { textOfSize } from "./helpers.js";

const present = existsSync(join(MODEL_ARTIFACTS, "bert-mini", "manifest.json"));
test.skip(!present, "export the models first: cd packages/model && uv run python export_onnx.py");

interface OffscreenReply {
  documentIsolated: boolean;
  result: SpikeResult;
}

test("offscreen document loads the model with WASM threads", async () => {
  test.setTimeout(10 * 60_000);
  execFileSync("pnpm", ["exec", "tsx", "--tsconfig", "tsconfig.json", "src/build-extension.ts"], {
    cwd: HARNESS_ROOT,
    stdio: "inherit",
    shell: true,
  });
  const ext = join(HARNESS_ROOT, "extension-dist");
  const profile = mkdtempSync(join(os.tmpdir(), "nearside-ext-"));
  // Chrome stable ignores --load-extension under automation. Edge (Chromium-based) still
  // honours it and is on every Windows machine; HARNESS_EXT_CHANNEL=chromium uses Playwright's
  // build instead (on the M0 dev machine it fails to start: missing Windows side-by-side
  // runtime).
  const context = await chromium.launchPersistentContext(profile, {
    channel: process.env.HARNESS_EXT_CHANNEL ?? "msedge",
    headless: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  try {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const rows: Record<string, unknown>[] = [];
    for (const [model, backend] of [
      ["bert-tiny", "wasm-mt"],
      ["bert-mini", "wasm-mt"],
      ["bert-mini", "wasm-1t"],
    ] as const) {
      const config: SpikeConfig = {
        model,
        backend,
        precision: "int8",
        warmup: 2,
        texts: [{ label: "8 KB", text: textOfSize(8), runs: 8, batched: false }],
      };
      const reply = (await sw.evaluate(
        (cfg) => (globalThis as unknown as { runSpike(c: unknown): Promise<unknown> }).runSpike(cfg),
        config,
      )) as OffscreenReply;

      expect(reply.documentIsolated, "offscreen document is cross-origin isolated").toBe(true);
      expect(reply.result.ok, reply.result.ok ? "" : reply.result.error).toBe(true);
      if (!reply.result.ok) continue;
      expect(reply.result.env.crossOriginIsolated, "worker inside it is isolated too").toBe(true);
      expect(reply.result.hashVerified).toBe(true);
      const row = reply.result.rows[0];
      rows.push({
        model,
        backend,
        threads: reply.result.env.threads,
        loadMs: Math.round(reply.result.loadMs),
        tokens: row?.tokens,
        "8 KB model p50": row?.sequentialMs.p50,
        "8 KB model p95": row?.sequentialMs.p95,
      });
    }
    console.log(`\noffscreen document in ${context.browser()?.version() ?? "chromium"}`);
    console.table(rows);
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
