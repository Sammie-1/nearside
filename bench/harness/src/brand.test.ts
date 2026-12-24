// Brand checks: every text/background pair in site/brand/brand.css meets WCAG 2.2 AA, the
// in-page UI (which cannot load that file into its closed shadow root) uses the same colours,
// and the website's demo shows what the real engine and parsers return.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BUILTIN_RULES, compileRules } from "@nearside/engine";
import { analyzeSql, checkJson, checkRedos, explainCron, parseCron, parseRegex, parseSql } from "@nearside/toolbox";
import { loadSqlParser } from "@nearside/toolbox/sql-load";
import { ScrubSession } from "../../../packages/webapp/src/session.js";

const read = (p: string): string => readFileSync(fileURLToPath(new URL(`../../../${p}`, import.meta.url)), "utf8").replace(/\r\n/g, "\n");
const css = read("site/brand/brand.css");

type Theme = Readonly<Record<string, string>>;
function theme(selector: string): Theme {
  const at = css.indexOf(selector);
  expect(at, selector).toBeGreaterThan(-1);
  const block = css.slice(css.indexOf("{", at) + 1);
  const body = block.slice(0, block.indexOf("\n  }") === -1 ? undefined : Math.min(...[block.indexOf("\n}"), block.indexOf("\n  }")].filter((i) => i > 0)));
  return Object.fromEntries([...body.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1] ?? "", m[2] ?? ""]));
}
const light = theme(":root {");
const dark = theme('@media (prefers-color-scheme: dark) {\n  :root');
const site = theme(':root[data-theme="dark"]');

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const GROUNDS = ["bg", "surface", "field"];
const TEXT_PAIRS: readonly (readonly [string, string])[] = [
  ...["text", "text-muted", "danger", "notice", "ok"].flatMap((t) => GROUNDS.map((g) => [t, g] as const)),
  ["accent-ink", "accent"],
  ["accent-ink", "accent-hover"],
];
const UI_PAIRS: readonly (readonly [string, string])[] = ["accent", "control"].flatMap((t) => GROUNDS.map((g) => [t, g] as const));

describe("brand colours", () => {
  it.each([["light", light], ["dark", dark]] as const)("%s meets WCAG AA", (_name, t) => {
    for (const [fg, bg] of TEXT_PAIRS) expect(contrast(t[fg] ?? "", t[bg] ?? ""), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    for (const [fg, bg] of UI_PAIRS) expect(contrast(t[fg] ?? "", t[bg] ?? ""), `${fg} on ${bg}`).toBeGreaterThanOrEqual(3);
  });

  it("the website's forced dark theme equals the dark theme", () => {
    expect(site).toEqual(dark);
  });

  it("the in-page UI uses only brand colours", () => {
    const ui = read("packages/extension/src/content/ui.ts");
    const allowed = new Set([...Object.values(light), ...Object.values(dark)]);
    const used = [...ui.matchAll(/#[0-9a-f]{6}\b/gi)].map((m) => m[0].toLowerCase());
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((c) => !allowed.has(c))).toEqual([]);
  });
});

describe("website demo is real output", () => {
  const html = read("site/index.html");
  const text = (id: string): string => {
    const m = new RegExp(`id="${id}"[^>]*>([\\s\\S]*?)</(?:pre|td|code)>`).exec(html);
    return (m?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
  };

  it("the paste, what the site receives and the restored answer", () => {
    const s = new ScrubSession(compileRules(BUILTIN_RULES));
    expect(s.commit(text("view-copy")).sanitized).toBe(text("view-sent"));
    const answer = text("answer-raw");
    expect(answer).toContain("<DB_PASSWORD_1>");
    expect(s.restore(answer).text).toBe(text("view-read"));
  });

  it("the Toolbox examples", async () => {
    const json = checkJson(text("in-json"));
    expect(json.ok ? "" : `Line ${String(json.error.line)}, column ${String(json.error.column)}: ${json.error.message}`).toBe(text("out-json"));
    const cron = parseCron(text("in-cron"), "unix");
    expect(cron.ok ? explainCron(cron.spec) : "").toBe(text("out-cron"));
    const regex = parseRegex(text("in-regex"));
    expect(regex.ok ? checkRedos(regex.ast)[0]?.message : "").toBe(text("out-regex"));
    const parser = await loadSqlParser("postgresql");
    const sql = parseSql(text("in-sql"), "postgresql", parser);
    expect(sql.ok ? analyzeSql(sql.statements, parser, "postgresql")[0]?.risks[0]?.message : "").toBe(text("out-sql"));
  });
});
