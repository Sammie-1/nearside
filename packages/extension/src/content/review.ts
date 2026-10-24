// Review model (FR-UI-1/2/3), DOM-free: what the toast counts, what the review panel shows,
// and the text to insert after the user un-redacts findings. Works from the engine's
// sanitized text plus each finding's placement in it, so literal escapes and live
// placeholders the engine left alone stay exactly as the engine produced them.

import type { WireFinding } from "../protocol.js";
import type { ReviewMode } from "../settings.js";

export type { ReviewMode } from "../settings.js";

export interface Placed extends WireFinding {
  readonly outStart: number;
  readonly outEnd: number;
}

export const isPlaced = (f: WireFinding): f is Placed => f.outStart !== undefined && f.outEnd !== undefined;

/** "2 API keys, 1 email"-style summary of redacted findings, most frequent first. */
export function summarize(findings: readonly WireFinding[]): string {
  const counts = new Map<string, number>();
  for (const f of findings) if (f.action === "redact") counts.set(f.type, (counts.get(f.type) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([type, n]) => `${String(n)} ${label(type, n)}`)
    .join(", ");
}

const LABELS: Readonly<Record<string, readonly [string, string]>> = {
  API_KEY: ["API key", "API keys"],
  AWS_ACCESS_KEY: ["AWS access key", "AWS access keys"],
  AWS_SECRET_KEY: ["AWS secret key", "AWS secret keys"],
  EMAIL: ["email", "emails"],
  PHONE: ["phone number", "phone numbers"],
  IP_ADDRESS: ["IP address", "IP addresses"],
  PASSWORD: ["password", "passwords"],
  JWT: ["JWT", "JWTs"],
  CARD_NUMBER: ["card number", "card numbers"],
  PRIVATE_KEY: ["private key", "private keys"],
  SECRET: ["secret", "secrets"],
  PERSON: ["name", "names"],
  ADDRESS: ["address", "addresses"],
};

function label(type: string, n: number): string {
  const l = LABELS[type];
  if (l) return n === 1 ? l[0] : l[1];
  const words = type.toLowerCase().replace(/_/g, " ");
  return n === 1 ? words : `${words}s`;
}

/** Critical findings that the default review mode stops on (open question 4). */
export const needsReview = (findings: readonly WireFinding[], mode: ReviewMode): boolean =>
  mode === "always"
    ? findings.some((f) => f.action === "redact")
    : mode === "critical" && findings.some((f) => f.action === "redact" && f.severity === "critical");

/**
 * Text to insert: the sanitized text with every finding in `unredacted` (indices into
 * `findings`) put back to its original value.
 */
export function applyDecisions(
  original: string,
  sanitized: string,
  findings: readonly WireFinding[],
  unredacted: ReadonlySet<number>,
): string {
  const reverts = [...unredacted]
    .map((i) => findings[i])
    .filter((f): f is Placed => f !== undefined && isPlaced(f))
    .sort((a, b) => b.outStart - a.outStart);
  let out = sanitized;
  for (const f of reverts) out = out.slice(0, f.outStart) + original.slice(f.start, f.end) + out.slice(f.outEnd);
  return out;
}

export interface ReviewSegment {
  /** Offset of `text` in the original paste (for mapping a selection back). */
  readonly offset: number;
  readonly text: string;
  /** Index into findings, for highlighted segments. */
  readonly finding?: number;
}

/** The original paste split into plain and highlighted (redacting finding) segments. */
export function segments(original: string, findings: readonly WireFinding[]): ReviewSegment[] {
  const out: ReviewSegment[] = [];
  let pos = 0;
  findings.forEach((f, i) => {
    if (f.action !== "redact" || f.start < pos) return;
    if (f.start > pos) out.push({ offset: pos, text: original.slice(pos, f.start) });
    out.push({ offset: f.start, text: original.slice(f.start, f.end), finding: i });
    pos = f.end;
  });
  if (pos < original.length) out.push({ offset: pos, text: original.slice(pos) });
  return out;
}
