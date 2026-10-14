// Public API of @nearside/adapters: the launch-site adapters (PRD: chatgpt.com, claude.ai,
// gemini.google.com, copilot.microsoft.com, perplexity.ai), their schema and URL matching.

import chatgpt from "../sites/chatgpt.json" with { type: "json" };
import claude from "../sites/claude.json" with { type: "json" };
import copilot from "../sites/copilot.json" with { type: "json" };
import gemini from "../sites/gemini.json" with { type: "json" };
import perplexity from "../sites/perplexity.json" with { type: "json" };
import { assertAdapter } from "./schema.js";
import type { SiteAdapter } from "./schema.js";

export * from "./schema.js";
export * from "./match.js";

/** Bundled adapters, validated at load: a broken adapter fails the build and the tests. */
export const SITE_ADAPTERS: readonly SiteAdapter[] = [chatgpt, claude, gemini, copilot, perplexity].map(assertAdapter);
