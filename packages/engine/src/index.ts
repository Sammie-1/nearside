// Public API of @nearside/engine.

export * from "./types.js";
export * from "./placeholder.js";
export * from "./validators.js";
export * from "./base64url.js";
export { findRe2Issues, type Re2Issue } from "./re2.js";
export {
  compileRule,
  compileRules,
  runRules,
  RuleCompileError,
  type CompiledRule,
} from "./rule-engine.js";
export { overlaps, resolveOverlaps } from "./fusion.js";
export {
  redact,
  EMPTY_SCOPE,
  plainValueKey,
  type RedactOptions,
  type RedactResult,
  type ScopeState,
  type ValueKeyFn,
} from "./redact.js";
export { BUILTIN_RULES } from "./rules/index.js";
export {
  WordPieceTokenizer,
  chunkTokens,
  type Chunk,
  type Encoding,
  type TokenizerOptions,
} from "./tokenizer.js";
export {
  gateLine,
  gateLines,
  buildModelInput,
  toOriginalSpan,
  lineWindows,
  type TokenWindow,
  type GateReason,
  type GatedLine,
  type InputPiece,
  type MaskSpan,
  type ModelInput,
} from "./gate.js";
