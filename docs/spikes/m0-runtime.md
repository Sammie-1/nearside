# M0 runtime spike: on-device NER model in the browser

**Question (Gate 1):** can "BERT-mini INT8 under 30 ms p95 on 8 KB" be met in the browser?
**Answer:** not by running a BERT-class model over the whole paste. On the M0 dev machine the
best result was ~7× over budget with BERT-tiny and ~40× with BERT-mini, and the gate laptops
are slower. The rules half of Gate 1 is met. This needs a product decision (options below).
**Update 2026-10-14 (RQ6, [below](#rq6-follow-up-gate-the-model-2026-10-14)):** gating the model
to prose-like lines cuts its input ~85–93%; BERT-tiny then runs a gated 8 KB pass in ~30–55 ms
on this machine. BERT-mini remains too slow.

> Hardware: Intel Core i7-8665U (4C/8T), 16 GB, UHD 620, Chrome 154 / Edge 155, plugged in.
> Not a gate laptop: treat every number as an optimistic bound for the i3-10110U / Ryzen 3 3250U.
> Models have **untrained** classification heads: inference cost does not depend on head
> weights, so timings are representative; predictions are meaningless.

## Setup

- `packages/model/export_onnx.py`: Google BERT miniatures (Apache-2.0), BERT-mini
  (L4/H256, 11.3 MB INT8) and BERT-tiny (L2/H128, 4.5 MB INT8); ONNX opset 17, dynamic INT8
  quantization; ONNX vs PyTorch max abs error 7e-7.
- `packages/engine/src/tokenizer.ts`: WordPiece tokenizer with original-text offsets and
  FR-DET-2 chunking (512 tokens, 64 overlap). Exact parity with Hugging Face on 14 edge cases.
- `bench/harness`: ONNX Runtime Web 1.30 in a Web Worker on WebGPU, WASM SIMD + 4 threads
  (cross-origin isolated) and WASM single-thread; `pnpm --filter @nearside/harness spike:model`.

## Token budget reality

8 KB of PasteBench engineering text (logs, configs, code) is **~4,000 WordPiece tokens**
(487/KB) → **9 chunks**. 8 KB of English prose is ~1,600 tokens. Logs and code fragment into
many short pieces, so the model's input is ~2.5× what prose would suggest.

## Results: model time only, 8 KB (9 chunks), p95

| Model | Native ORT, 1 thread / all | WASM 1 thread | WASM 4 threads | WebGPU (UHD 620) |
|---|---|---|---|---|
| BERT-tiny INT8 | 18 / 12 ms per chunk (≈110 ms) | 562 ms | **222 ms** (batched) | 235 ms (FP32, batched) |
| BERT-mini INT8 | 95 / 51 ms per chunk (≈460 ms) | 3,059 ms | 1,288 ms (batched) | 1,125 ms (FP32, batched) |

- Budget: 30 ms. Browser WASM runs ~2–3× slower than native onnxruntime.
- INT8 vs FP32 speed is roughly a wash here; INT8 is 4× smaller to ship.
- WebGPU on this integrated GPU does not beat 4-thread WASM.
- 64 KB (72 chunks): BERT-tiny ≥ 1.9 s, BERT-mini ≥ 9 s (NFR-2 budget for 64 KB: 250 ms total).
- Inside the extension's offscreen document (Edge 155) the same runs were ~2× slower than on
  a page (BERT-tiny 8 KB p50 475 ms). To re-check on the gate laptops.

## Other findings

- **Offscreen document + cross-origin isolation: confirmed.** The manifest keys
  `cross_origin_embedder_policy` / `cross_origin_opener_policy` make the offscreen document
  and its worker cross-origin isolated; WASM ran with 4 threads; the model loaded from the
  package passed its SHA-256 check (PRD: hash-verified at load). Verified in Edge 155;
  Chrome stable no longer loads unpacked extensions under automation.
- **Tokenizer:** 8 KB in ~4–8 ms median (p95 up to ~20 ms with GC) in TS after optimisation
  (from 91 ms). The PRD's rule ("Rust/WASM tokenizer if > 5 ms") is borderline on this
  machine and will trip on the gate laptops; secondary while the model costs 100× more.
- **Package size:** ORT WASM-only 3.7 MB compressed (14.3 MB raw), with WebGPU 6.8 MB
  (29.2 MB raw); BERT-mini INT8 8.1 MB, BERT-tiny 3.2 MB compressed. ORT + BERT-mini ≈ 15 MB
  download: inside the 25 MB limit (NFR-5).
- **Load time:** session creation 0.4–1.9 s per model/backend, consistent with the PRD's
  pre-warm-at-startup plan (NFR-3: model ready ≤ 1.5 s).

## Options (decision needed; PRD § Detection engine and Gate 1 change)

1. **Gate the model (RQ6), recommended first.** Rules already cover every Critical type; the
   model is needed only for names, addresses and free-form secrets, which live in prose-like
   lines, CSV text columns and comments, not in base64, hashes or most log/code lines. A cheap
   per-line gate (letters vs. symbols, capitalised words, sentence shape) could cut model input
   by an estimated 70–90% on engineering pastes. Needs measuring on PasteBench.
2. **A smaller model.** The PRD's BiLSTM-CRF (1–3 M params) or a distilled 1-layer/128-hidden
   transformer; shorter windows (128 tokens) also cut attention cost. To benchmark next.
3. **Insert rules-only first, model in the background.** The paste lands within the 50 ms
   budget with all rule findings redacted; the model pass then runs and offers extra
   redactions in the toast/review panel before the user sends (FR-INT-9's send-time check is
   the backstop). The PRD already does this for pastes > 256 KB (NFR-2). Trade-off: model-only
   findings are suggested, not automatic, during the window before send.
4. **Restate Gate 1.** "30 ms on 8 KB" implicitly assumed ~2k tokens of mostly prose. A budget
   per gated token, or for the prose share of a paste, would be measurable and honest.

Suggested path: 1 + 3 now (keeps the 50 ms paste promise without depending on model speed),
measure 2 in M1 alongside training, and restate Gate 1 accordingly (4).

## RQ6 follow-up: gate the model (2026-10-14)

Option 1 above, built and measured. `packages/engine/src/gate.ts`:

1. **Per-line gate.** A line goes to the model if it has a capitalised, non-stop-list word in
   name position (not at the start of a sentence or log message, not part of an identifier,
   path or a long base64/URL run), or has sentence shape (≥ 4 lower-case words, mostly letters,
   at most one code symbol). Everything else (stack frames, code, config keys, hashes, blobs,
   most log lines) is skipped.
2. **Mask rule findings.** Inside gated lines, every rule span becomes `<TYPE>`. The model
   never sees values that rules already redact, and a 160-char key costs 5 tokens instead of
   ~100.
3. **Line-aligned windows.** Gated lines are independent, so they are packed whole into
   256-token windows with no overlap (`lineWindows`), instead of FR-DET-2's 512 + 64 overlap.
   Lines longer than a window still split with overlap.

The features are hand-set, not learned: PasteBench v0 comes from our own templates, so a
classifier fitted to it would learn the templates. RQ6's logistic gate is trained in M1 on
labelled real-style data.

### Reach and input reduction (`pnpm --filter @nearside/pastebench gate`)

"Model-needed" spans are gold spans with no overlapping rule finding: what only the model can
catch. A span is reached if it lies wholly inside a gated line.

| Input | Tokens kept | Model-needed reach | Gated tokens per paste (p50 / p95) |
|---|---|---|---|
| PasteBench synthetic (500 docs) | 15.7% | 98.5% (PERSON 233/233, ADDRESS 158/158, DB_USER 0/6) | – |
| PasteBench hard negatives (100) | 6.2% | – | – |
| 8 KB dense (synthetic only; the spike's input) | 15.8% | 98.8% | 3,991 → 665 / 1,035 |
| 8 KB mixed (synthetic + hard negative) | 10.6% | 98.5% | 4,040 → 445 / 746 |
| 8 KB clean (hard negatives) | 6.6% | – | 4,058 → 268 / 434 |

- The only misses are the 6 short `DB_USER` values (`app`, `admin`) in docker-compose files:
  the open rule propagation question, not a model case.
- Gate cost: p95 1.3 ms for 8 KB in Node (i7-8665U), within the pre-process budget.
- **Caveat:** the gate was tuned on these templates, so reach is an upper bound. Hand-written
  lines in `gate.test.ts` cover other shapes, and they document known misses: lower-case
  name-only lines (`owner: dmitri`).

### Model time on gated input (`playwright test --project=spike tests/gate.spike.ts`)

Chrome 154, i7-8665U, plugged in; untrained heads. Model time only, p95 over 20 runs, on the
gated text of the median and p95-length 8 KB pastes. Best layout per model shown (full table
in `bench/results/model-gate-spike.json`).

| Model, backend | Ungated 8 KB (above) | Gated, 512 + 64 chunks | Gated, 256-token line windows |
|---|---|---|---|
| BERT-tiny INT8, WASM 4 threads | 222 ms | 29–173 ms | **30–55 ms** (dense p95 paste 55 ms) |
| BERT-tiny FP32, WebGPU | 235 ms | 48–84 ms | 59–144 ms |
| BERT-mini INT8, WASM 4 threads | 1,288 ms | 108–344 ms (one 785 ms outlier) | 96–231 ms |
| BERT-mini FP32, WebGPU | 1,125 ms | 116–336 ms | 120–338 ms |

Runs on this laptop vary by up to ~2× between sessions (thermal/background load); the ranges
above span two runs.

### Conclusion

- Gating plus masking removes ~84–93% of model input on 8 KB engineering pastes at no
  measured loss of PERSON/ADDRESS reach.
- **A BERT-tiny-class model with line windows on WASM threads fits a ~50 ms gated pass on this
  machine**, so ~100 ms is plausible on the gate laptops. BERT-mini stays 2–4× over even when
  gated: model v1 needs to be BERT-tiny-sized (or the BiLSTM-CRF / distilled 1-layer model),
  with accuracy to be shown in M1 training.
- WebGPU on an integrated GPU still does not beat WASM threads for these small inputs.
- **Gated-model budget (restated Gate 1):** gated model pass p95 < 150 ms for 8 KB on the gate
  laptops, measured on the 8 KB dense set. It runs after rules-first insertion, so it is not
  on the paste-to-insert path. To be confirmed on the gate laptops with `NEARSIDE_GATE_LAPTOP=1`.
