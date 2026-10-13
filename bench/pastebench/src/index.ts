// Public API for other workspace packages (the Playwright harness).
export { generate, DEFAULT_OPTIONS, GENERATOR_VERSION } from "./generate.js";
export type { GenerateOptions } from "./generate.js";
export { TYPE_SEVERITY, severityOf, validateDoc, SCHEMA_VERSION } from "./schema.js";
export type { GoldSpan, PasteDoc, Split, ContentKind } from "./schema.js";
export { compose, evaluateGate, interleave } from "./gate-eval.js";
export type { GateReport, TokenCounter } from "./gate-eval.js";
