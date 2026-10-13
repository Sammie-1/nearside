// M0 runtime spike (Gate 1): messages between the spike page and the model worker.

export type ModelName = "bert-mini" | "bert-tiny";
export type Backend = "wasm-1t" | "wasm-mt" | "webgpu";
export type Precision = "int8" | "fp32";

export interface SpikeText {
  readonly label: string;
  readonly text: string;
  readonly runs: number;
  /** Also time one batched call over all chunks (padded to the longest). */
  readonly batched: boolean;
  /**
   * Line-aligned windows of this many tokens (engine lineWindows, RQ6 gated input) instead of
   * FR-DET-2's 512-token chunks with 64 overlap.
   */
  readonly lineWindow?: number;
}

export interface SpikeConfig {
  readonly model: ModelName;
  readonly backend: Backend;
  readonly precision: Precision;
  readonly warmup: number;
  readonly texts: readonly SpikeText[];
}

export interface Stats {
  readonly n: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
}

export interface SpikeRow {
  readonly label: string;
  readonly bytes: number;
  readonly tokens: number;
  readonly chunks: number;
  readonly tokenizeMs: Stats;
  /** All chunks, one session.run per chunk. */
  readonly sequentialMs: Stats;
  readonly batchedMs?: Stats;
}

export interface SpikeEnv {
  readonly crossOriginIsolated: boolean;
  readonly threads: number;
  readonly webgpuAdapter: string | null;
}

export type SpikeResult =
  | {
      readonly ok: true;
      readonly env: SpikeEnv;
      readonly modelBytes: number;
      readonly hashVerified: boolean;
      readonly loadMs: number;
      readonly rows: readonly SpikeRow[];
    }
  | { readonly ok: false; readonly env: SpikeEnv; readonly error: string };
