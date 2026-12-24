# Nearside

On-device redaction for AI chat sites, plus an offline developer toolbox.

- **Redact**: intercepts text pasted into AI chat sites, replaces secrets and personal data with typed placeholders (`<API_KEY_1>`), and restores the originals locally in the AI's answer.
- **Toolbox**: offline JSON, regex, JWT, cron and SQL tools; deterministic parsers produce the facts, an optional in-browser model explains them.

Website: [sammie-1.github.io/nearside](https://sammie-1.github.io/nearside/) (source in [site/](site/), deployed by [pages.yml](.github/workflows/pages.yml)).

No content ever leaves the device. Spec: [docs/PRD.md](docs/PRD.md). Contributor rules: [CLAUDE.md](CLAUDE.md).

> Status: pre-release, Milestone 1 (MVP build). CI runs lint, typecheck, unit, browser e2e (including the network-egress test) and the model tooling on every push.

## Setup

Requires Node ≥ 22 and pnpm 9.

```bash
pnpm install
sh scripts/setup-git-hooks.sh   # once per clone: enables .githooks/
```

## Commands

```bash
pnpm build       # all packages
pnpm test        # unit tests (Vitest)
pnpm test:e2e    # Playwright: mock AI sites, paste interception, network egress (needs Chrome)
pnpm lint        # ESLint (type-aware)
pnpm typecheck   # tsc per package
pnpm bench       # PasteBench + paste-latency harness -> bench/results/*.json
```

## Layout

```text
packages/engine/     # rules, validators, entropy, fusion, placeholders, vault, tokenizer (TS, DOM-free)
packages/adapters/   # per-site adapters for the launch AI sites
packages/extension/  # MV3 extension: paste interception, offscreen engine + model, restore, popup,
                     #   "Explain with Nearside" side panel
packages/webapp/     # PWA: scrubber/restore and Toolbox pages (JSON, regex, JWT, cron, SQL)
packages/toolbox/    # deterministic Toolbox cores: JSON, regex (+ PCRE2/RE2 WASM), JWT, cron, SQL (node-sql-parser)
packages/model/      # Python: NER training, ONNX export, quantization (uv)
bench/               # PasteBench, Playwright harness (mock AI sites, egress, latency, spikes)
site/                # website (GitHub Pages); site/brand is the shared colours, type and font for every UI
docs/                # PRD, model notes, spike reports
```
