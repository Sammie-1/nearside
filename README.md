# Nearside

On-device redaction for AI chat sites, plus an offline developer toolbox.

- **Redact**: intercepts text pasted into AI chat sites, replaces secrets and personal data with typed placeholders (`<API_KEY_1>`), and restores the originals locally in the AI's answer.
- **Toolbox**: offline JSON, regex, JWT, cron and SQL tools; deterministic parsers produce the facts, an optional in-browser model explains them.

No content ever leaves the device. Spec: [docs/PRD.md](docs/PRD.md). Contributor rules: [CLAUDE.md](CLAUDE.md).

> Status: pre-release, Milestone 0 (Foundations).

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
packages/engine/   # rules, validators, entropy, fusion, placeholders, vault (TS, DOM-free)
bench/             # PasteBench, ToolBench, Playwright harness
docs/              # PRD, threat model, rule authoring guide
```

Further packages (`extension`, `webapp`, `toolbox`, …) are added as milestones reach them.

## Licence

[Apache-2.0](LICENSE)
