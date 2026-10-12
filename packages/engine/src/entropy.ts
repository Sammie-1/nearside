// Entropy and character-class signals (PRD § Detection engine, stage 3).

/** Shannon entropy in bits per character over UTF-16 code units. 0 for empty input. */
export function shannonEntropy(value: string): number {
  if (value.length === 0) return 0;
  const counts = new Map<number, number>();
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / value.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

/** Number of classes present among lower, upper, digit, other. */
export function charClassCount(value: string): number {
  const lower = /[a-z]/.test(value) ? 1 : 0;
  const upper = /[A-Z]/.test(value) ? 1 : 0;
  const digit = /[0-9]/.test(value) ? 1 : 0;
  const other = /[^a-zA-Z0-9]/.test(value) ? 1 : 0;
  return lower + upper + digit + other;
}

/** PRD fusion policy for entropy-only candidates: ≥ 3.5 bits/char and length ≥ 20. */
export const ENTROPY_MIN_BITS = 3.5;
export const ENTROPY_MIN_LENGTH = 20;

/**
 * Pure-hex values cap at 4 bits/char, so a flat 3.5 misses ~19% of random 32-char hex
 * secrets and ~5% of 40-char ones (sampled). Hex uses this lower floor instead
 * (1st percentile of random 32-char hex is ~3.27). Tune on PasteBench validation.
 */
export const HEX_MIN_BITS = 3.0;

const HEX_ONLY = /^[0-9a-fA-F]+$/;

export function looksRandom(
  value: string,
  minBits = ENTROPY_MIN_BITS,
  minLength = ENTROPY_MIN_LENGTH,
): boolean {
  if (value.length < minLength) return false;
  const floor = HEX_ONLY.test(value) ? Math.min(minBits, HEX_MIN_BITS) : minBits;
  return shannonEntropy(value) >= floor;
}
