import type { Rule } from "../types.js";
import { CLOUD_KEY_RULES } from "./cloud-keys.js";

/** Every built-in rule, in evaluation order. */
export const BUILTIN_RULES: readonly Rule[] = [...CLOUD_KEY_RULES];
