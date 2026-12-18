// Side panel view model (FR-TB-11): turns selected text into the deterministic Toolbox output
// for the detected tool. Pure (no DOM, no chrome.*), so it is unit-tested directly; the page
// only renders these sections with textContent.

import { BUILTIN_RULES, compileRules, redact } from "@nearside/engine";
import {
  checkJson,
  checkRedos,
  detectTool,
  explainCron,
  explainRegex,
  formatJson,
  nextRuns,
  parseCron,
  parseRegex,
  decodeJwt,
} from "@nearside/toolbox";
import type { ToolKind } from "@nearside/toolbox";

export type Tone = "info" | "warn" | "error";

export interface Section {
  readonly title: string;
  readonly tone?: Tone;
  /** Plain lines; `indent` levels nest regex explanations. */
  readonly lines?: readonly { readonly text: string; readonly indent?: number }[];
  /** Preformatted block (formatted JSON, decoded header). */
  readonly code?: string;
}

export interface PanelView {
  readonly tool: ToolKind | "unknown";
  readonly heading: string;
  readonly sections: readonly Section[];
}

/** Toolbox input is capped like a paste; larger selections are not explained in the panel. */
export const MAX_PANEL_INPUT = 200_000;

export { SELECTION_KEY } from "./protocol.js";

const rules = compileRules(BUILTIN_RULES);

const TOOL_NAMES: Readonly<Record<ToolKind, string>> = {
  jwt: "JWT",
  json: "JSON",
  cron: "Cron expression",
  regex: "Regular expression",
};

/**
 * FR-TB-6: Toolbox inputs run through the Redact detector. Only types are reported; the panel
 * never echoes a matched value back.
 */
function sensitivity(text: string): Section | undefined {
  const types = [...new Set(redact(text, { rules }).findings.filter((f) => f.action === "redact").map((f) => f.type))];
  if (types.length === 0) return undefined;
  return {
    title: "Sensitive values",
    tone: "warn",
    lines: [
      { text: `This selection contains what looks like: ${types.join(", ")}.` },
      { text: "It was decoded on this device only and is not stored. Rotate it if it was exposed." },
    ],
  };
}

function lines(texts: readonly string[]): { text: string }[] {
  return texts.map((text) => ({ text }));
}

function jwtSections(input: string, now: Date): Section[] {
  const r = decodeJwt(input, Math.floor(now.getTime() / 1000));
  const warnings: Section[] = r.warnings.length
    ? [{ title: "Warnings", tone: r.warnings.some((w) => w.severity === "high") ? "error" : "warn", lines: lines(r.warnings.map((w) => w.message)) }]
    : [];
  if (!r.ok) return [...warnings, { title: "Could not decode", tone: "error", lines: lines([r.error]) }];
  const claims = r.claims.map((c) => {
    const value = typeof c.value === "string" ? c.value : JSON.stringify(c.value);
    const date = c.date ? ` (${c.date.iso}, ${c.date.relative})` : "";
    const meaning = c.meaning ?? "custom claim";
    return { text: `${c.name}: ${value}${date} — ${meaning}` };
  });
  return [
    ...warnings,
    { title: "Header", code: JSON.stringify(r.header, null, 2) },
    { title: "Claims", lines: claims },
    {
      title: "Signature",
      tone: "info",
      lines: lines([`Algorithm ${r.alg}. Not verified here: verify it with a key in the Toolbox JWT page.`]),
    },
  ];
}

function jsonSections(input: string): Section[] {
  const check = checkJson(input);
  if (!check.ok) {
    const e = check.error;
    return [{ title: "Invalid JSON", tone: "error", lines: lines([`Line ${String(e.line)}, column ${String(e.column)}: ${e.message}`]) }];
  }
  const formatted = formatJson(input);
  const sections: Section[] = [
    { title: "Summary", lines: lines([`${String(check.stats.keys)} keys, nesting depth ${String(check.stats.maxDepth)}.`]) },
  ];
  if (check.warnings.length) {
    sections.push({ title: "Warnings", tone: "warn", lines: lines(check.warnings.map((w) => `${w.path}: ${w.message}`)) });
  }
  if (formatted.ok) sections.push({ title: "Formatted", code: formatted.text });
  return sections;
}

function cronSections(input: string, now: Date): Section[] {
  const parsed = parseCron(input);
  if (!parsed.ok) return [{ title: "Invalid cron expression", tone: "error", lines: lines([parsed.error]) }];
  const spec = parsed.spec;
  const local = nextRuns(spec, now, 5, "local").map((d) => d.toString());
  const utc = nextRuns(spec, now, 5, "utc").map((d) => d.toISOString());
  return [
    { title: "Meaning", lines: lines([explainCron(spec)]) },
    { title: "Dialect", lines: lines([spec.dialect + (spec.timeZone ? ` (time zone ${spec.timeZone})` : "")]) },
    { title: "Next runs (local time)", lines: lines(local.length ? local : ["No upcoming runs."]) },
    { title: "Next runs (UTC)", lines: lines(utc.length ? utc : ["No upcoming runs."]) },
  ];
}

function regexSections(input: string, flags: string | undefined): Section[] {
  const parsed = parseRegex(input);
  if (!parsed.ok) return [{ title: "Invalid pattern", tone: "error", lines: lines([parsed.error]) }];
  const redos = checkRedos(parsed.ast);
  const sections: Section[] = [
    { title: "Explanation", lines: explainRegex(parsed.ast).map((l) => ({ text: l.text, indent: l.depth })) },
  ];
  if (flags) sections.push({ title: "Flags", lines: lines([flags]) });
  if (redos.length) {
    sections.push({
      title: "Catastrophic backtracking risk",
      tone: redos.some((w) => w.severity === "high") ? "error" : "warn",
      lines: lines(redos.map((w) => w.message)),
    });
  }
  return sections;
}

/** `forced` overrides auto-detection when the user picks a tool in the panel. */
export function buildPanelView(selection: string, now: Date, forced?: ToolKind): PanelView {
  if (selection.length > MAX_PANEL_INPUT) {
    return {
      tool: "unknown",
      heading: "Selection too large",
      sections: [{ title: "Too large", tone: "warn", lines: lines(["Open the Toolbox page for inputs over 200 KB."]) }],
    };
  }
  const detected = detectTool(selection);
  const tool = forced ?? detected?.tool;
  const input = detected && detected.tool === tool ? detected.input : selection.trim();
  const sensitive = sensitivity(selection);
  const pre = sensitive ? [sensitive] : [];
  switch (tool) {
    case "jwt":
      return { tool, heading: TOOL_NAMES.jwt, sections: [...pre, ...jwtSections(input, now)] };
    case "json":
      return { tool, heading: TOOL_NAMES.json, sections: [...pre, ...jsonSections(input)] };
    case "cron":
      return { tool, heading: TOOL_NAMES.cron, sections: [...pre, ...cronSections(input, now)] };
    case "regex":
      return { tool, heading: TOOL_NAMES.regex, sections: [...pre, ...regexSections(input, detected?.flags)] };
    default:
      return {
        tool: "unknown",
        heading: "Not recognised",
        sections: [
          ...pre,
          {
            title: "Nothing to explain",
            tone: "info",
            lines: lines(["Select a JWT, JSON, a cron expression or a regular expression, or pick a tool above."]),
          },
        ],
      };
  }
}
