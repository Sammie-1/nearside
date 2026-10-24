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
  planRedaction,
  assignPlaceholders,
  valuesToKey,
  USER_DETECTOR,
  CONFIRMABLE_TYPES,
  EMPTY_SCOPE,
  plainValueKey,
  type RedactOptions,
  type RedactResult,
  type RedactionPlan,
  type ExtraSpan,
  type ConfirmableType,
  type Edit,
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
export { utf8Encode, utf8Decode } from "./utf8.js";
export {
  Vault,
  VaultError,
  MemoryVaultStore,
  DEFAULT_TTL_MS,
  MAX_TTL_MS,
  type ScopeInfo,
  type ScopeRecord,
  type VaultCrypto,
  type VaultEntry,
  type VaultKey,
  type VaultKeys,
  type VaultOptions,
  type VaultStore,
} from "./vault.js";
export { rehydrate, type Rehydration, type Segment, type SegmentKind } from "./rehydrate.js";
export {
  argmaxLabels,
  decodeNer,
  trimSpan,
  wordStarts,
  NER_LABELS,
  NER_TYPES,
  type NerSpan,
  type NerType,
} from "./ner.js";
export {
  runModelPass,
  MODEL_DETECTOR,
  MODEL_WINDOW,
  MIN_MODEL_CHARS,
  type ModelRunner,
  type ModelSuggestion,
  type ModelPassResult,
} from "./model-pass.js";
