import { fileURLToPath } from "node:url";

export const HARNESS_ROOT = fileURLToPath(new URL("..", import.meta.url));
export const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
export const RESULTS_DIR = fileURLToPath(new URL("../../results/", import.meta.url));
export const ENGINE_SRC = fileURLToPath(new URL("../../../packages/engine/src/index.ts", import.meta.url));
/** Exported by packages/model/export_onnx.py (git-ignored). */
export const MODEL_ARTIFACTS = fileURLToPath(new URL("../../../packages/model/artifacts/", import.meta.url));
export const ORT_DIST = fileURLToPath(new URL("../node_modules/onnxruntime-web/dist/", import.meta.url));

export const PORT = Number(process.env.HARNESS_PORT ?? 4317);
export const BASE_URL = `http://127.0.0.1:${String(PORT)}`;

/** Mock AI sites, one per editor family used by the launch sites. */
export const SITES = ["textarea", "prosemirror", "lexical"] as const;
export type SiteName = (typeof SITES)[number];
