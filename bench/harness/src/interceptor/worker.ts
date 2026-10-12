// Scan worker: runs the rules-only engine off the page's main thread (NFR-6). Holds the
// tab's placeholder scope in memory. Errors carry no text (NFR-10).

import { BUILTIN_RULES, compileRules, EMPTY_SCOPE, redact } from "@nearside/engine";
import type { ScopeState } from "@nearside/engine";
import type { FromWorker, ToWorker } from "./protocol.js";

interface WorkerScope {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage(message: FromWorker): void;
}
const ctx = self as unknown as WorkerScope;

const rules = compileRules(BUILTIN_RULES);
let scope: ScopeState = EMPTY_SCOPE;
let injectFailure = false;

// Pre-warm (PRD § Latency budget: cold start hidden by warming at startup). The first scans in
// a fresh worker are ~1.5–3× slower while V8 compiles the regexes. Synthetic text only.
const WARMUP_LINES = [
  "AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE password=WarmUp-Fake-123",
  "postgres://warm:Fake-Pw-9x@db.warm.internal:5432/app jane.warm@acme-mail.io",
  "Authorization: Bearer Zk3pQ9vX2mL7nB4wR8tY1aS5 +44 20 7946 0123 10.1.2.3",
  `ghp_${"a".repeat(36)} cus_WarmUpFake1234 4111111111111111`, // built, never a literal token
  "INFO request_id=550e8400-e29b-41d4-a716-446655440000 status=200 duration_ms=12",
];
const warmText = WARMUP_LINES.join("\n").repeat(40);
for (let i = 0; i < 8; i++) redact(warmText, { rules });

ctx.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === "config") {
    injectFailure = msg.fail;
    return;
  }
  if (msg.type === "reset") {
    scope = EMPTY_SCOPE;
    return;
  }
  try {
    if (injectFailure) throw new Error("injected failure");
    const t0 = performance.now();
    const r = redact(msg.text, { rules, scope });
    const engineMs = performance.now() - t0;
    scope = r.scope;
    ctx.postMessage({
      type: "result",
      requestId: msg.requestId,
      ok: true,
      sanitized: r.sanitized,
      findings: r.findings.map((f) => ({
        start: f.start,
        end: f.end,
        type: f.type,
        action: f.action,
        ...(f.placeholder === undefined ? {} : { placeholder: f.placeholder }),
      })),
      engineMs,
    });
  } catch {
    ctx.postMessage({ type: "result", requestId: msg.requestId, ok: false });
  }
};
