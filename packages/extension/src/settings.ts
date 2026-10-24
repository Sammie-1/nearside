// User settings (FR-CFG-1, FR-RH-8), stored in chrome.storage.local under "settings".
// Parsed defensively: storage is user-writable, so every field is validated and clamped.
// Managed policy (FR-CFG-3) will override these later.

export type ReviewMode = "critical" | "always" | "off";
export type FailMode = "rules-only" | "block";

export interface Settings {
  /** Global on/off. */
  readonly enabled: boolean;
  /** Adapter site names (e.g. "claude.ai") where the user turned Nearside off. */
  readonly disabledSites: readonly string[];
  readonly review: ReviewMode;
  readonly failMode: FailMode;
  readonly allowBypass: boolean;
  /** Background model pass that suggests names and addresses after a paste (FR-DET-2). */
  readonly suggest: boolean;
  /** Vault TTL (PRD: default 24 h, max 30 days). */
  readonly vaultTtlHours: number;
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  disabledSites: [],
  review: "critical",
  failMode: "rules-only",
  allowBypass: true,
  suggest: true,
  vaultTtlHours: 24,
};

export const TTL_CHOICES_HOURS = [1, 8, 24, 72, 168, 720] as const;

export function parseSettings(x: unknown): Settings {
  const s = typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {};
  const ttl = typeof s.vaultTtlHours === "number" && Number.isFinite(s.vaultTtlHours) ? s.vaultTtlHours : DEFAULT_SETTINGS.vaultTtlHours;
  return {
    enabled: s.enabled !== false,
    disabledSites: Array.isArray(s.disabledSites) ? s.disabledSites.filter((v): v is string => typeof v === "string").slice(0, 100) : [],
    review: s.review === "always" || s.review === "off" ? s.review : "critical",
    failMode: s.failMode === "block" ? "block" : "rules-only",
    allowBypass: s.allowBypass !== false,
    suggest: s.suggest !== false,
    vaultTtlHours: Math.min(720, Math.max(1, Math.round(ttl))),
  };
}

export const isActiveOn = (settings: Settings, site: string): boolean => settings.enabled && !settings.disabledSites.includes(site);

/** Local daily counters for the popup (FR-UI-4). Counts only: no content, no hashes. */
export interface DailyStats {
  readonly day: string;
  readonly pastes: number;
  readonly redacted: number;
  readonly byType: Readonly<Record<string, number>>;
}

export function addToStats(prev: unknown, day: string, types: readonly string[]): DailyStats {
  const p = typeof prev === "object" && prev !== null ? (prev as Partial<DailyStats>) : {};
  const same = p.day === day;
  const byType: Record<string, number> = same && typeof p.byType === "object" ? { ...p.byType } : {};
  for (const t of types) byType[t] = (byType[t] ?? 0) + 1;
  return {
    day,
    pastes: (same && typeof p.pastes === "number" ? p.pastes : 0) + 1,
    redacted: (same && typeof p.redacted === "number" ? p.redacted : 0) + types.length,
    byType,
  };
}

/** Local calendar day, YYYY-MM-DD. */
export function localDay(d: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
