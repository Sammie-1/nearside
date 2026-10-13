// Model worker for the M0 runtime spike: ONNX Runtime Web on WebGPU / WASM-threads /
// WASM-single, fed by the engine's WordPiece tokenizer and FR-DET-2 chunking.
// The model's head is untrained: only timings are meaningful.

import type * as Ort from "onnxruntime-web";
import { chunkTokens, lineWindows, WordPieceTokenizer } from "@nearside/engine";
import type { Chunk, Encoding } from "@nearside/engine";
import type { SpikeConfig, SpikeEnv, SpikeResult, SpikeRow, Stats } from "./model-protocol.js";

interface WorkerScope {
  onmessage: ((e: MessageEvent<SpikeConfig>) => void) | null;
  postMessage(message: SpikeResult): void;
}
const ctx = self as unknown as WorkerScope;

interface Manifest {
  files: Record<string, { bytes: number; sha256: string }>;
}

const ORT_URL = "/ort/ort.all.min.mjs"; // served from node_modules; variable keeps esbuild from bundling it

function stats(xs: readonly number[]): Stats {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number): number => Math.round((s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? NaN) * 100) / 100;
  return { n: s.length, p50: q(0.5), p95: q(0.95), max: q(1) };
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function webgpuAdapter(): Promise<string | null> {
  // Feature-detect: lib.dom types navigator.gpu as always present, browsers do not.
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<{ info?: { vendor?: string; architecture?: string } } | null> } }).gpu;
  if (!gpu) return null;
  const adapter = await gpu.requestAdapter();
  if (!adapter) return null;
  return `${adapter.info?.vendor ?? "unknown"} ${adapter.info?.architecture ?? ""}`.trim();
}

/** Feeds for chunks [CLS] ids [SEP], padded to the longest chunk. */
function feeds(ort: typeof Ort, enc: Encoding, chunks: readonly Chunk[], tok: WordPieceTokenizer): Record<string, Ort.Tensor> {
  const width = Math.max(...chunks.map((c) => c.end - c.start)) + 2;
  const ids = new BigInt64Array(chunks.length * width);
  const mask = new BigInt64Array(chunks.length * width);
  chunks.forEach((c, row) => {
    const base = row * width;
    ids[base] = BigInt(tok.clsId);
    mask[base] = 1n;
    for (let i = c.start; i < c.end; i++) {
      ids[base + 1 + i - c.start] = BigInt(enc.ids[i] ?? tok.padId);
      mask[base + 1 + i - c.start] = 1n;
    }
    const sep = base + 1 + c.end - c.start;
    ids[sep] = BigInt(tok.sepId);
    mask[sep] = 1n;
  });
  const dims = [chunks.length, width];
  return {
    input_ids: new ort.Tensor("int64", ids, dims),
    attention_mask: new ort.Tensor("int64", mask, dims),
    token_type_ids: new ort.Tensor("int64", new BigInt64Array(ids.length), dims),
  };
}

async function run(cfg: SpikeConfig): Promise<SpikeResult> {
  const threads = cfg.backend === "wasm-mt" ? Math.min(4, navigator.hardwareConcurrency) : 1;
  const env: SpikeEnv = {
    crossOriginIsolated: self.crossOriginIsolated,
    threads: cfg.backend === "webgpu" ? 0 : threads,
    webgpuAdapter: await webgpuAdapter(),
  };
  try {
    if (cfg.backend === "wasm-mt" && !self.crossOriginIsolated) {
      throw new Error("WASM threads need cross-origin isolation");
    }
    if (cfg.backend === "webgpu" && env.webgpuAdapter === null) throw new Error("WebGPU unavailable");
    const ort = (await import(ORT_URL)) as typeof Ort;
    ort.env.wasm.wasmPaths = "/ort/";
    ort.env.wasm.numThreads = threads;

    const base = `/models/${cfg.model}/`;
    const file = `model.${cfg.precision}.onnx`;
    const manifest = (await (await fetch(`${base}manifest.json`)).json()) as Manifest;
    const bytes = await (await fetch(base + file)).arrayBuffer();
    // PRD: weights are verified by hash before load; a mismatch fails closed.
    const hashVerified = (await sha256Hex(bytes)) === manifest.files[file]?.sha256;
    if (!hashVerified) throw new Error("model hash mismatch");
    const vocab = (await (await fetch(`${base}vocab.txt`)).text()).split("\n").slice(0, -1);
    const tok = new WordPieceTokenizer(vocab);

    const t0 = performance.now();
    const session = await ort.InferenceSession.create(new Uint8Array(bytes), {
      executionProviders: [cfg.backend === "webgpu" ? "webgpu" : "wasm"],
      graphOptimizationLevel: "all",
    });
    const loadMs = performance.now() - t0;

    const rows: SpikeRow[] = [];
    for (const t of cfg.texts) {
      const tokenizeMs: number[] = [];
      let enc = tok.encode(t.text);
      for (let i = 0; i < t.runs; i++) {
        const a = performance.now();
        enc = tok.encode(t.text);
        tokenizeMs.push(performance.now() - a);
      }
      const chunks = t.lineWindow === undefined ? chunkTokens(enc.ids.length) : lineWindows(t.text, enc.starts, t.lineWindow);
      const perChunk = chunks.map((c) => feeds(ort, enc, [c], tok));
      const sequential: number[] = [];
      for (let i = 0; i < cfg.warmup + t.runs; i++) {
        const a = performance.now();
        for (const f of perChunk) await session.run(f);
        if (i >= cfg.warmup) sequential.push(performance.now() - a);
      }
      let batchedMs: Stats | undefined;
      if (t.batched) {
        const all = feeds(ort, enc, chunks, tok);
        const batched: number[] = [];
        for (let i = 0; i < cfg.warmup + t.runs; i++) {
          const a = performance.now();
          await session.run(all);
          if (i >= cfg.warmup) batched.push(performance.now() - a);
        }
        batchedMs = stats(batched);
      }
      rows.push({
        label: t.label,
        bytes: t.text.length,
        tokens: enc.ids.length,
        chunks: chunks.length,
        tokenizeMs: stats(tokenizeMs),
        sequentialMs: stats(sequential),
        ...(batchedMs === undefined ? {} : { batchedMs }),
      });
    }
    await session.release();
    return { ok: true, env, modelBytes: bytes.byteLength, hashVerified, loadMs, rows };
  } catch (e) {
    return { ok: false, env, error: e instanceof Error ? e.message : "spike failed" };
  }
}

ctx.onmessage = (e) => {
  void run(e.data).then((r) => {
    ctx.postMessage(r);
  });
};
