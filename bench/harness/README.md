# Nearside harness

Playwright harness for M0: mock AI chat sites on real editors, a paste-interception spike,
the network-egress test (NFR-7) and paste latency by size (PRD § Latency budget).

```bash
pnpm test:e2e     # interception, fail-closed, egress, insert-strategy matrix
pnpm bench        # PasteBench, then paste latency → bench/results/harness-latency.json
```

It drives the installed **Chrome stable** (the PRD reference browser). Override with
`HARNESS_CHANNEL=msedge` or `chromium` (the latter needs `pnpm exec playwright install
chromium`). `HARNESS_HEADED=1` shows the browser; `HARNESS_SITES=lexical,textarea` limits the
latency run; `HARNESS_PORT` changes the local port (default 4317, bound to 127.0.0.1).

## Pieces

| Path | What |
|---|---|
| `src/sites/` | Mock chat pages with a `<textarea>`, a ProseMirror editor and a Lexical editor. Send posts the prompt to the local `/api/chat`, which replies with the placeholders it saw. |
| `src/interceptor/` | **Harness-only** prototype of the M1 content script: capture-phase paste listener, rules-only engine in a Web Worker, insert strategies, fail closed on error or timeout. Not product code. |
| `src/probe.ts` | Times every trusted paste from its event timestamp to the last editor change, with or without the interceptor, and records Long Tasks. |
| `tests/*.spec.ts` | e2e: sanitized insertion, no Critical/High original in the DOM, fail closed, egress, strategy matrix. |
| `tests/latency.bench.ts` | Native vs. intercepted paste latency for 1–64 KB per editor. |
| `tests/model.spike.ts` | M0 runtime spike: BERT-mini/tiny on ONNX Runtime Web (WASM 1/4 threads, WebGPU) over 1–64 KB (`pnpm --filter @nearside/harness spike:model`). |
| `tests/gate.spike.ts` | RQ6: the same models on gated 8 KB input, with 512/64 chunks and 128/256-token line windows → `bench/results/model-gate-spike.json`. |

## Findings so far (M0, dev machine)

- **Insert strategy per editor** (multi-line text): textarea → native `setRangeText` + `input`
  event; ProseMirror → re-dispatched synthetic `paste` (or `execCommand`); Lexical →
  synthetic `paste` (the only exact one). `execCommand("insertText")` in a textarea took
  ~2.4 s for 64 KB and caused Long Tasks, so it is not used there.
- **Stop the site's handlers**, not just the default action: the interceptor calls
  `stopImmediatePropagation()`, otherwise the site's own paste handler reads the original.
- **Warm the worker at startup**: the first scans in a fresh worker are 1.5–3× slower.

Latency numbers are only gate evidence from a gate laptop on battery
(`NEARSIDE_GATE_LAPTOP=1`); everything else is indicative.
