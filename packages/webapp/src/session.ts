// Web app scrub/restore session (FR-WEB-2, FR-WEB-3). In memory only, for the life of the
// tab: nothing is persisted, so closing the tab forgets every original. (The extension keeps
// an encrypted 24 h vault; the web app has no conversation to come back to, so it keeps
// nothing on disk.) Typing previews redactions without committing them; copying commits,
// so half-typed values never consume placeholder numbers.

import { EMPTY_SCOPE, rehydrate, redact } from "@nearside/engine";
import type { CompiledRule, Rehydration, ScopeState, Severity } from "@nearside/engine";

export interface ScrubFinding {
  readonly type: string;
  readonly severity: Severity;
  readonly placeholder: string;
  /** Placeholder position in `sanitized`. */
  readonly outStart: number;
  readonly outEnd: number;
}

export interface ScrubResult {
  readonly sanitized: string;
  readonly findings: readonly ScrubFinding[];
}

export class ScrubSession {
  private scope: ScopeState = EMPTY_SCOPE;
  private readonly originals = new Map<string, string>();

  constructor(private readonly rules: readonly CompiledRule[]) {}

  private run(text: string, commit: boolean): ScrubResult {
    const r = redact(text, { rules: this.rules, scope: this.scope });
    const findings: ScrubFinding[] = [];
    r.findings.forEach((f, i) => {
      const at = r.placed[i];
      if (f.placeholder === undefined || at === undefined) return;
      findings.push({ type: f.type, severity: f.severity, placeholder: f.placeholder, outStart: at.start, outEnd: at.end });
      if (commit && !this.originals.has(f.placeholder)) this.originals.set(f.placeholder, text.slice(f.start, f.end));
    });
    if (commit) this.scope = r.scope;
    return { sanitized: r.sanitized, findings };
  }

  /** Sanitized text with the placeholders a commit would assign; changes nothing. */
  preview(text: string): ScrubResult {
    return this.run(text, false);
  }

  /** Same as preview, and remembers the mappings for restore. */
  commit(text: string): ScrubResult {
    return this.run(text, true);
  }

  restore(answer: string): Rehydration {
    return rehydrate(answer, this.originals);
  }

  get size(): number {
    return this.originals.size;
  }

  clear(): void {
    this.scope = EMPTY_SCOPE;
    this.originals.clear();
  }
}
