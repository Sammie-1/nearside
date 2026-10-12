# CLAUDE.md — Nearside

Nearside is a browser extension + local-first web app with two pillars:

1. **Redact** — intercepts text pasted into AI chat sites, replaces secrets and personal data with typed placeholders (`<API_KEY_1>`), and restores the originals locally in the AI's answer.
2. **Toolbox** — offline developer tools (JSON, regex, JWT, cron, SQL) where deterministic parsers produce the facts and a small in-browser LLM explains or generates, with every generated result verified before display.

The full spec is `docs/PRD.md`. Requirements have IDs (`FR-INT-3`, `FR-DET-1`, `FR-RH-6`, `FR-TB-9`, `NFR-7`, …). Reference the ID in code comments, tests and commit messages when implementing one. If a request conflicts with the PRD, say so before writing code.

## Non-negotiables

These are product guarantees. Never weaken them, even temporarily, even in tests or debug builds.

- **No content egress.** Paste text, original values, vault data and Toolbox inputs never go into a network request, URL, query string, log, console output, error report or telemetry event. The only allowed network traffic: store updates, the hash-verified Toolbox model download, and opt-in aggregate counters (no content, no hashes of content).
- **No remote code (MV3).** All logic and rules ship in the package. Rule packs and site adapters are signed *data* files, never code.
- **Originals live only in the vault** (IndexedDB, AES-GCM, non-extractable WebCrypto key). Never put them in DOM attributes, site-owned nodes, `localStorage`, or page-visible storage.
- **Rehydration renders in an extension-owned closed shadow-root overlay** by default. Site-owned response nodes keep the placeholders.
- **Fail closed.** On error or timeout: strict policy blocks the paste with a message; default policy inserts rules-only redaction. Never silently insert the raw paste.
- **Minimal permissions.** Host permissions only for supported AI domains; no `<all_urls>` in the default manifest.
- **No real secrets or real PII anywhere in the repo** — fixtures, tests, datasets, examples, docs. Generate format-valid fakes (e.g. `AKIAIOSFODNN7EXAMPLE`). If you find what looks like a real credential, stop and tell me.

If a change touches networking, the vault, permissions, the manifest or telemetry, call it out explicitly in your summary.

## Repo layout

```text
packages/
  engine/        # rules, validators, entropy, fusion, placeholders, vault (TS, no DOM deps)
  engine-wasm/   # RE2 + tokenizer WASM builds
  model/         # Python: training, ONNX export, quantization
  extension/     # MV3: content scripts, offscreen doc + worker, service worker, popup/options
  adapters/      # per-site JSON adapters + live-site tests
  webapp/        # PWA: scrubber, restore pane, benchmark page, tool pages
  toolbox/       # JSON, regex, JWT, cron, SQL parsers + verification
  toolbox-llm/   # model download/cache, WebLLM + WASM runtimes, prompts
bench/
  pastebench/    # synthetic generator, labelled sets, schema
  toolbench/     # Toolbox explanation/generation sets
  harness/       # Playwright runner, mock AI sites, reporters
docs/            # PRD, threat model, rule authoring guide
```

`packages/engine` must stay DOM-free so it can run in the extension worker, the web app and (later) an IDE plugin.

## Commands

Package manager: **pnpm** (workspaces). Run commands from the repo root unless noted.

```bash
pnpm install
pnpm build                 # all packages
pnpm test                  # unit tests (Vitest)
pnpm test:e2e              # Playwright against mock AI sites
pnpm lint && pnpm typecheck
pnpm bench                 # PasteBench + latency harness, writes bench/results/*.json
pnpm --filter extension dev   # build extension in watch mode → packages/extension/dist
```

Python (`packages/model`): use `uv`; run `uv run pytest` and `uv run ruff check`.

If a script above doesn't exist yet, create it consistently rather than inventing a different name.

## Code conventions

- TypeScript `strict`, ESM, no `any` (use `unknown` + narrowing). No default exports except where a framework requires them.
- Small pure functions in `engine`; side effects (storage, messaging, DOM) live at the edges.
- Heavy work never runs on the host page's main thread. Content scripts send messages to the offscreen worker; no main-thread task may exceed 50 ms (NFR-6).
- Prefer the platform and existing deps over new dependencies. Ask before adding any runtime dependency to `engine`, `extension` or `toolbox` (package size limit: 25 MB including the model).
- Python: type hints, `ruff` formatting, scripts runnable from CLI with `argparse`, deterministic seeds.

## Detection rules

- Every rule: an ID, entity type, severity, pattern, optional validator (Luhn, mod-97, JWT header decode, PEM boundaries, URI parse).
- Patterns must use the **RE2-compatible subset**: no backreferences, no lookbehind. Custom user/org rules always run through RE2 WASM.
- Each rule needs **≥ 5 positive and ≥ 5 near-miss negative** test cases.
- Placeholder grammar: `<TYPE_N>`, upper-snake type, 1-based counter per type per conversation scope; the same value maps to the same placeholder within a scope. Preserve surrounding syntax (e.g. connection-string structure).

## Performance budgets (release gates)

- Redact: p95 < 50 ms for an 8 KB paste, warm model, on the gate laptops (Core i3-10110U / Ryzen 3 3250U, 8 GB, on battery). Stage budget is in PRD § Detection engine.
- Toolbox deterministic tools: < 16 ms per update for inputs ≤ 200 KB.
- Toolbox AI: first token ≤ 2.5 s on the gate laptop with WebGPU.

When touching a hot path, add or update a benchmark and report before/after numbers. Don't claim a latency target is met from a fast dev machine — say what hardware the number came from.

## Toolbox rules

- **Deterministic first, model second.** The parser establishes meaning; the model only phrases it. Generated regex/cron must pass verification (compile, run examples, ReDoS check, re-explain) before it is shown (FR-TB-9).
- If the model's text contradicts the parser, show the deterministic output only.
- The LLM is an optional download; every tool must work fully without it.

## Testing and definition of done

A change is done when:

- [ ] `pnpm lint`, `pnpm typecheck` and `pnpm test` pass.
- [ ] New behaviour has tests; bug fixes include a regression test.
- [ ] The network-egress test still shows zero content in outgoing requests.
- [ ] Detector changes: no PasteBench regression > 0.5 points on any Critical type, hard-negative false positives do not rise.
- [ ] Docs or the PRD are updated if behaviour changed.

Never delete, skip or weaken a failing test to make a change pass. Fix the cause or tell me.

## Git and commits

**Commit attribution: none.**

- Do **not** add `Co-Authored-By: Claude …`, `Co-authored-by: … anthropic.com`, `🤖 Generated with [Claude Code]`, or any other AI attribution, signature, trailer or footer to commit messages, PR titles or PR descriptions. Commits are authored solely by the repository owner's configured git identity.
- Do not change `git config user.name` / `user.email`, and do not pass `--author`.
- A `commit-msg` hook in `.githooks/` strips AI attribution as a safety net. Never bypass hooks (`--no-verify`) and never modify or disable `.githooks/` or `core.hooksPath`.

Other rules:

- Conventional Commits: `feat(engine): add AWS secret key validator (FR-DET-1)`. Types: feat, fix, perf, refactor, test, docs, build, ci, chore.
- Small, focused commits; one logical change each.
- Only commit when asked. Never push, force-push, rebase shared branches or amend pushed commits unless explicitly asked.
- Never commit `.env*`, model weights, datasets over a few MB, or anything under `bench/results/` unless asked.

## Working style

- For anything larger than a small fix, propose a short plan (files to touch, approach, tests) and wait for my OK.
- Work one requirement ID at a time.
- When unsure about product behaviour, check `docs/PRD.md` first, then ask. Don't guess on privacy or security behaviour.
- End each task with a brief summary: what changed, how it was tested, anything risky or left undone.
