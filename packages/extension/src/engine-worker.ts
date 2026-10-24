// Engine worker, inside the offscreen document (PRD § Component responsibilities): rules
// (FR-DET-1) and vault (FR-RH-2), the paste path. The model runs in model-worker.ts so it
// can never delay a paste. Off every page's main thread (NFR-6). Nothing here logs; errors carry no text (NFR-10).

import { BUILTIN_RULES, compileRules, redact, Vault } from "@nearside/engine";
import type { VaultCrypto } from "@nearside/engine";
import { IdbVaultStore, openVaultDb } from "./idb-store.js";
import type { EngineRequest, EngineResponse, WireFinding, WorkerRequest, WorkerResponse } from "./protocol.js";

interface WorkerScope {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse): void;
  readonly crypto: VaultCrypto;
}
const ctx = self as unknown as WorkerScope;

const rules = compileRules(BUILTIN_RULES);

// Pre-warm (PRD § Latency budget): the first scans in a fresh worker are 1.5–3× slower while
// V8 compiles the regexes. Synthetic text only, built at runtime, never stored in the vault.
const WARMUP_LINES = [
  "AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE password=WarmUp-Fake-123",
  "postgres://warm:Fake-Pw-9x@db.warm.internal:5432/app jane.warm@acme-mail.io",
  "Authorization: Bearer Zk3pQ9vX2mL7nB4wR8tY1aS5 +44 20 7946 0123 10.1.2.3",
  `ghp_${"a".repeat(36)} cus_WarmUpFake1234 4111111111111111`,
  "INFO request_id=550e8400-e29b-41d4-a716-446655440000 status=200 duration_ms=12",
];
const warmText = WARMUP_LINES.join("\n").repeat(40);
for (let i = 0; i < 8; i++) redact(warmText, { rules });

const vault: Promise<Vault> = openVaultDb().then((db) => Vault.open({ store: new IdbVaultStore(db), crypto: ctx.crypto }));

async function handle(req: EngineRequest): Promise<EngineResponse> {
  const v = await vault;
  switch (req.kind) {
    case "scan": {
      const t0 = performance.now();
      const r = await v.redact(req.scope, req.text, rules, req.extra ?? []);
      const findings = r.findings.map<WireFinding>((f, i) => {
        const at = r.placed[i];
        return {
          start: f.start,
          end: f.end,
          type: f.type,
          severity: f.severity,
          action: f.action,
          ...(f.placeholder === undefined ? {} : { placeholder: f.placeholder }),
          ...(at === undefined ? {} : { outStart: at.start, outEnd: at.end }),
        };
      });
      return { ok: true, kind: "scan", sanitized: r.sanitized, findings, engineMs: performance.now() - t0 };
    }
    case "rekey":
      await v.rekey(req.from, req.to);
      return { ok: true, kind: "done" };
    case "wipe":
      await v.wipe(req.scope);
      return { ok: true, kind: "done" };
    case "purge":
      await v.purgeExpired();
      return { ok: true, kind: "done" };
    case "ping":
      return { ok: true, kind: "done" };
    case "config":
      v.setTtl(req.ttlMs);
      await v.purgeExpired();
      return { ok: true, kind: "done" };
    case "suggest":
      return { ok: false }; // handled by model-worker.ts
    case "originals":
      return { ok: true, kind: "originals", entries: [...(await v.originals(req.scope))] };
  }
}

ctx.onmessage = (e) => {
  const { id, request } = e.data;
  handle(request).then(
    (response) => {
      ctx.postMessage({ id, response });
    },
    () => {
      ctx.postMessage({ id, response: { ok: false } });
    },
  );
};
