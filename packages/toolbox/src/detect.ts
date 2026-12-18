// Which tool does a selection belong to? (FR-TB-11: "Explain with Nearside" auto-detects.)
// Deterministic: a candidate counts only when the real parser accepts it, so detection never
// claims a tool the panel then cannot render.

import { parseCron } from "./cron.js";
import { checkJson } from "./json.js";
import { decodeJwt } from "./jwt.js";
import { parseRegex } from "./regex.js";

export type ToolKind = "jwt" | "json" | "cron" | "regex";

export interface Detection {
  readonly tool: ToolKind;
  /** The input for that tool: e.g. a JWT without "Bearer ", a regex without its slashes. */
  readonly input: string;
  /** Regex flags from a `/source/flags` literal. */
  readonly flags?: string;
}

const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;
const CRON_FIELD = /^[0-9A-Za-z*?/,#-]+$/;
const TZ_PREFIX = /^(?:CRON_)?TZ=\S+$/;
const REGEX_LITERAL = /^\/(.+)\/([dgimsuvy]*)$/s;
/** Evidence that text is a pattern and not prose that happens to be a valid regex. */
const REGEX_SIGNAL = /\\[dDwWsSbBpP]|\[[^\]]+\]|\(\?(?:[:=!]|<[=!a-zA-Z])|\.[*+]|\{\d+(?:,\d*)?\}/;

/** Recognises a JWT, JSON document, cron expression or regex; undefined for anything else. */
export function detectTool(selection: string): Detection | undefined {
  const text = selection.trim();
  if (text === "") return undefined;

  const token = text.replace(/^bearer\s+/i, "");
  if (JWT_SHAPE.test(token) && decodeJwt(token).ok) return { tool: "jwt", input: token };

  if ((text.startsWith("{") || text.startsWith("[")) && checkJson(text).ok) return { tool: "json", input: text };

  const fields = text.split(/\s+/);
  const cronFields = TZ_PREFIX.test(fields[0] ?? "") ? fields.slice(1) : fields;
  if (
    cronFields.length >= 5 &&
    cronFields.length <= 7 &&
    cronFields.every((f) => CRON_FIELD.test(f)) &&
    parseCron(text).ok
  ) {
    return { tool: "cron", input: text };
  }

  const literal = REGEX_LITERAL.exec(text);
  if (literal?.[1] !== undefined && parseRegex(literal[1]).ok) {
    return { tool: "regex", input: literal[1], flags: literal[2] ?? "" };
  }
  // Bare patterns: need regex syntax, and no sentence-like spacing without any escapes.
  const words = text.split(/\s+/).length;
  if (REGEX_SIGNAL.test(text) && !(words > 3 && !text.includes("\\")) && parseRegex(text).ok) {
    return { tool: "regex", input: text };
  }
  return undefined;
}
