// NER model v1 loader for the engine worker (FR-DET-2; docs/model/ner-v1.md). Loads the
// packaged ONNX Runtime Web (WASM, threads when cross-origin isolated) and the packaged model,
// after checking each file's SHA-256 and the label order (PRD: model weights are verified by
// hash before load). Any failure leaves the model unavailable: the extension stays
// rules-only, never less safe. Nothing is fetched from outside the extension package.

import type * as Ort from "onnxruntime-web";
import { NER_LABELS, WordPieceTokenizer } from "@nearside/engine";
import type { ModelRunner } from "@nearside/engine";

export interface LoadedModel {
  readonly name: string;
  readonly tokenizer: WordPieceTokenizer;
  readonly run: ModelRunner;
}

interface ModelMeta {
  readonly model: string;
  readonly labels: readonly string[];
  readonly files: Readonly<Record<string, string>>;
}

interface WorkerGlobals {
  readonly location: { readonly href: string };
  readonly crossOriginIsolated: boolean;
  readonly navigator: { readonly hardwareConcurrency: number };
  readonly crypto: { readonly subtle: { digest(alg: "SHA-256", data: ArrayBuffer): Promise<ArrayBuffer> } };
}
const g = self as unknown as WorkerGlobals;

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await g.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function packaged(url: URL, expected: string | undefined): Promise<ArrayBuffer> {
  const bytes = await (await fetch(url)).arrayBuffer();
  if (expected === undefined || (await sha256Hex(bytes)) !== expected) throw new Error("model file failed its hash check");
  return bytes;
}

export async function loadModel(): Promise<LoadedModel> {
  const base = new URL("models/ner-v1/", g.location.href);
  const res = await fetch(new URL("model.json", base));
  if (!res.ok) throw new Error("no model in this build");
  const meta = (await res.json()) as ModelMeta;
  if (JSON.stringify(meta.labels) !== JSON.stringify(NER_LABELS)) throw new Error("model labels do not match the decoder");
  const [weights, vocabBytes] = await Promise.all([
    packaged(new URL("model.int8.onnx", base), meta.files["model.int8.onnx"]),
    packaged(new URL("vocab.txt", base), meta.files["vocab.txt"]),
  ]);
  const vocab = new TextDecoder().decode(vocabBytes).split("\n").slice(0, -1);
  const tokenizer = new WordPieceTokenizer(vocab);

  // A variable URL keeps esbuild from bundling ORT: it is loaded from the package as-is.
  const ortUrl = new URL("ort/ort.wasm.min.mjs", g.location.href).href;
  const ort = (await import(ortUrl)) as typeof Ort;
  ort.env.wasm.wasmPaths = new URL("ort/", g.location.href).href;
  ort.env.wasm.numThreads = g.crossOriginIsolated ? Math.min(4, g.navigator.hardwareConcurrency) : 1;
  const session = await ort.InferenceSession.create(new Uint8Array(weights), {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });

  const run: ModelRunner = async (ids) => {
    const n = ids.length;
    const big = BigInt64Array.from(ids, (v) => BigInt(v));
    const ones = new BigInt64Array(n).fill(1n);
    const out = await session.run({
      input_ids: new ort.Tensor("int64", big, [1, n]),
      attention_mask: new ort.Tensor("int64", ones, [1, n]),
      token_type_ids: new ort.Tensor("int64", new BigInt64Array(n), [1, n]),
    });
    const logits = out.logits;
    if (!logits || !(logits.data instanceof Float32Array)) throw new Error("unexpected model output");
    return logits.data;
  };
  return { name: meta.model, tokenizer, run };
}
