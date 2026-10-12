// Repo hygiene (CLAUDE.md: no real secrets anywhere; fakes must not look real either).
// A provider-format fake typed as a literal is indistinguishable from a real key to secret
// scanners: GitHub raised a public-leak alert for one (ASIA… in a test case). Test values
// must be built at runtime (e.g. `ASIA${fake(16, BASE32, n)}`) instead.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Documented / obviously fake values that scanners already ignore. */
const ALLOWED = new Set(["AKIAIOSFODNN7EXAMPLE", "AKIAXXXXXXXXXXXXXXXX"]);

const PATTERNS: readonly RegExp[] = [
  /\b(?:AKIA|ASIA)[A-Z2-7]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{36}\b/g,
  /\bgithub_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59}\b/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bxox[abpre]-[0-9]{8,}-[0-9A-Za-z-]{8,}/g,
  /\b(?:sk|rk)_live_[A-Za-z0-9]{24,}/g,
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}/g,
  /\bnpm_[A-Za-z0-9]{36}\b/g,
  /\bhf_[A-Za-z0-9]{34}\b/g,
  /\bsk-ant-[a-z]+[0-9]{2}-[A-Za-z0-9_-]{80,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----\s*[A-Za-z0-9+/]{40,}/g,
];

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter((f) => f !== "" && !/(?:^|\/)pnpm-lock\.yaml$|\.(?:png|jpg|ico|wasm|onnx)$/.test(f));

describe("no literal provider-format secrets in tracked files", () => {
  it("finds none outside the allowlist", () => {
    const hits: string[] = [];
    for (const file of files) {
      let text: string;
      try {
        text = readFileSync(file, "utf8");
      } catch {
        continue; // deleted in the working tree
      }
      for (const re of PATTERNS) {
        for (const m of text.matchAll(re)) {
          if (!ALLOWED.has(m[0])) hits.push(`${file}: ${m[0].slice(0, 12)}…`);
        }
      }
    }
    expect(hits).toEqual([]);
  });
});
