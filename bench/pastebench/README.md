# PasteBench

Labelled pastes for measuring Nearside detection (PRD § Evaluation and benchmarking plan).
v0 is the synthetic generator plus a hard-negative split; the hand-labelled realistic-test
split comes later (it needs annotators and the counsel review from PRD open question 10).

```bash
pnpm bench                                          # generate in memory, score rules-only engine
pnpm --filter @nearside/pastebench generate         # write data/*.jsonl + manifest.json
pnpm --filter @nearside/pastebench bench -- --seed 7 --synthetic 2000
pnpm --filter @nearside/pastebench gate             # RQ6 model gate: input kept and reach
```

`gate` writes `bench/results/pastebench-gate.json`: the share of model input the gate keeps
(WordPiece tokens when `packages/model/artifacts/bert-mini/vocab.txt` exists, else
characters) and the reach of model-needed spans (gold spans no rule finding overlaps), per
split and for 8 KB composite pastes (dense, mixed, clean).

`pnpm bench` writes `bench/results/pastebench-rules-only.json` (git-ignored): metrics,
dataset version, commit, hardware and every error with its template, so regressions can be
traced to a rule.

- Format: [schema/document.schema.json](schema/document.schema.json) (JSONL, one document
  per line).
- Span conventions: [LABELLING.md](LABELLING.md).
- Determinism: a `(seed, generatorVersion)` pair identifies a dataset exactly. Bump
  `GENERATOR_VERSION` in `src/generate.ts` whenever templates or value generators change
  output.
- Metrics: span-level P/R/F1 per type and severity (strict = exact span and type; partial
  = same type, overlap ≥ 50% of the longer span), Critical leak rate (documents where any
  Critical value is not fully covered by redacting findings), false positives per 1,000
  hard-negative lines.

## Data safety

Every value is generated: keys are random strings in provider formats, people and companies
are invented, phone numbers use fiction-reserved ranges, and SSNs, cards and IBANs come
from public test or specimen sets. No real email provider domains are used. Never add
mined or real data to this package.

## Known limits of v0

- **Same author as the rules.** Templates and rules were written together, and rule gaps
  found by v0 were fixed against it, so synthetic scores are optimistic. Treat them as a
  regression gate, not a headline number; the realistic-test split is the honest measure.
- `PERSON` and `ADDRESS` are model types: rules-only recall is 0 by design.
- Documents are small (median ~0.4 KB); latency here is per-document, not the 8 KB budget.
  The latency harness (M0 step 4) measures by paste size on real browsers.
