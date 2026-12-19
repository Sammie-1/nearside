// Regex engines by flavour (FR-TB-3), loaded on demand. Separate entry
// (@nearside/toolbox/regex-engines): importing it pulls the PCRE2 and RE2 WebAssembly builds
// into the bundle, so only the regex worker imports it, with code splitting.
// Third-party engines, pinned and reviewed: pcre2-wasm 10.49.3 (MIT, WASM embedded in the
// module) and re2-wasm 1.0.2 (Apache-2.0; patched to avoid the Function constructor, see
// patches/). Neither makes network requests beyond loading its own .wasm file.

import type { MatchResult, RegexMatch } from "./regex.js";
import { javascriptEngine, pythonEngine } from "./regex-flavors.js";
import type { FlavorEngine, RegexFlavor } from "./regex-flavors.js";

// ── RE2 ───────────────────────────────────────────────────────────────────────────────────

interface Re2Exec extends Array<string | undefined> {
  index: number;
  groups?: Record<string, string>;
}
interface Re2Instance {
  lastIndex: number;
  exec(input: string): Re2Exec | null;
  replace(input: string, replacement: string): string;
}
type Re2Ctor = new (pattern: string, flags?: string) => Re2Instance;
interface EmscriptenModule {
  calledRun?: boolean;
  onRuntimeInitialized?: () => void;
}

const RE2_FLAGS = /^[gimsuy]*$/;

function re2Engine(RE2: Re2Ctor): FlavorEngine {
  return {
    flavor: "re2",
    run(source, flags, text, limit, replacement) {
      const notes = ["RE2 matches in linear time: no catastrophic backtracking (no ReDoS), but also no backreferences or lookaround."];
      if (!RE2_FLAGS.test(flags)) return { result: { ok: false, error: `RE2 flags are g, i, m, s, u and y, not "${flags}".` }, notes };
      const base = [...new Set(`${flags.replace(/g/g, "")}u`)].join("");
      let re: Re2Instance;
      try {
        re = new RE2(source, `${base}g`);
      } catch (e) {
        return { result: { ok: false, error: e instanceof Error ? e.message : "invalid pattern" }, notes };
      }
      const matches: RegexMatch[] = [];
      let truncated = false;
      for (let m = re.exec(text); m; m = re.exec(text)) {
        if (matches.length >= limit) {
          truncated = true;
          break;
        }
        const whole = m[0] ?? "";
        matches.push({ index: m.index, end: m.index + whole.length, text: whole, groups: m.slice(1), named: { ...(m.groups ?? {}) } });
        if (whole === "") {
          // Step past an empty match without splitting a surrogate pair.
          const code = text.charCodeAt(re.lastIndex);
          re.lastIndex += code >= 0xd800 && code <= 0xdbff ? 2 : 1;
          if (re.lastIndex > text.length) break;
        }
      }
      const result: MatchResult =
        replacement === undefined
          ? { ok: true, matches, truncated }
          : { ok: true, matches, truncated, replaced: new RE2(source, flags.includes("g") ? `${base}g` : base).replace(text, replacement) };
      return { result, notes };
    },
  };
}

async function loadRe2(): Promise<FlavorEngine> {
  type Mod = { RE2?: Re2Ctor; default?: { RE2?: Re2Ctor } };
  const glue = (await import("re2-wasm/build/wasm/re2.js")) as unknown as EmscriptenModule & { default?: EmscriptenModule };
  const runtime = glue.default ?? glue;
  // The Emscripten runtime compiles the WebAssembly asynchronously in browsers.
  if (!runtime.calledRun) {
    await new Promise<void>((resolve) => {
      const previous = runtime.onRuntimeInitialized;
      runtime.onRuntimeInitialized = () => {
        previous?.();
        resolve();
      };
    });
  }
  const mod = (await import("re2-wasm")) as unknown as Mod;
  const RE2 = mod.RE2 ?? mod.default?.RE2;
  if (!RE2) throw new Error("RE2 engine unavailable");
  return re2Engine(RE2);
}

// ── PCRE2 ─────────────────────────────────────────────────────────────────────────────────

interface PcreMatch {
  readonly match: string;
  readonly index: number;
  readonly groups: readonly (string | null | undefined)[];
  readonly namedGroups?: Readonly<Record<string, string | null | undefined>>;
}
interface PcreRegex {
  matchAll(subject: string): PcreMatch[];
  replace(subject: string, replacement: string): string;
  replaceAll(subject: string, replacement: string): string;
  destroy(): void;
}
interface PcreApi {
  compile(pattern: string, flags?: number): PcreRegex;
}
interface PcreModule {
  createPCRE2(): Promise<PcreApi>;
  FLAGS: Readonly<Record<string, number>>;
}

const PCRE_FLAG_NAMES: Readonly<Record<string, string>> = { i: "CASELESS", m: "MULTILINE", s: "DOTALL", x: "EXTENDED", U: "UNGREEDY", n: "NO_AUTO_CAPTURE" };

function pcreEngine(api: PcreApi, FLAGS: PcreModule["FLAGS"]): FlavorEngine {
  return {
    flavor: "pcre",
    run(source, flags, text, limit, replacement) {
      let bits = (FLAGS.UTF ?? 0) | (FLAGS.UCP ?? 0);
      for (const f of flags) {
        if (f === "g") continue;
        const name = PCRE_FLAG_NAMES[f];
        if (name === undefined) return { result: { ok: false, error: `PCRE flags are g, i, m, s, x, U and n, not "${f}".` }, notes: [] };
        bits |= FLAGS[name] ?? 0;
      }
      let re: PcreRegex | undefined;
      try {
        re = api.compile(source, bits);
        const all = re.matchAll(text);
        const matches: RegexMatch[] = all.slice(0, limit).map((m) => ({
          index: m.index,
          end: m.index + m.match.length,
          text: m.match,
          groups: m.groups.map((g) => g ?? undefined),
          named: Object.fromEntries(Object.entries(m.namedGroups ?? {}).map(([k, v]) => [k, v ?? undefined])),
        }));
        const truncated = all.length > limit;
        const result: MatchResult =
          replacement === undefined
            ? { ok: true, matches, truncated }
            : { ok: true, matches, truncated, replaced: flags.includes("g") ? re.replaceAll(text, replacement) : re.replace(text, replacement) };
        return { result, notes: [] };
      } catch (e) {
        return { result: { ok: false, error: e instanceof Error ? e.message : "PCRE2 error" }, notes: [] };
      } finally {
        re?.destroy();
      }
    },
  };
}

async function loadPcre(): Promise<FlavorEngine> {
  const mod = (await import("pcre2-wasm")) as unknown as PcreModule;
  return pcreEngine(await mod.createPCRE2(), mod.FLAGS);
}

// ── Loader ────────────────────────────────────────────────────────────────────────────────

const cache = new Map<RegexFlavor, Promise<FlavorEngine>>();

export function loadRegexEngine(flavor: RegexFlavor): Promise<FlavorEngine> {
  let p = cache.get(flavor);
  if (!p) {
    p =
      flavor === "javascript"
        ? Promise.resolve(javascriptEngine)
        : flavor === "python"
          ? Promise.resolve(pythonEngine)
          : flavor === "re2"
            ? loadRe2()
            : loadPcre();
    // A failed load (e.g. WebAssembly unavailable) must not stick: allow a retry.
    p.catch(() => cache.delete(flavor));
    cache.set(flavor, p);
  }
  return p;
}
