// Cron tool (FR-TB-5; PRD § Toolbox): parse Unix 5-field, Kubernetes CronJob, Quartz 6/7-field
// and AWS EventBridge expressions, compute the next runs in UTC or local time, and explain the
// schedule in plain English, deterministically. The Toolbox model may only rephrase this
// explanation, and its text is checked against the computed runs. Pure and DOM-free.

export type CronDialect = "unix" | "k8s" | "quartz" | "aws";

/** Day-of-month: plain values plus Quartz/AWS specials. */
export interface DomSpec {
  readonly any: boolean;
  readonly values: ReadonlySet<number>;
  /** `L` (offset 0) or `L-n`: n days before the last day of the month. */
  readonly last?: number;
  /** `nW`: weekday nearest to day n, within the month. */
  readonly nearestWeekday?: number;
  /** `LW`: last weekday (Mon–Fri) of the month. */
  readonly lastWeekday?: boolean;
}

/** Day-of-week, normalised to 0 = Sunday … 6 = Saturday. */
export interface DowSpec {
  readonly any: boolean;
  readonly values: ReadonlySet<number>;
  /** `5L` (Quartz numbering): last such weekday of the month. */
  readonly last?: ReadonlySet<number>;
  /** `6#3`: [weekday, n] — the nth such weekday of the month. */
  readonly nth?: readonly (readonly [number, number])[];
}

export interface CronSpec {
  readonly dialect: CronDialect;
  readonly expression: string;
  /** Raw field texts, for the explanation. */
  readonly raw: Readonly<Record<string, string>>;
  readonly seconds?: ReadonlySet<number>;
  readonly minutes: ReadonlySet<number>;
  readonly hours: ReadonlySet<number>;
  readonly dom: DomSpec;
  readonly months: ReadonlySet<number>;
  readonly dow: DowSpec;
  readonly years?: ReadonlySet<number>;
  /** Kubernetes `CRON_TZ=` / `TZ=` prefix, if any (reported; runs are in UTC or local time). */
  readonly timeZone?: string;
}

export type CronParseResult = { readonly ok: true; readonly spec: CronSpec } | { readonly ok: false; readonly error: string };

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MACROS: Readonly<Record<string, string>> = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
};

class CronError extends Error {}

interface FieldDef {
  readonly name: string;
  readonly min: number;
  readonly max: number;
  readonly names?: readonly string[];
  /** Value names map to `index + nameBase`. */
  readonly nameBase?: number;
}

function parseNumber(token: string, f: FieldDef): number {
  const upper = token.toUpperCase();
  if (f.names) {
    const i = f.names.indexOf(upper);
    if (i >= 0) return i + (f.nameBase ?? 0);
  }
  if (!/^\d+$/.test(token)) throw new CronError(`${f.name}: "${token}" is not a number`);
  const n = Number(token);
  if (n < f.min || n > f.max) throw new CronError(`${f.name}: ${String(n)} is outside ${String(f.min)}–${String(f.max)}`);
  return n;
}

/** `*`, `a`, `a-b`, `*\/s`, `a/s`, `a-b/s`, comma lists. */
function parseList(text: string, f: FieldDef): Set<number> {
  const out = new Set<number>();
  for (const part of text.split(",")) {
    if (part === "") throw new CronError(`${f.name}: empty list item`);
    const [range = "", stepText] = part.split("/");
    let step = 1;
    if (stepText !== undefined) {
      if (!/^\d+$/.test(stepText) || Number(stepText) === 0) throw new CronError(`${f.name}: bad step "${stepText}"`);
      step = Number(stepText);
    }
    let lo: number;
    let hi: number;
    if (range === "*") {
      [lo, hi] = [f.min, f.max];
    } else if (range.includes("-")) {
      const [a = "", b = ""] = range.split("-");
      [lo, hi] = [parseNumber(a, f), parseNumber(b, f)];
      if (lo > hi) throw new CronError(`${f.name}: range ${range} runs backwards`);
    } else {
      lo = parseNumber(range, f);
      hi = stepText === undefined ? lo : f.max;
    }
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

function parseDom(text: string, dialect: CronDialect): DomSpec {
  const f: FieldDef = { name: "day of month", min: 1, max: 31 };
  if (text === "*" || (text === "?" && dialect !== "unix" && dialect !== "k8s")) return { any: true, values: new Set() };
  const quartzLike = dialect === "quartz" || dialect === "aws";
  if (quartzLike) {
    if (text === "L") return { any: false, values: new Set(), last: 0 };
    if (text === "LW") return { any: false, values: new Set(), lastWeekday: true };
    const lastOff = /^L-(\d+)$/.exec(text);
    if (lastOff) return { any: false, values: new Set(), last: Number(lastOff[1]) };
    const w = /^(\d+)W$/.exec(text);
    if (w) return { any: false, values: new Set(), nearestWeekday: parseNumber(w[1] ?? "", f) };
  }
  return { any: false, values: parseList(text, f) };
}

function parseDow(text: string, dialect: CronDialect): DowSpec {
  const quartzLike = dialect === "quartz" || dialect === "aws";
  // Unix: 0–7 (0 and 7 are Sunday), names SUN–SAT. Quartz/AWS: 1–7 = SUN–SAT.
  const f: FieldDef = quartzLike
    ? { name: "day of week", min: 1, max: 7, names: DAYS, nameBase: 1 }
    : { name: "day of week", min: 0, max: 7, names: DAYS, nameBase: 0 };
  const norm = (n: number): number => (quartzLike ? n - 1 : n % 7);
  if (text === "*" || (text === "?" && quartzLike)) return { any: true, values: new Set() };
  if (quartzLike) {
    const last = /^(\w+)L$/.exec(text);
    if (last) return { any: false, values: new Set(), last: new Set([norm(parseNumber(last[1] ?? "", f))]) };
    if (text.includes("#")) {
      const nth = text.split(",").map((p) => {
        const m = /^(\w+)#([1-5])$/.exec(p);
        if (!m) throw new CronError(`day of week: bad "#" item "${p}"`);
        return [norm(parseNumber(m[1] ?? "", f)), Number(m[2])] as const;
      });
      return { any: false, values: new Set(), nth };
    }
  }
  return { any: false, values: new Set([...parseList(text, f)].map(norm)) };
}

/** Detects the dialect from the shape of the expression. */
export function detectDialect(expression: string): CronDialect {
  const e = expression.trim();
  if (/^cron\(.*\)$/i.test(e)) return "aws";
  if (/^(CRON_TZ|TZ)=/.test(e)) return "k8s";
  const n = e.split(/\s+/).length;
  return n >= 6 ? "quartz" : "unix";
}

export function parseCron(expression: string, dialect: CronDialect = detectDialect(expression)): CronParseResult {
  try {
    let e = expression.trim();
    let timeZone: string | undefined;
    if (dialect === "aws") {
      const m = /^cron\((.*)\)$/i.exec(e);
      if (m) e = (m[1] ?? "").trim();
    }
    const tz = /^(?:CRON_TZ|TZ)=(\S+)\s+(.*)$/.exec(e);
    if (tz) {
      if (dialect !== "k8s" && dialect !== "unix") throw new CronError("a CRON_TZ prefix is only valid in Unix/Kubernetes cron");
      [timeZone, e] = [tz[1], tz[2] ?? ""];
    }
    const macro = MACROS[e.toLowerCase()];
    if (e.toLowerCase() === "@reboot") throw new CronError("@reboot runs at startup, not on a schedule");
    if (macro !== undefined) {
      if (dialect === "quartz" || dialect === "aws") throw new CronError(`${e} is Unix cron syntax`);
      e = macro;
    }
    const f = e.split(/\s+/);
    const minute: FieldDef = { name: "minute", min: 0, max: 59 };
    const hour: FieldDef = { name: "hour", min: 0, max: 23 };
    const month: FieldDef = { name: "month", min: 1, max: 12, names: MONTHS, nameBase: 1 };
    let spec: CronSpec;
    if (dialect === "unix" || dialect === "k8s") {
      if (f.length !== 5) throw new CronError(`Unix cron has 5 fields (minute hour day-of-month month day-of-week), got ${String(f.length)}`);
      const [mi = "", h = "", dom = "", mo = "", dow = ""] = f;
      spec = {
        dialect,
        expression,
        raw: { minute: mi, hour: h, dom, month: mo, dow },
        minutes: parseList(mi, minute),
        hours: parseList(h, hour),
        dom: parseDom(dom, dialect),
        months: parseList(mo, month),
        dow: parseDow(dow, dialect),
        ...(timeZone === undefined ? {} : { timeZone }),
      };
    } else if (dialect === "quartz") {
      if (f.length !== 6 && f.length !== 7) throw new CronError(`Quartz cron has 6 or 7 fields (second minute hour day-of-month month day-of-week [year]), got ${String(f.length)}`);
      const [s = "", mi = "", h = "", dom = "", mo = "", dow = "", y] = f;
      if ((dom === "?") === (dow === "?")) throw new CronError("Quartz needs \"?\" in exactly one of day-of-month and day-of-week");
      spec = {
        dialect,
        expression,
        raw: { second: s, minute: mi, hour: h, dom, month: mo, dow, ...(y === undefined ? {} : { year: y }) },
        seconds: parseList(s, { name: "second", min: 0, max: 59 }),
        minutes: parseList(mi, minute),
        hours: parseList(h, hour),
        dom: parseDom(dom, dialect),
        months: parseList(mo, month),
        dow: parseDow(dow, dialect),
        ...(y === undefined || y === "*" ? {} : { years: parseList(y, { name: "year", min: 1970, max: 2099 }) }),
      };
    } else {
      if (f.length !== 6) throw new CronError(`EventBridge cron has 6 fields (minute hour day-of-month month day-of-week year), got ${String(f.length)}`);
      const [mi = "", h = "", dom = "", mo = "", dow = "", y = ""] = f;
      if ((dom === "?") === (dow === "?")) throw new CronError("EventBridge needs \"?\" in exactly one of day-of-month and day-of-week");
      spec = {
        dialect,
        expression,
        raw: { minute: mi, hour: h, dom, month: mo, dow, year: y },
        minutes: parseList(mi, minute),
        hours: parseList(h, hour),
        dom: parseDom(dom, dialect),
        months: parseList(mo, month),
        dow: parseDow(dow, dialect),
        ...(y === "*" ? {} : { years: parseList(y, { name: "year", min: 1970, max: 2199 }) }),
      };
    }
    return { ok: true, spec };
  } catch (err) {
    if (err instanceof CronError) return { ok: false, error: err.message };
    throw err;
  }
}

// ── Next runs ───────────────────────────────────────────────────────────────────────────

export type Zone = "utc" | "local";

interface Clock {
  fields(d: Date): [y: number, mo: number, day: number, h: number, mi: number, s: number, wd: number];
  make(y: number, mo: number, day: number, h: number, mi: number, s: number): Date;
}

const CLOCKS: Readonly<Record<Zone, Clock>> = {
  utc: {
    fields: (d) => [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCDay()],
    make: (y, mo, day, h, mi, s) => new Date(Date.UTC(y, mo, day, h, mi, s)),
  },
  local: {
    fields: (d) => [d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getDay()],
    make: (y, mo, day, h, mi, s) => new Date(y, mo, day, h, mi, s),
  },
};

const daysIn = (y: number, mo0: number): number => new Date(Date.UTC(y, mo0 + 1, 0)).getUTCDate();
const weekday = (y: number, mo0: number, d: number): number => new Date(Date.UTC(y, mo0, d)).getUTCDay();

function domMatches(dom: DomSpec, y: number, mo0: number, d: number): boolean {
  const last = daysIn(y, mo0);
  if (dom.last !== undefined) return d === last - dom.last;
  if (dom.lastWeekday) {
    let t = last;
    while (weekday(y, mo0, t) === 0 || weekday(y, mo0, t) === 6) t--;
    return d === t;
  }
  if (dom.nearestWeekday !== undefined) {
    const target = Math.min(dom.nearestWeekday, last);
    const wd = weekday(y, mo0, target);
    let t = target;
    if (wd === 6) t = target === 1 ? target + 2 : target - 1; // Saturday → Friday (or Monday if the 1st)
    if (wd === 0) t = target === last ? target - 2 : target + 1; // Sunday → Monday (or Friday if the last)
    return d === t;
  }
  return dom.values.has(d);
}

function dowMatches(dow: DowSpec, y: number, mo0: number, d: number, wd: number): boolean {
  if (dow.last) return dow.last.has(wd) && d + 7 > daysIn(y, mo0);
  if (dow.nth) return dow.nth.some(([w, n]) => w === wd && Math.ceil(d / 7) === n);
  return dow.values.has(wd);
}

function dayMatches(spec: CronSpec, y: number, mo0: number, d: number, wd: number): boolean {
  const { dom, dow } = spec;
  if (spec.dialect === "unix" || spec.dialect === "k8s") {
    // Vixie cron: when both fields are restricted, a day matching either runs.
    if (!dom.any && !dow.any) return domMatches(dom, y, mo0, d) || dowMatches(dow, y, mo0, d, wd);
    if (!dom.any) return domMatches(dom, y, mo0, d);
    if (!dow.any) return dowMatches(dow, y, mo0, d, wd);
    return true;
  }
  // Quartz/EventBridge: one field is "?" (no constraint); "*" in the other means every day.
  if (dom.any && dow.any) return true;
  return dom.any ? dowMatches(dow, y, mo0, d, wd) : domMatches(dom, y, mo0, d);
}

/**
 * Next `count` run times strictly after `from`, in the chosen zone. Returns fewer (possibly
 * none) when the schedule never fires within the search horizon (e.g. 30 February).
 */
export function nextRuns(spec: CronSpec, from: Date, count: number, zone: Zone = "utc"): Date[] {
  const clock = CLOCKS[zone];
  const out: Date[] = [];
  const withSeconds = spec.seconds !== undefined;
  const [y0, mo0, d0, h0, mi0, s0] = clock.fields(from);
  let t = withSeconds ? clock.make(y0, mo0, d0, h0, mi0, s0 + 1) : clock.make(y0, mo0, d0, h0, mi0 + 1, 0);
  const maxYear = spec.years ? Math.max(...spec.years) : y0 + 10;
  for (let guard = 0; out.length < count && guard < 500_000; guard++) {
    const [y, mo, d, h, mi, s, wd] = clock.fields(t);
    if (y > maxYear) break;
    if (spec.years && !spec.years.has(y)) {
      t = clock.make(y + 1, 0, 1, 0, 0, 0);
      continue;
    }
    if (!spec.months.has(mo + 1)) {
      t = clock.make(y, mo + 1, 1, 0, 0, 0);
      continue;
    }
    if (!dayMatches(spec, y, mo, d, wd)) {
      t = clock.make(y, mo, d + 1, 0, 0, 0);
      continue;
    }
    if (!spec.hours.has(h)) {
      t = clock.make(y, mo, d, h + 1, 0, 0);
      continue;
    }
    if (!spec.minutes.has(mi)) {
      t = clock.make(y, mo, d, h, mi + 1, 0);
      continue;
    }
    if (spec.seconds && !spec.seconds.has(s)) {
      t = clock.make(y, mo, d, h, mi, s + 1);
      continue;
    }
    out.push(t);
    t = withSeconds ? clock.make(y, mo, d, h, mi, s + 1) : clock.make(y, mo, d, h, mi + 1, 0);
  }
  return out;
}

// ── Explanation ─────────────────────────────────────────────────────────────────────────

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ORDINAL = ["", "first", "second", "third", "fourth", "fifth"];
const pad = (n: number): string => String(n).padStart(2, "0");

function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;
}

/** Consecutive runs collapse to ranges: [1,2,3,5] → ["1–3", "5"]. */
function ranges(values: readonly number[], name: (n: number) => string = String): string[] {
  const s = [...values].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < s.length; ) {
    let j = i;
    while (j + 1 < s.length && (s[j + 1] ?? 0) === (s[j] ?? 0) + 1) j++;
    const a = s[i] ?? 0;
    const b = s[j] ?? 0;
    out.push(j - i >= 2 ? `${name(a)} through ${name(b)}` : j > i ? `${name(a)}, ${name(b)}` : name(a));
    i = j + 1;
  }
  return out;
}

function stepPhrase(raw: string, unit: string, full: number): string | undefined {
  const m = /^(\*|\d+)\/(\d+)$/.exec(raw);
  if (!m) return raw === "*" ? `every ${unit}` : undefined;
  const step = Number(m[2]);
  const start = m[1] === "*" ? 0 : Number(m[1]);
  const every = step === 1 ? `every ${unit}` : `every ${String(step)} ${unit}s`;
  return start === 0 || start >= full ? every : `${every} starting at ${unit} ${String(start)}`;
}

/** Plain-English description of the schedule (the deterministic ground truth). */
export function explainCron(spec: CronSpec): string {
  const parts: string[] = [];
  const mins = [...spec.minutes];
  const hrs = [...spec.hours];
  const secs = spec.seconds ? [...spec.seconds] : [0];
  const fixedTime = mins.length <= 4 && hrs.length <= 4 && secs.length === 1 && mins.length * hrs.length <= 6;
  if (fixedTime) {
    const times = hrs.sort((a, b) => a - b).flatMap((h) => mins.sort((a, b) => a - b).map((m) => `${pad(h)}:${pad(m)}${secs[0] ? `:${pad(secs[0])}` : ""}`));
    parts.push(`At ${joinList(times)}`);
  } else {
    const sec = spec.seconds && spec.raw.second !== undefined ? (spec.raw.second === "0" ? undefined : stepPhrase(spec.raw.second, "second", 60)) : undefined;
    const min = stepPhrase(spec.raw.minute ?? "", "minute", 60) ?? `at minute ${joinList(ranges(mins))}`;
    const hr = spec.raw.hour === "*" ? undefined : (stepPhrase(spec.raw.hour ?? "", "hour", 24) ?? `during hour ${joinList(ranges(hrs, pad))}`);
    const text = [sec, sec ? (spec.raw.minute === "*" ? undefined : min) : min, hr].filter((x): x is string => x !== undefined).join(", ");
    parts.push(text.charAt(0).toUpperCase() + text.slice(1));
  }

  const { dom, dow } = spec;
  const dayParts: string[] = [];
  if (dom.last !== undefined) dayParts.push(dom.last === 0 ? "on the last day of the month" : `${String(dom.last)} day${dom.last === 1 ? "" : "s"} before the last day of the month`);
  else if (dom.lastWeekday) dayParts.push("on the last weekday of the month");
  else if (dom.nearestWeekday !== undefined) dayParts.push(`on the weekday nearest day ${String(dom.nearestWeekday)} of the month`);
  else if (!dom.any) dayParts.push(`on day ${joinList(ranges([...dom.values]))} of the month`);
  if (dow.last) dayParts.push(`on the last ${joinList([...dow.last].map((d) => DAY_NAMES[d] ?? ""))} of the month`);
  else if (dow.nth) dayParts.push(`on the ${joinList(dow.nth.map(([d, n]) => `${ORDINAL[n] ?? String(n)} ${DAY_NAMES[d] ?? ""}`))} of the month`);
  else if (!dow.any) dayParts.push(`on ${joinList(ranges([...dow.values], (d) => DAY_NAMES[d] ?? ""))}`);
  const unixOr = (spec.dialect === "unix" || spec.dialect === "k8s") && !dom.any && !dow.any;
  if (dayParts.length > 0) parts.push(dayParts.join(unixOr ? " or " : ", "));
  if (spec.months.size < 12) parts.push(`in ${joinList(ranges([...spec.months], (m) => MONTH_NAMES[m - 1] ?? ""))}`);
  if (spec.years) parts.push(`in ${joinList(ranges([...spec.years]))}`);
  let text = parts.join(", ");
  if (spec.timeZone) text += ` (time zone ${spec.timeZone})`;
  return `${text}.`;
}
