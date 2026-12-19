# PRD: Nearside — On-Device Redaction and Local AI Dev Tools

Oct 12, 2026 · @Emrys

## Summary

Nearside is a browser extension plus companion web app with two pillars. Pillar 1, Redact, intercepts text pasted into AI chat tools, replaces secrets and personal data with typed placeholders such as `<API_KEY_1>`, and restores the originals locally when the answer comes back. Detection runs entirely on the user's machine using pattern rules plus a small quantized model, with a hard target of p95 under 50 ms per paste of up to 8 KB on a low-end laptop.

Pillar 2, Toolbox, is a fast, offline developer toolbox (JSON formatter, regex tester, JWT decoder, cron explainer, SQL explainer) where a small in-browser model adds "explain this regex", "write a regex from this description", "explain this SQL query" and "what does this cron mean". Nothing is uploaded, which matters because people paste live tokens into JWT decoders. The Toolbox is the daily-use hook and the SEO funnel; Redact is the reason security teams adopt it. Both share one local engine, one privacy promise and one install.

The one-sentence pitch: *paste logs and code into ChatGPT or Claude without leaking your keys, hostnames or customers' data.*

| Field | Value |
|---|---|
| Product | Nearside (working name; trademark check pending) |
| Document type | Product Requirements Document, pre-implementation |
| Status | Draft for review |
| Primary surfaces | Chrome/Edge/Brave/Firefox extension; local web app (PWA) |
| Target sites at launch | chatgpt.com, claude.ai, gemini.google.com, copilot.microsoft.com, perplexity.ai |
| Core constraint | No raw sensitive text leaves the device; detection p95 < 50 ms |
| Research angle | Edge–cloud split inference with a privacy motive; quantization and model-size tradeoffs |

Four things must be true at launch:

1. Recall of at least 0.98 on high-severity secrets (cloud keys, private keys, passwords in connection strings) on the benchmark set.
2. p95 latency under 50 ms for an 8 KB paste on the reference low-end laptop.
3. Round-trip rehydration that restores every placeholder the AI echoes back, with zero network calls carrying original values.
4. Every Toolbox tool works fully offline with zero content egress, and AI explanations are checked against a deterministic parser before they are shown.

## Problem

Engineers paste raw operational text into cloud AI tools dozens of times a day, and that text routinely carries credentials and regulated data the engineer never meant to share. The leak happens at the clipboard, before any server-side DLP or proxy can see it in context.

**What leaks, typically:**
- Cloud and SaaS credentials inside `.env` files, CI logs, Terraform state, and `curl` commands (AWS, GCP, Azure, Stripe, GitHub, Slack, OpenAI tokens).
- Passwords embedded in connection strings, Kubernetes secrets, Docker Compose files and stack traces.
- Internal infrastructure: hostnames, private IPs, VPC IDs, internal URLs, S3 bucket names.
- Personal data from production logs: customer emails, names, phone numbers, addresses, account IDs, JWTs carrying user claims.

**Why existing options fall short:**

| Option | Gap |
|---|---|
| Blocking AI tools at the network edge | Kills productivity; engineers route around it with personal devices |
| Enterprise DLP proxies | Inspect traffic after it leaves the browser; need TLS interception; weak on code and log context |
| Vendor "no training" settings | Data still leaves the company and sits in third-party logs |
| Manual redaction | Slow, inconsistent, and breaks the AI's ability to reason about the structure |
| Secret scanners (gitleaks, trufflehog) | Built for repos, not for live paste events; no PII; no rehydration |

**The insight:** the AI rarely needs the *value* of a secret, only its *role*. `<DB_PASSWORD_1>` is as useful to the model as the real password, so the cloud model can do the reasoning while the device keeps the secrets.

**Why now:** small transformer NER models now quantize to INT8/INT4 and run in-browser through WebGPU and WASM SIMD at single-digit-millisecond inference, which makes a client-side, sub-50 ms detector practical on commodity hardware.

## Goals, non-goals and success metrics

The product succeeds if engineers keep it installed because it is invisible when nothing is sensitive and trustworthy when something is.

### Goals

1. Catch sensitive content at paste time on supported AI sites, before the text enters the page's input.
2. Replace findings with stable, typed, numbered placeholders that preserve the AI's ability to reason.
3. Restore original values in AI responses locally, on demand or automatically.
4. Stay under the latency budget on cheap hardware so the paste never feels slow.
5. Produce publishable benchmark results on accuracy versus model size, quantization and latency.
6. Give security teams a policy and audit story without sending content to any server.
7. Give engineers a daily-use, offline Toolbox (JSON, regex, JWT, cron, SQL) whose local AI explains and generates expressions that are verified before display.

### Non-goals (v1)

- Not a network DLP, proxy or MDM replacement.
- No protection for typed (non-pasted) text in v1; typed-text scanning is a v2 candidate.
- No file-upload scanning (PDF, images, zip) in v1.
- No server-side detection, ever, for content. The cloud only ever sees sanitized text.
- No guarantee against a determined insider; the product prevents accidents, not exfiltration.
- No native desktop app integrations (Cursor, VS Code chat) in v1.
- The Toolbox is not a general coding assistant or chat; its AI answers only the tool in front of it.
- No cloud AI in the Toolbox by default; cloud escalation is opt-in and always passes through Redact.

### Success metrics

| Metric | Target at launch | Measured how |
|---|---|---|
| High-severity secret recall | ≥ 0.98 | Benchmark set, span-level, per entity type |
| High-severity secret precision | ≥ 0.95 | Benchmark set |
| PII recall (email, phone, name, address) | ≥ 0.92 | Benchmark set |
| False positives per 1,000 lines of clean code | ≤ 2 | Clean-code corpus |
| Detection p95 latency, 8 KB paste | < 50 ms | Reference laptop, cold and warm runs |
| Detection p99 latency, 64 KB paste | < 250 ms | Reference laptop |
| Rehydration accuracy | ≥ 99.5% of echoed placeholders restored | Round-trip test suite |
| Extension size (download) | ≤ 25 MB including model | Store package |
| Peak added memory | ≤ 150 MB | Chrome task manager on reference laptop |
| 30-day retention of installs | ≥ 40% | Opt-in anonymous counts |
| Users who disable after first week | ≤ 15% | Opt-in anonymous counts |
| GitHub stars in 90 days | 2,000 | Public repo |
| Toolbox weekly active users at 90 days | 10,000 | Opt-in anonymous counts |
| Generated regex / cron passes the user's examples | ≥ 95% | ToolBench generation split |
| Explanation sentences consistent with the parser | ≥ 97% | ToolBench + 200-item human sample |
| Deterministic tool update per keystroke, input ≤ 200 KB | < 16 ms | Harness, reference laptop |
| Toolbox AI time to first token (WebGPU) | ≤ 2.5 s gate laptop; ≤ 1 s M1 | Harness, warm model |

**Reference low-end laptop:** Intel Core i3 (10th gen) or AMD Ryzen 3 3250U, 8 GB RAM, integrated graphics, Windows 11, Chrome stable, on battery power. A secondary reference is an M1 MacBook Air for the upper bound.

## Personas and use cases

The individual engineer is the adopter; the security team is the buyer and the reason it spreads inside companies.

| Persona | Who | Core need | What would make them uninstall |
|---|---|---|---|
| Dana, backend engineer | Debugs prod incidents, pastes logs and stack traces into Claude daily | Paste fast without thinking about leaks | Any visible lag, or breaking code the AI needs to read |
| Sam, SRE / DevOps | Pastes Terraform, Helm values, kubeconfigs, CI output | Infra identifiers and keys scrubbed consistently | Hostnames over-redacted so the AI loses topology |
| Priya, security engineer | Owns AI usage policy at a 500-person company | Proof that secrets don't leave; policy she can push | No central config; no audit evidence |
| Leo, indie developer | Uses ChatGPT for side projects | Free, open source, verifiable | Telemetry or account requirement |
| Mei, data / support engineer | Pastes customer tickets and SQL results | Customer PII removed, structure kept | Names and IDs mangled so answers are useless |

### Core use cases

1. **UC-1 Paste a stack trace with an embedded token.** Dana pastes a Python traceback containing a Bearer token and an internal URL. Both are replaced; the AI explains the bug referencing `<BEARER_TOKEN_1>`; Dana sees the original restored in the answer.
2. **UC-2 Paste a config file.** Sam pastes `docker-compose.yml` with a Postgres password and an AWS key. The AI suggests a fixed file; Sam copies it back with real values restored.
3. **UC-3 Paste customer data.** Mei pastes a CSV of 50 support rows. Emails, phone numbers and names are replaced consistently, so the same customer keeps the same placeholder across rows.
4. **UC-4 Review before sending.** For a high-severity finding, a compact review panel lets the user un-redact a false positive or redact an extra term before the text is inserted.
5. **UC-5 Org policy.** Priya pushes a managed policy forcing redaction of all secrets, adding custom patterns (employee ID format, internal domain), and disabling the bypass button.
6. **UC-6 Scrub without an AI site.** Leo opens the web app, pastes text, copies the sanitized output into any tool, then pastes the AI answer back to restore values.
7. **UC-7 Allowlist.** Sam marks `localhost` and `example.com` as never-redact so they stop showing up as findings.

### Toolbox use cases

- **UC-8 Decode a production JWT offline.** Dana pastes a token from a failing request into `/jwt`. The claims decode instantly, `exp` shows "expired 3 h ago", and nothing leaves the laptop; the page warns that the token looks real.
- **UC-9 Write a regex from a description.** Sam types "match semver tags like v1.2.3 but not v1.2" plus two examples. The local model proposes a pattern; both examples pass before it is shown.
- **UC-10 Understand a cron.** Mei pastes `0 */6 * * 1-5` from a Kubernetes manifest and reads "every 6 hours on weekdays" with the next five runs in her time zone.
- **UC-11 Explain an inherited SQL query.** Leo pastes a 60-line report query and gets a step-by-step explanation, plus a flag that one join has no condition.
- **UC-12 Explain from anywhere.** Selecting a regex in a GitHub PR and choosing "Explain with Nearside" opens the side panel with the explanation.

## Scope by release

The MVP ships rules plus one small model on five AI sites in Chromium browsers; everything enterprise-shaped waits until the core loop is proven.

| Capability | MVP (v0.1) | v1.0 | v2 and later |
|---|---|---|---|
| Paste interception on supported sites | Yes | Yes | Yes |
| Typed-text and drag-drop scanning | No | Drag-drop | Typed text (debounced) |
| Pattern rules (secrets, structured PII) | ~60 rules | ~150 rules | Community rule packs |
| On-device NER model (names, addresses, free-form secrets) | 1 model, INT8 | 2 tiers (tiny / small), INT8 + INT4 | Distilled per-language models |
| Entropy + context scoring | Yes | Yes | Learned fusion |
| Placeholder replacement | Yes | Yes | Format-preserving fakes (optional) |
| Rehydration in AI responses | Manual button | Automatic in-page + copy-out | Code-block aware diff view |
| Review panel before insert | High severity only | Configurable | — |
| Web app (standalone scrubber) | Yes | Yes + vault viewer | — |
| Browsers | Chrome, Edge, Brave | + Firefox | + Safari |
| Managed policy (enterprise) | No | Chrome/Edge managed storage | Admin console, signed policies |
| Local audit log | No | Yes (counts only, no values) | SIEM export |
| Custom rules UI | No | Yes | Shared org rule packs |
| Languages for PII | English | + Spanish, German, French, Portuguese | Broader |
| Toolbox deterministic tools | JSON, regex, JWT, cron; SQL beta | + SQL GA, encoders, timestamps | + diff, curl→code, log explainer |
| Toolbox local AI (explain / generate) | Beta, opt-in model download | GA, 2 model tiers | Per-task LoRA, more languages |
| "Explain with Nearside" context menu + side panel | No | Yes | — |
| Cloud escalation through Redact | No | Opt-in | — |

**Out of scope everywhere:** scanning images or PDFs, protecting API traffic from SDKs and CLIs, and storing originals anywhere but the local device.

## Detection taxonomy

Every finding has one entity type, one severity and one default action; structured types are caught by rules, unstructured types need the model.

| Entity type | Placeholder tag | Severity | Primary detector | Default action | Examples |
|---|---|---|---|---|---|
| Cloud access key | `AWS_ACCESS_KEY`, `GCP_KEY`, `AZURE_KEY` | Critical | Rule + checksum/prefix | Redact | `AKIA…`, `AIza…` |
| Cloud secret key | `AWS_SECRET_KEY` | Critical | Rule + context + entropy | Redact | 40-char base64 near `aws_secret` |
| SaaS API token | `API_KEY` (subtype in metadata) | Critical | Rule (prefix) | Redact | `sk-…`, `ghp_…`, `xoxb-…`, `sk_live_…` |
| Private key / certificate | `PRIVATE_KEY` | Critical | Rule (PEM block) | Redact whole block | `-----BEGIN RSA PRIVATE KEY-----` |
| Password | `PASSWORD` | Critical | Rule (assignment context) + model | Redact | `password=…`, `-p…` in CLI |
| Connection string credentials | `DB_PASSWORD`, `DB_USER` | Critical | Rule (URI parser) | Redact credentials only, keep scheme/host role | `postgres://u:p@host/db` |
| JWT / bearer / session token | `JWT`, `BEARER_TOKEN`, `SESSION_ID` | High | Rule + base64 header check | Redact | `eyJhbGci…` |
| Generic high-entropy secret | `SECRET` | High | Entropy + context + model | Redact if score ≥ threshold | random 32+ char strings near `token`, `key` |
| Email address | `EMAIL` | High | Rule | Redact | `jane@acme.com` |
| Phone number | `PHONE` | High | Rule (libphonenumber-style) | Redact | `+234 803 …` |
| Person name | `PERSON` | High | Model | Redact | `Jane Okafor` |
| Postal address | `ADDRESS` | High | Model | Redact | street + city |
| Government ID / card number | `SSN`, `CARD_NUMBER`, `IBAN`, `NATIONAL_ID` | Critical | Rule + Luhn/checksum | Redact | Luhn-valid 16-digit |
| Internal hostname / domain | `HOSTNAME` | Medium | Rule (org domain list) + model | Redact | `db-prod-3.corp.acme.internal` |
| Private IP / CIDR | `IP_ADDRESS` | Medium | Rule (RFC 1918, link-local) | Redact | `10.2.14.7` |
| Public IP | `IP_ADDRESS` | Low | Rule | Flag only | `52.14.…` |
| Internal URL | `INTERNAL_URL` | Medium | Rule + org domain list | Redact host, keep path | `https://jira.acme.io/…` |
| Cloud resource ID | `RESOURCE_ID` | Low | Rule | Flag only | `arn:aws:…`, `vpc-…` |
| Customer / account ID | `CUSTOMER_ID` | Medium | Custom rules + model | Org-configurable | `cus_…`, `ACC-00012` |
| Org custom term | `CUSTOM_<NAME>` | Configurable | Dictionary / regex | Configurable | project codenames |

**Severity drives behaviour:** Critical always redacts and shows a toast; High redacts silently unless the review panel is on; Medium redacts by default and is user-adjustable; Low is flagged in the panel but not redacted.

**Placeholder grammar:** `<TYPE_N>` where `TYPE` is upper-snake from the table and `N` is a 1-based counter per type per conversation. The same original value always maps to the same placeholder inside a conversation (`jane@acme.com` is `<EMAIL_1>` every time). Structure-preserving rules keep surrounding syntax intact, so `postgres://<DB_USER_1>:<DB_PASSWORD_1>@<HOSTNAME_1>:5432/app` stays a valid-looking URI. Angle brackets were chosen because models echo them reliably and they rarely appear in natural identifiers; collisions with existing `<…>` text in code are escaped (see Placeholder design).

## Functional requirements

Requirements are numbered for traceability into tickets and tests; P0 blocks MVP, P1 blocks v1.0, P2 is later.

### Interception (FR-INT)

| ID | Requirement | Priority |
|---|---|---|
| FR-INT-1 | Capture `paste` events in the capture phase on supported sites' prompt inputs (textarea and contenteditable, including ProseMirror and Lexical editors) before the page handler runs. | P0 |
| FR-INT-2 | Read `text/plain` from the clipboard event; if `text/html` is present, sanitize the plain-text rendition and insert plain text. | P0 |
| FR-INT-3 | Call `preventDefault()`, run detection, then insert sanitized text at the caret using the editor-compatible method (`execCommand('insertText')` fallback to synthetic `InputEvent` / `beforeinput`). | P0 |
| FR-INT-4 | If detection exceeds a hard timeout (default 300 ms), insert using rules-only results and show a "partial scan" indicator; never insert raw text silently on timeout when policy is strict. *M1 implementation: the deadline is 1.5 s until the engine first reports ready (NFR-3 cold start). If the engine itself fails or misses the deadline, the content script runs the rules locally and inserts non-restorable `[redacted TYPE]` markers, because numbered placeholders created outside the vault could collide with vault entries and restore the wrong value.* | P0 |
| FR-INT-5 | Pastes under 12 characters with no rule match skip the model entirely. | P0 |
| FR-INT-6 | Provide a per-paste bypass (Ctrl/Cmd+Shift+Alt+V arms it for the next paste within 5 s, or the "insert original" button) unless disabled by policy. *Amended 2026-10-14: Chromium fires no paste event for Ctrl+Shift+Alt+V, so "hold Shift+Alt while pasting" cannot work; on macOS the chord itself pastes and the bypass applies at once.* | P0 |
| FR-INT-7 | Site adapters are declarative config (selectors, insert method, response selectors) so a site DOM change ships as a config update, not a code release. | P0 |
| FR-INT-8 | Scan drag-and-drop text into the prompt input. | P1 |
| FR-INT-9 | Scan the prompt on submit (Enter / send button) as a last-chance check: rules only, block only on Critical findings (see open question 7). | P1 |
| FR-INT-10 | Allow users to enable the extension on any additional site via the toolbar ("protect this site"), using generic textarea handling. | P1 |

### Detection (FR-DET)

| ID | Requirement | Priority |
|---|---|---|
| FR-DET-1 | Run the rule engine over the full paste; each rule emits spans with type, confidence and rule ID. | P0 |
| FR-DET-2 | Run the NER model over chunks (default 512 tokens, 64-token overlap) and merge spans across chunk boundaries. | P0 |
| FR-DET-3 | Fuse rule, model and entropy signals into one span set using the fusion policy in the Detection engine section; resolve overlaps by severity, then span length. | P0 |
| FR-DET-4 | Honour allowlists (exact values, regex, domains) and denylists (custom terms) from user and policy settings. | P0 |
| FR-DET-5 | Never treat placeholders already in the text (`<EMAIL_1>`) as findings. | P0 |
| FR-DET-6 | Expose per-type sensitivity thresholds in settings (Strict / Balanced / Relaxed presets). | P1 |
| FR-DET-7 | Learn from user corrections locally: un-redacted values join a personal allowlist after confirmation. | P1 |
| FR-DET-8 | Detect language of the paste and route PII to the matching model when multilingual models exist. | P2 |

### Replacement and rehydration (FR-RH)

| ID | Requirement | Priority |
|---|---|---|
| FR-RH-1 | Replace each span with `<TYPE_N>` per the placeholder grammar, consistent within a conversation. | P0 |
| FR-RH-2 | Store the mapping in the local vault keyed by site + conversation ID (or tab session if no ID is available). | P0 |
| FR-RH-3 | Provide a "Restore values" control on each AI response that swaps placeholders back in the rendered DOM only, never in the page's state that may sync back to the server. | P0 |
| FR-RH-4 | Copying a response or code block via the extension's copy button yields text with originals restored. | P0 |
| FR-RH-5 | Automatic rehydration of responses as they stream, with a visible indicator that values are local. | P1 |
| FR-RH-6 | Tolerate model mutations of placeholders: `<API_KEY_1>`, `API_KEY_1`, `<api_key_1>`, backticked and markdown-escaped forms. | P1 |
| FR-RH-7 | Placeholders the AI invents that don't exist in the vault are left untouched and highlighted. | P1 |
| FR-RH-8 | Vault entries expire after a configurable TTL (default 24 h) and can be wiped instantly. | P0 |

### Review UI (FR-UI)

| ID | Requirement | Priority |
|---|---|---|
| FR-UI-1 | After every redacting paste, show a non-blocking toast: counts by type and an "undo / review" link, auto-dismiss in 4 s. | P0 |
| FR-UI-2 | For Critical findings (configurable), show a blocking review panel with inline highlights; Enter accepts, Esc cancels the paste. | P0 |
| FR-UI-3 | In the review panel, click a highlight to un-redact; select text to add a redaction. | P0 |
| FR-UI-4 | Toolbar popup shows on/off per site, today's counts, and a link to the web app. | P0 |
| FR-UI-5 | Hover a placeholder in the prompt or response to see its original value in a local tooltip. | P1 |
| FR-UI-6 | Full keyboard operation and screen-reader labels for toast, panel and popup. | P0 |

### Web app (FR-WEB)

| ID | Requirement | Priority |
|---|---|---|
| FR-WEB-1 | Static PWA that works offline after first load; all detection client-side; no backend for content. | P0 |
| FR-WEB-2 | Two-pane scrubber: paste on the left, sanitized output on the right with highlights and a copy button. | P0 |
| FR-WEB-3 | "Restore" pane: paste an AI answer, get originals back using the current session's mapping. *M1 implementation: the session is the browser tab, held in worker memory only and forgotten when the tab closes; mappings are committed when the user copies the sanitized text, so live preview never consumes placeholder numbers. Built with esbuild (already in the repo) rather than Vite; the page CSP sets connect-src 'none'.* | P0 |
| FR-WEB-4 | Settings, rules and allowlist management shared with the extension when installed (via extension messaging). | P1 |
| FR-WEB-5 | Public benchmark page showing live in-browser latency on the visitor's own machine. | P1 |
| FR-WEB-6 | Vault viewer: list active mappings, wipe per conversation or all. | P1 |

### Settings and policy (FR-CFG)

| ID | Requirement | Priority |
|---|---|---|
| FR-CFG-1 | Global on/off, per-site on/off, sensitivity preset, review-panel mode. | P0 |
| FR-CFG-2 | Custom regex rules with test box and validation (reject catastrophic-backtracking patterns). | P1 |
| FR-CFG-3 | Read enterprise policy from `chrome.storage.managed`; managed keys override and lock user settings. | P1 |
| FR-CFG-4 | Import/export settings as JSON (never including vault contents). | P1 |

### Toolbox (FR-TB)

| ID | Requirement | Priority |
|---|---|---|
| FR-TB-1 | JSON, regex, JWT and cron tools work fully offline after first load, in the web app and the extension side panel. | P0 |
| FR-TB-2 | Deterministic output updates as the user types, debounced at 50 ms; inputs over 200 KB parse in a Worker. | P0 |
| FR-TB-3 | Regex tester supports JavaScript, PCRE, Python and RE2 flavours with flavour-specific errors (PCRE2 and RE2 via WASM engines; Python emulated by translation to the JavaScript engine, labelled as emulated, refusing constructs it cannot translate exactly). | P0 |
| FR-TB-4 | JWT decoder verifies HS256/384/512, RS256, ES256 and EdDSA signatures locally with a user-supplied key; never stores the token unless the user pins it. | P0 |
| FR-TB-5 | Cron explainer supports Unix, Quartz, AWS EventBridge and Kubernetes syntaxes and shows the next 10 runs in local time and UTC. | P0 |
| FR-TB-6 | Every Toolbox input runs through the Redact detector; sensitive values are badged and a "Copy sanitized" action is offered. | P0 |
| FR-TB-7 | AI features are off until the user opts in to the model download; the download shows size, source and a cancel button, and resumes if interrupted. | P0 |
| FR-TB-8 | "Explain" results stream token by token and show which parts of the input each sentence refers to (hover links sentence ↔ span). | P1 |
| FR-TB-9 | "Generate" results (regex, cron) are verified per the verification table and show pass/fail before the user can copy them. | P0 |
| FR-TB-10 | SQL tool formats and explains PostgreSQL, MySQL, SQLite, BigQuery and T-SQL; rule-based risk flags appear without the model. | P1 |
| FR-TB-11 | Context menu "Explain with Nearside" on selected text auto-detects the tool and opens the side panel. | P1 |
| FR-TB-12 | Shareable state via URL fragment (`#…`, never sent to the server) for non-sensitive inputs; disabled when the Redact detector finds anything. | P1 |
| FR-TB-13 | Optional "Ask a cloud model" escalation sanitizes with Redact, opens the user's chosen AI site, and rehydrates the answer. | P2 |
| FR-TB-14 | When the device can't run the model fast enough (no WebGPU and CPU benchmark below threshold), AI buttons explain why and deterministic output stays available. | P0 |

## UX flows

The default path adds one glance-able toast to a normal paste; only Critical findings stop the user, and restoring values is one click.

**Originals stay on the device; the cloud only sees placeholders**

```mermaid
flowchart LR
    A["User pastes<br/>Ctrl+V in AI chat"] --> B["Scan on device<br/>rules, entropy, model"]
    B --> C{"Critical?"}
    C -- yes --> D["Review panel<br/>un-redact or add"]
    C -- no --> E["Insert sanitized<br/>toast shows counts"]
    D --> E
    E --> F["User sends<br/>cloud sees tags only"]
    F --> G["AI answers<br/>placeholders echoed"]
    G --> H["Restore locally<br/>view + copy originals"]

    classDef cloud fill:#e3edf9,stroke:#3b7dd8,stroke-width:2px;
    class F,G cloud;
```

Legend: shaded steps involve the cloud model; every other step runs in the browser. (In the diagram, "User sends" and "AI answers" are the shaded steps.)

*paste-to-restore flow · 8 steps, 1 decision*

Only the send and answer steps involve the cloud; scanning, review, insertion and restoring all happen in the browser.

### Flow details

1. **First run.** Install → welcome page in the web app with a 3-step demo paste → choose preset (Balanced default) → pin toolbar icon. No account.
2. **Clean paste.** No findings → text inserts normally; no UI at all. Badge stays green.
3. **Redacting paste.** Findings → sanitized text inserts → toast "Redacted 2 API keys, 1 email · Review · Undo" for 4 s. Undo re-inserts the original after a confirm.
4. **Critical paste with review on.** Panel overlays the input with highlighted findings; click to toggle; Enter inserts, Esc cancels the paste.
5. **Response restore.** Each AI message shows a small "Restore values" chip when it contains known placeholders; auto-restore turns this on by default in v1.0.
6. **Copy-out.** Copy buttons on code blocks and messages yield originals; a toast confirms "Copied with 3 values restored".
7. **Broken site.** If the adapter can't find the input, the badge turns amber and a one-time toast says protection is off on this page, with a link to report.
8. **Web app.** Paste left → sanitized right → Copy; later, paste the AI answer into Restore → originals back.

## System architecture

One shared detection engine runs in an isolated extension worker and in the web app; the only network edges are the sanitized prompt to the AI site and signed updates from the store.

**Only sanitized text crosses from the browser to the cloud**

```mermaid
flowchart TB
    AI["AI chat service (cloud)<br/>sees placeholders, never values"]
    STORE["Extension store<br/>updates package, rules, adapters"]

    subgraph DEVICE["Your browser, on device"]
        CS["Content script (per AI site)<br/>Captures paste before the page sees it<br/>Site adapter: input + response selectors<br/>Toast, review panel, restore overlay<br/>Wraps copy buttons to restore values"]
        ENG["Detection engine (offscreen worker)<br/>Rules + validators, entropy scorer<br/>NER model on ONNX Runtime Web<br/>Fusion, allowlists, policy thresholds<br/>Builds placeholders and sanitized text"]
        VAULT["Vault (IndexedDB)<br/>AES-GCM, per conversation<br/>TTL 24 h, wipe anytime"]
        SET["Settings + policy<br/>user prefs, custom rules<br/>managed storage locks"]
        WEB["Web app + Toolbox<br/>same engine, local LLM<br/>scrub, restore, dev tools"]
    end

    AI <-- "sanitized text only" --> CS
    STORE -- "signed rules + adapters" --> ENG
    CS <--> ENG
    CS <--> VAULT
    ENG --> VAULT
    WEB --> ENG
```

Edges as drawn: AI chat service ↔ content script (labelled "sanitized text only"); extension store → detection engine (labelled "signed rules + adapters"); content script ↔ detection engine; content script ↔ vault; detection engine → vault; web app + Toolbox → detection engine. Settings + policy is shown inside the device boundary with no drawn connector. The content script and detection engine boxes are highlighted.

*system architecture · on-device components and the two network edges*

The content script never runs the model itself, so the AI site's main thread stays responsive; the vault is reachable only from extension contexts.

### Component responsibilities

| Component | Tech | Owns |
|---|---|---|
| Content script | TypeScript, injected at `document_start` on adapter domains | Paste capture, editor insertion, toast/review UI in a closed shadow root, response observation, copy interception |
| Site adapters | Versioned JSON, shipped in package | Selectors, insert strategy, conversation ID extraction, health checks |
| Offscreen document + Worker | MV3 `chrome.offscreen` (Chrome), background page (Firefox), dedicated Worker | Model lifecycle, warm-up, idle unload, detection requests |
| Detection engine | TS core; optional Rust→WASM for regex and tokenizer; ONNX Runtime Web | Rules, validators, entropy, model inference, fusion, replacement |
| Vault | IndexedDB + WebCrypto | Placeholder maps, counters, TTL expiry |
| Service worker (background) | MV3 service worker | Message routing, policy loading, badge state, alarms for TTL cleanup |
| Popup + options page | Preact or Svelte, small bundle | Toggles, presets, allowlist, rules UI, vault wipe |
| Web app | Static PWA (Vite), hosted on a CDN, fully client-side | Standalone scrubber/restore, benchmark page, onboarding |
| Toolbox | Per-tool parsers (regex AST, cron, SQL parser in WASM, streaming JSON), WebLLM / llama.cpp WASM, Worker per tool | Deterministic results, grounded prompts, constrained decoding, verification, model download and cache |

### Message contract (content script → engine)

```json
{ "type": "scan", "requestId": "r_41", "scope": "claude.ai:conv_8f2c",
  "text": "…", "contentKind": "auto", "deadlineMs": 300 }
```

Response:

```json
{ "requestId": "r_41", "sanitized": "…", "findings": [{ "start": 112, "end": 152,
  "type": "AWS_SECRET_KEY", "severity": "critical", "detector": "rule:aws-secret",
  "confidence": 0.99, "placeholder": "<AWS_SECRET_KEY_1>" }],
  "timings": { "rulesMs": 3.1, "modelMs": 21.4, "totalMs": 27.9 }, "partial": false }
```

Original values travel only inside extension messaging between the content script, worker and vault; they are never placed in DOM attributes, URLs or page-visible storage.

## Detection engine

Rules do most of the work cheaply; the model handles what rules cannot see (names, addresses, free-form passwords, context-dependent identifiers); a fusion layer decides.

### Pipeline stages

1. **Pre-process (≤ 2 ms).** Normalize line endings, detect content kind (log, code, config, JSON, CSV, prose) with cheap heuristics, mask existing placeholders.
2. **Rule engine (≤ 5 ms for 8 KB).** Compiled regex set with prefix anchors, run in a single pass using a multi-pattern engine (Hyperscan-style via `RegExp` alternation buckets or a Rust/WASM `regex-automata` build). Validators then confirm candidates: Luhn, IBAN mod-97, AWS key checksum shape, JWT header decode, PEM boundaries, URI parse.
3. **Entropy and context scorer (≤ 2 ms).** Shannon entropy and character-class mix for tokens ≥ 16 chars; boosted by nearby keywords (`key`, `secret`, `token`, `pwd`, `auth`) within a 40-char window and by assignment syntax (`=`, `:`, `--flag`).
4. **Model pass (≤ 30 ms for 8 KB warm; superseded, see decision below).** Token classification over chunks; skipped for chunks that are pure base64/hex blobs already handled by rules, and for content kinds where the model adds nothing (minified JS). Since RQ6: only gated prose-like lines, rule findings masked, in line-aligned windows, off the insert path.

> **Decision 2026-10-12 (M0 runtime spike, [docs/spikes/m0-runtime.md](spikes/m0-runtime.md)).** A BERT-class model over the whole paste cannot meet this budget: 8 KB of engineering text is ~4,000 tokens (9 chunks), and on the M0 dev machine BERT-tiny took ~220 ms and BERT-mini ~1.1–1.3 s p95 in the browser. Plan of record:
> 1. **Gate the model (RQ6):** run it only on prose-like segments (sentences, CSV text columns, comments), where model-only types (names, addresses, free-form secrets) occur. Rules carry every Critical type.
> 2. **Rules-first insertion:** the paste is inserted within the 50 ms budget with all rule findings redacted; the gated model pass runs in the background and offers further redactions (toast / review panel) before send, with the FR-INT-9 send-time check as backstop. This extends NFR-2's > 256 KB behaviour to all pastes.
> 3. **Smaller model:** benchmark the BiLSTM-CRF and a distilled 1-layer transformer in M1, alongside training.
> 4. **Gate 1 restated** (see Milestones): budgets apply to the paste-to-insert path and to the gated model pass separately.
>
> **RQ6 result 2026-10-14 ([spike doc](spikes/m0-runtime.md#rq6-follow-up-gate-the-model-2026-10-14)).** The per-line gate plus `<TYPE>` masking of rule findings keeps 16% of model tokens on dense 8 KB PasteBench pastes (7–11% on mixed/clean) and reaches every PERSON and ADDRESS gold span (synthetic, tuned-on data: an upper bound). Gated lines are packed whole into 256-token windows without overlap; FR-DET-2's 512/64 chunking remains for lines longer than a window. On the M0 dev machine BERT-tiny INT8 (WASM threads) runs the gated 8 KB pass in 30–55 ms p95; BERT-mini needs 96–231 ms. Consequences: **gated-model budget p95 < 150 ms for 8 KB on the gate laptops**; model v1 targets BERT-tiny size (≈ 4 M parameters) unless M1 shows a larger model fits.
>
> **Model v1 2026-10-17 ([docs/model/ner-v1.md](model/ner-v1.md)).** BERT-tiny INT8 (4.5 MB), PERSON + ADDRESS, trained on gated, masked PasteBench text with disjoint name pools and a free-prose bank. PasteBench test (unseen names, same templates): PERSON strict F1 0.96, ADDRESS 1.00, no hard-negative false positives outside unlabelled git-log authors. Hand-written held-out prose: precision 0.57, recall 0.73. Consequence: model findings stay suggestions (user-confirmed), never automatic redaction, until realistic labelled data (realistic-test split) lifts the held-out numbers. *2026-10-24: shipped in the extension that way. The model runs in its own offscreen worker, separate from the rules/vault worker, because sharing one worker delayed pastes past the deadline while the model loaded.*
5. **Fusion and policy (≤ 2 ms).** Merge spans, apply thresholds, allowlists and severity actions.
6. **Replace (≤ 1 ms).** Build sanitized text and vault entries.

### Latency budget, 8 KB paste, reference laptop, warm model

| Stage | Budget (ms) |
|---|---|
| Event capture, clipboard read, message to worker | 3 |
| Pre-process + rules + entropy | 9 |
| Tokenize + model inference | 30 |
| Fusion, replace, vault write | 3 |
| Insert into editor + toast render | 5 |
| **Total p95** | **50** |

Cold start (first paste after browser launch) is allowed 400 ms, hidden by pre-warming the model in the offscreen document at extension startup and on first visit to a supported site.

### Model candidates

| Candidate | Params | Est. INT8 size | Notes |
|---|---|---|---|
| Custom BiLSTM-CRF over char + BPE | 1–3 M | 2–5 MB | Fastest; weakest on names in prose |
| BERT-tiny (2 layers, 128 hidden) | 4.4 M | ~5 MB | Very fast; baseline |
| BERT-mini (4 layers, 256 hidden) | 11 M | ~12 MB | Likely MVP default |
| MiniLM-L6 / small (6 layers, 384) | 22 M | ~23 MB | Accuracy ceiling within budget; INT4 needed |
| DeBERTa-v3-xsmall (12 layers, 384) | 22 M + embeddings | ~35 MB | Best accuracy; likely over budget on i3 |
| Code-aware tokenizer variants of the above | same | same | Test BPE trained on logs/code vs WordPiece |

All candidates are fine-tuned for token classification with BIO tags over the taxonomy's model-detected types (`PERSON`, `ADDRESS`, `PASSWORD`, `SECRET`, `HOSTNAME`, `CUSTOMER_ID`, `ORG_INTERNAL`). Training data comes from the synthetic generator plus public NER corpora (see Evaluation).

### Runtime

- ONNX Runtime Web as primary runtime: WebGPU execution provider where available, WASM SIMD + threads (requires cross-origin isolation in the offscreen document) as fallback.
- Transformers.js tokenizers, or a Rust tokenizer compiled to WASM if tokenization exceeds 5 ms.
- Model runs in an extension **offscreen document** (Chrome MV3) or background script (Firefox) inside a dedicated Worker so the page thread never blocks.
- Model weights ship inside the extension package (no download from a CDN), verified by hash at load.

### Fusion policy (v1, rule-based)

- A validated rule hit wins and sets type and severity.
- A model span with confidence ≥ τ_type is accepted; τ defaults per type are set on the validation split to hit recall targets.
- Entropy-only candidates need entropy ≥ 3.5 bits/char, length ≥ 20, and a context keyword, or a model `SECRET` score ≥ 0.5. Pure-hex values use a 3.0 bits/char floor instead: hex caps at 4 bits/char, and a flat 3.5 misses ~19% of random 32-char hex secrets (sampled). Both thresholds are to be re-tuned on PasteBench validation.
- Overlaps: higher severity wins; ties go to the longer span.
- Allowlisted values are dropped last, after fusion, so they can't be re-introduced by another detector.

A learned fusion (logistic regression over detector features) is a v2 research item.

## Placeholder and rehydration design

The vault is a local, encrypted, per-conversation map from placeholder to original; rehydration only ever changes what the user sees and copies, never what the AI site stores.

### Vault data model

```json
{
  "scope": "claude.ai:conv_8f2c…",
  "createdAt": "2026-10-12T09:14:03Z",
  "expiresAt": "2026-10-13T09:14:03Z",
  "counters": { "EMAIL": 2, "API_KEY": 1 },
  "entries": [
    { "ph": "<EMAIL_1>", "type": "EMAIL", "hash": "hmac-sha256:…", "ct": "<AES-GCM ciphertext>" },
    { "ph": "<API_KEY_1>", "type": "API_KEY", "subtype": "openai", "hash": "…", "ct": "…" }
  ]
}
```

- Stored in IndexedDB under the extension origin, never in page storage.
- Values encrypted with AES-GCM using a non-extractable WebCrypto key generated per install and held in IndexedDB; the HMAC lets the engine find "same value, same placeholder" without decrypting all entries.
- Scope key = site + conversation ID parsed from the URL; new chats without an ID use a tab-session scope that is re-keyed when the URL gains an ID.
- TTL default 24 h, max 30 days, "wipe all" from popup; policy can force a shorter TTL.

### Collision and escaping rules

- If the paste already contains text matching `<[A-Z_]+_\d+>`, those literals are escaped to `<​TYPE_N>` (zero-width space, U+200B, after `<`) and restored on copy-out, so they are never confused with real placeholders. Escaping is exactly reversible: it adds one U+200B to every `<`+U+200B*+`TYPE_N>` literal, and unescaping removes one.
- Exception: a literal that is already a placeholder of the current scope (e.g. the user re-pastes part of an AI answer) is a real placeholder; it passes through unescaped and is not a finding (FR-DET-5).
- Number reservation: because an AI may drop the invisible character when echoing, escaping alone cannot prevent a mis-restore. For known entity types, any literal `TYPE_N` in the paste (bracketed or bare, any case) raises that type's counter to at least `N`, so the scope never allocates a placeholder that collides with user text.
- Propagation: once a Critical or High value is redacted anywhere in a paste, every other whole-token occurrence of it (≥ 6 characters) gets the same placeholder, e.g. `POSTGRES_USER: svc_billing` next to a URI whose user was redacted. Medium values are replaced where their own rules find them. The placeholder key is the value alone, so one value detected as two types (`POSTGRES_PASSWORD` and the password inside `DATABASE_URL`) shares one placeholder.
- Counters continue across pastes in the same scope, so a second paste's new email becomes `<EMAIL_3>`, not a reused number.

### Rehydration matching

| AI output form | Match? |
|---|---|
| `<API_KEY_1>` exact | Yes |
| `` `<API_KEY_1>` `` in inline code or fenced block | Yes |
| `&lt;API_KEY_1&gt;` (HTML-escaped) | Yes |
| `API_KEY_1` without brackets, as a whole word | Yes, if it exists in the vault |
| `<api_key_1>` lower case | Yes |
| `<API_KEY_7>` not in vault | No; highlighted as unknown |
| `<API_KEY>` (no number) when only one exists | Offer, don't auto-apply |

### Where rehydration happens

- **Display:** a MutationObserver watches response containers and renders the restored response in an extension-owned closed shadow-root overlay, with restored values marked by a dotted underline and a "restored locally" tooltip. Site-owned nodes keep the placeholders, so the page's scripts and state never see originals. Whether an inline swap is acceptable for some sites is an open question.
- **Copy-out:** the extension wraps the site's copy buttons and intercepts `copy` events inside responses to restore values in the clipboard.
- **Never:** editing the prompt history, re-sending, or any DOM the site serializes back to its server (edit-message boxes are excluded).

**Placeholder style option:** v2 adds format-preserving fakes (a fake but valid-looking AWS key, `user1@example.invalid`) for cases where the AI's answer depends on format. Default remains typed tags because they are unambiguous to rehydrate.

## Toolbox: local AI developer tools

The Toolbox is a set of offline developer utilities where deterministic parsers produce the facts and a small in-browser model turns them into plain-language explanations or generates new expressions that are verified before display.

**Why it belongs in this product.** JSON formatters, regex testers, JWT decoders and cron explainers are among the most visited developer sites, so they bring daily usage and search traffic that a redaction tool alone never gets. People paste live tokens, production payloads and real SQL into them, which is the same leak Redact exists to prevent. The space is crowded, so the differentiator has to be specific: offline-capable, local AI, and secret-aware.

### Tools at launch

| Tool | Deterministic core | Local AI features | Secret-aware behaviour | Release |
|---|---|---|---|---|
| JSON | Format, validate with line/column errors, minify, JSONPath query, JSON↔YAML, tree view, diff | "Explain this payload", infer TypeScript types / JSON Schema with model-suggested names | Redact detector badges sensitive fields; "Copy sanitized" | v0.1 |
| Regex | Live match highlighting, capture groups, flavours (JavaScript, PCRE, Python, Go RE2), substitution preview | "Explain this regex", "write a regex from this description" with test strings, ReDoS warning | Test strings scanned like any paste | v0.1 |
| JWT | Decode header and payload, human-readable `exp`/`iat`/`nbf`, signature check with a user-supplied secret or public key via WebCrypto, `alg: none` and HS/RS confusion warnings | "Explain these claims" | Warns when a token looks live (unexpired, real issuer); token never stored by default | v0.1 |
| Cron | Parse Unix 5-field, Quartz 6/7-field, AWS EventBridge, Kubernetes CronJob; next 10 runs in local time and UTC | "What does this mean" (rephrased from the parser), "write a cron from a description" | — | v0.1 |
| SQL | Format, dialect detection (PostgreSQL, MySQL, SQLite, BigQuery, T-SQL), parse to AST | "Explain this query" step by step, risk flags (UPDATE/DELETE without WHERE, cartesian joins, `SELECT *` on wide tables) | Literal values (emails, IDs) in queries badged | v0.1 beta |
| Later candidates | Base64/URL/hex, timestamps, UUID, hashes, text diff, curl→code, log explainer | Per tool | Inherits Redact | v1.0+ |

**Deterministic first, model second.** The model never decides what an expression means; it only phrases what the parser already established, and anything it generates is checked mechanically.

| Feature | Grounding passed to the model | Check before showing |
|---|---|---|
| Explain regex | Regex AST (node type, range, quantifier, flags) | Every AST node maps to a sentence; unexplained nodes get a templated fallback line |
| Generate regex | Description + optional should-match / should-not-match examples | Compile in the chosen flavour, run all examples, retry up to 3 times, show pass/fail per example, static ReDoS check |
| Explain cron | Deterministic explainer output and next-run list | Model text must not contradict the computed next runs; if it does, show the deterministic text only |
| Generate cron | Description + chosen dialect | Parse the result, re-explain it deterministically, show the next 5 runs for the user to confirm |
| Explain SQL | AST with tables, columns, joins, filters | Every referenced table and column exists in the AST; risk flags come from rules, not the model |
| Explain JWT / JSON | Decoded claims; RFC 7519 registered-claim definitions | Registered claims use fixed text; model only covers custom claims, marked as "likely meaning" |

### Model and runtime

- One shared small instruction-tuned code model, 0.5B–1.5B parameters, 4-bit quantized. Candidates: Qwen2.5-Coder-0.5B/1.5B-Instruct, SmolLM2-1.7B-Instruct, Llama-3.2-1B-Instruct; a ~3.8B model as an accuracy ceiling only.
- Optional task-specific LoRA fine-tune on regex, cron and SQL explanation pairs generated from parsers.
- Runtime: WebLLM / MLC on WebGPU as primary; a llama.cpp WASM build or ONNX Runtime Web for CPU fallback; Chrome's built-in on-device model (Prompt API) as an alternative backend where present.
- Constrained decoding (grammar or JSON-schema) for generation tasks so output is always parseable.
- The model is an **optional, one-time download** (roughly 300 MB–1 GB depending on tier), cached in Cache Storage / OPFS. It is never bundled in the extension, so the 25 MB package limit still holds. Deterministic tools work without it.
- Model files are hash-verified; the download is the only network request the Toolbox makes, and it carries no user content.

### Surfaces

- Web app routes `/json`, `/regex`, `/jwt`, `/cron`, `/sql`: static, indexable pages with fast first paint, installable as a PWA.
- Extension side panel with the same tools, plus a context menu "Explain with Nearside" on selected text anywhere, which detects whether it is a regex, cron, SQL, JWT or JSON.
- Omnibox keyword (e.g. `ns cron 0 */6 * * *`).

**Link to Redact (the edge–cloud story again).** When a local answer isn't good enough, "Ask a cloud model" sends the input through Redact first and rehydrates the answer locally. This is opt-in, off by default, and disabled entirely under strict enterprise policy.

## Non-functional requirements

Performance and privacy constraints are release gates, not aspirations; a build that misses them does not ship.

| ID | Area | Requirement |
|---|---|---|
| NFR-1 | Latency | p95 < 50 ms, p99 < 80 ms for 8 KB paste, warm, reference laptop on battery. |
| NFR-2 | Latency | p95 < 250 ms for 64 KB; pastes > 256 KB use rules-only plus a model pass in the background with the review panel forced. |
| NFR-3 | Cold start | Model ready ≤ 1.5 s after extension start; first paste ≤ 400 ms. |
| NFR-4 | Memory | ≤ 150 MB added peak; model released after 10 min idle, reloaded on next supported-site visit. |
| NFR-5 | Size | Extension package ≤ 25 MB (store limits and update cost). |
| NFR-6 | CPU | No measurable input lag on the host page (Long Tasks API: zero tasks > 50 ms on the main thread caused by the extension). |
| NFR-7 | Privacy | Zero network requests containing paste content or vault data; verified by automated network-capture tests in CI. |
| NFR-8 | Privacy | No remote code; all logic and rules ship in the package (MV3 compliance). Rule/adapter updates are signed data files, not code. |
| NFR-9 | Permissions | Host permissions limited to supported AI domains by default; optional permissions requested per added site. No `<all_urls>` in default install. |
| NFR-10 | Security | Vault encrypted at rest; key non-extractable; no plaintext originals in logs, console or error reports. |
| NFR-11 | Reliability | If the extension throws, the paste falls back per policy: strict = block with message; default = rules-only redaction; never silent raw insert. |
| NFR-12 | Compatibility | Chrome/Edge/Brave current and current-1; Firefox ESR + current (v1.0). Windows, macOS, Linux, ChromeOS. |
| NFR-13 | Accessibility | WCAG 2.2 AA for all extension and web app UI. |
| NFR-14 | Localization | UI strings externalized; English at MVP. |
| NFR-15 | Maintainability | Site adapters updatable within 24 h of a breaking DOM change; synthetic DOM tests per site run nightly against live sites. |
| NFR-16 | Openness | Detection engine, rules and benchmark open source (Apache-2.0); reproducible builds so the store package can be verified against source. |
| NFR-17 | Toolbox latency | Deterministic tools render within one frame (< 16 ms) for inputs ≤ 200 KB; JSON up to 10 MB formats in < 1 s in a Worker. AI: first token ≤ 2.5 s and a ~120-token explanation ≤ 6 s on the gate laptop with WebGPU. |
| NFR-18 | Toolbox resources | Model download ≤ 1 GB for the default tier and ≤ 400 MB for the small tier; LLM runtime peak memory ≤ 1.5 GB and released after 5 min idle; the Redact model and the Toolbox model never load into the same Worker. |
| NFR-19 | Toolbox web performance | Each tool page: Largest Contentful Paint < 1.2 s on a mid-range phone over 4G, JavaScript ≤ 150 KB gzipped before the tool's parser loads, Lighthouse performance ≥ 95. |

## Threat model and privacy guarantees

Nearside defends against accidental disclosure by an honest user; it does not defend against a malicious user, a compromised machine or a compromised browser.

### What we guarantee

- Detection, replacement and rehydration run entirely in the browser; original values never cross the network from our code.
- We operate no server that receives content. The only network traffic is store updates and, if opted in, anonymous counters.
- The source is open and builds are reproducible, so these claims are verifiable.

### Threats and responses

| Threat | In scope? | Response |
|---|---|---|
| User pastes secrets by accident | Yes | Core product |
| Detector misses a secret (false negative) | Yes | Layered detectors, Critical recall gate, review panel, honest docs about limits |
| AI site reads original text via DOM before our handler | Yes | Capture-phase listener at `document_start`; integration tests per site; fail closed in strict mode |
| AI site's scripts read rehydrated responses in the DOM | Yes | Rehydrate in a closed shadow root overlay, not in site-owned nodes; copy-out uses our own clipboard write |
| Site DOM change silently breaks interception | Yes | Adapter health check on load; badge turns red and toast warns when the input is not hooked |
| Malicious page abuses extension messaging to read the vault | Yes | Vault only accessible from extension contexts; no externally connectable messaging except the verified web app origin, which never receives values |
| Clipboard history tools capture the original | Partly | Out of our control; documented. The sanitized text is what we insert, but the OS clipboard still holds the original |
| Malware or a malicious extension on the device | No | Documented as out of scope |
| Insider deliberately bypassing | No | Policy can disable bypass and log counts, but determined users can retype text |
| Re-identification from redacted structure | Partly | Placeholders reveal types and counts; documented; optional "type-blind" mode uses `<REDACTED_N>` |
| Supply-chain compromise of model or rules | Yes | Hash-pinned assets, signed release artifacts, two-person release approval |
| Tampered Toolbox model download | Yes | Hash-pinned model files listed in the signed package; download only from our release host; verify before load |
| Tokens or payloads pasted into tools persist on disk | Yes | Toolbox inputs held in memory only unless pinned; pinned items encrypted like the vault; shareable URLs disabled when secrets are found |

**Privacy posture for store listings and enterprise review:** no account, no PII collection, no content telemetry, data stays in IndexedDB on the device, wipe on uninstall.

## Evaluation and benchmarking plan

No public benchmark covers secrets and PII inside real engineering pastes, so building one, PasteBench, is a deliverable in its own right and the backbone of every model decision.

### PasteBench dataset

| Split | Source | Target size | Purpose |
|---|---|---|---|
| Synthetic-train | Template generator: real-world log/config/code skeletons with injected fake secrets and PII (Faker + provider-format key generators) | 200k documents | Model training |
| Synthetic-val | Same generator, held-out templates | 10k | Threshold tuning |
| Realistic-test | Public GitHub issues, Stack Overflow posts, CI logs and gists with secrets swapped for format-valid fakes; hand-labelled | 3k documents, ~25k spans | Headline numbers |
| Hard-negative | Clean code, hashes, UUIDs, base64 images, commit SHAs, test fixtures, `example.com` | 5k documents | False-positive rate |
| Adversarial | Secrets split across lines, URL-encoded, in comments, in non-English logs, near-miss formats | 1k documents | Robustness |
| Prose-PII | Public NER corpora (CoNLL-2003, OntoNotes subsets, ai4privacy-style PII sets) re-tagged to our schema | 5k | Names and addresses in prose |

No real secrets or real customer data are ever stored. Every key in the dataset is generated and invalid; real leaked keys found while mining are discarded, not swapped.

**Labelling:** two annotators per realistic-test document, adjudication on disagreement, Cohen's κ reported per type (target ≥ 0.85). Label Studio with a custom span schema.

### Metrics

- Span-level precision, recall, F1 per entity type and per severity, strict and partial (overlap ≥ 50%) match.
- Leak rate: share of documents where at least one Critical value survives (the metric a security team cares about).
- False positives per 1,000 clean lines.
- Utility retention: share of AI answers judged equally useful on sanitized vs original input (LLM-as-judge plus a 200-item human sample).
- Latency: p50/p95/p99 by paste size (1, 4, 8, 32, 64 KB), warm and cold, per runtime (WebGPU, WASM-SIMD-threads, WASM-single-thread).
- Resource: model load time, peak memory, package size, energy (battery drain over 1,000 pastes).

### Baselines to beat or match

- Rules-only (our engine without the model).
- gitleaks and trufflehog rule sets ported to the same harness (secrets only).
- Microsoft Presidio with spaCy `en_core_web_sm` / `lg` (PII; server-side reference, not latency-comparable).
- A large cloud LLM prompted as a redactor (accuracy ceiling reference only).

### Hardware matrix

| Device | CPU / GPU | RAM | Role |
|---|---|---|---|
| Reference low-end Windows laptop | Core i3-10110U / UHD | 8 GB | Gate |
| Low-end AMD laptop | Ryzen 3 3250U / Vega 3 | 8 GB | Gate |
| Chromebook | Celeron N4500 | 4 GB | Stretch (report, no gate) |
| MacBook Air | Apple M1 | 8 GB | Upper bound |
| Mid-range Windows | Core i5-1235U / Iris Xe | 16 GB | Typical user |

**Harness:** a Playwright runner loads the extension in each browser, replays PasteBench documents as real paste events into a local mock of each AI site, records spans and timings via `performance.mark`, and writes JSON results. Results publish to the web app's benchmark page and the repo on every release.

**ToolBench (Toolbox evaluation).** A second, smaller benchmark: 1,000 regexes with human-written explanations and description→pattern pairs with test strings, 500 cron expressions across 4 dialects, 500 SQL queries across 5 dialects, and 300 JWTs with custom claims. Metrics are factual consistency of explanations against the parser (automatic, plus a human sample), generation pass rate on held-out examples, and time to first token and total time per device. Baselines are deterministic-only output (cronstrue-style text), the same tasks on a frontier cloud model as a ceiling, and each candidate local model with and without grounding.

## Research questions and experiments

The research contribution is a measured accuracy–latency frontier for on-device sensitive-data detection in the browser, plus evidence that sanitization costs the cloud model little utility.

| ID | Question | Experiment | Output |
|---|---|---|---|
| RQ1 | What is the smallest model that meets recall targets on model-only types? | Train BERT-tiny, -mini, MiniLM-L6, DeBERTa-xsmall, BiLSTM-CRF on PasteBench; evaluate on realistic-test | F1 vs params curve per type |
| RQ2 | How much accuracy does quantization cost? | FP32 → FP16 → dynamic INT8 → static INT8 (calibrated) → INT4 weight-only (GPTQ/AWQ-style); QAT for the best candidate | Δ F1 and Δ latency per scheme |
| RQ3 | Which runtime wins on low-end hardware? | ONNX Runtime Web WebGPU vs WASM-SIMD-threads vs WASM-single; also WebNN where available | Latency table by device × runtime |
| RQ4 | How much does the model add over rules? | Ablation: rules, rules+entropy, rules+model, all three | Marginal recall and FP per detector |
| RQ5 | Does a code/log-trained tokenizer beat WordPiece? | Retrain tokenizer on logs and code; compare token counts and F1 | Tokens/KB and F1 |
| RQ6 | Can we skip the model on most pastes? | Train a tiny gate (logistic over cheap features) predicting "model will add a span"; measure skip rate vs missed spans | Mean latency reduction at fixed recall |
| RQ7 | Does sanitization hurt answer quality? | 500 real-style debugging tasks answered by 2 frontier models on original vs sanitized input; LLM judge + human sample | Utility retention % by placeholder style |
| RQ8 | Typed tags vs format-preserving fakes? | Same as RQ7 with both styles | Utility and rehydration accuracy |
| RQ9 | How robust is rehydration to model rewriting? | Count placeholder mutations across models and prompt types | Mutation taxonomy and match rate |
| RQ10 | Distillation from a large teacher? | Label 1M unlabelled pastes with a large model; distill into the chosen student | Δ F1 vs synthetic-only training |
| RQ11 | How small can the Toolbox model be when it is grounded on parser output? | 0.5B, 1B, 1.5B, ~3.8B models at q4, with and without AST grounding, on ToolBench | Consistency and pass rate vs size; value of grounding |
| RQ12 | Does verify-and-retry close the gap to cloud models on generation? | Pass rate at 1, 2 and 3 attempts vs a frontier model at 1 attempt | Pass@k curve and added latency |
| RQ13 | Does a parser-generated LoRA beat a general instruct model? | Fine-tune on synthetic explanation pairs; compare on human-written ToolBench items | Δ consistency, Δ human preference |
| RQ14 | Which runtime serves a 1B LLM best on low-end laptops? | WebLLM WebGPU vs llama.cpp WASM vs Chrome built-in model, on the hardware matrix | Tokens/s, first-token time, memory per device |

**Decision rule for the shipped model:** pick the smallest model whose INT8 or INT4 variant meets the Critical and High recall gates on realistic-test and fits the 30 ms inference budget at p95 on both gate laptops. Ties go to the smaller package.

**Publication targets:** a workshop paper or arXiv preprint on the frontier and PasteBench; an engineering blog post with the interactive benchmark page.

## Enterprise and admin requirements

Security teams deploy through the browser management tools they already use, and they get counts and policy enforcement without ever receiving content.

| ID | Requirement | Release |
|---|---|---|
| ENT-1 | Force-install via Chrome Enterprise / Google Admin, Microsoft Intune / Edge policies, and Firefox `policies.json`. | v1.0 |
| ENT-2 | Managed policy schema (`chrome.storage.managed`) covering: enabled sites, sensitivity per type, review-panel mode, bypass allowed, TTL, custom rules, allowlists, org domains, telemetry mode. | v1.0 |
| ENT-3 | Managed settings appear locked in the UI with "set by your organization". | v1.0 |
| ENT-4 | Org domain list marks hostnames and URLs under those domains as `HOSTNAME` / `INTERNAL_URL` with Medium severity by default. | v1.0 |
| ENT-5 | Local audit log of events (timestamp, site, entity type counts, action taken, bypass used) with no values or hashes of values. | v1.0 |
| ENT-6 | Optional audit forwarding to an org-owned HTTPS endpoint or syslog collector configured by policy, sending only ENT-5 fields. | v2 |
| ENT-7 | Block mode: for configured sites, block paste entirely if Critical findings exist, with a custom message and a link to policy. | v1.0 |
| ENT-8 | Signed rule packs distributed by URL in policy; signature verified with an org public key. | v2 |
| ENT-9 | Admin console (hosted, optional) for authoring policy JSON and viewing aggregate counts from ENT-6. | v2 |
| ENT-10 | Security documentation pack: architecture, data-flow diagram, SOC 2-friendly control descriptions, CAIQ-lite answers, third-party pen-test summary. | v1.0 |

### Example managed policy

```json
{
  "enabledSites": ["chatgpt.com", "claude.ai", "gemini.google.com"],
  "preset": "strict",
  "reviewPanel": "critical",
  "allowBypass": false,
  "vaultTtlHours": 8,
  "orgDomains": ["acme.internal", "acme.io"],
  "customRules": [
    { "name": "EMPLOYEE_ID", "pattern": "\\bEMP-\\d{6}\\b", "severity": "high" }
  ],
  "allowlist": ["localhost", "example.com"],
  "telemetry": "off"
}
```

## Telemetry and analytics

Telemetry is off by default; when a user opts in, only aggregate counters are sent, never content, values, hashes or URLs beyond the site's registrable domain.

| Event / counter | Fields | Why we need it |
|---|---|---|
| `daily_active` | install ID (random, rotates every 30 days), browser, version | Retention metric |
| `paste_scanned` (daily aggregate) | count, size bucket, site domain | Usage shape |
| `findings` (daily aggregate) | counts per entity type | Which detectors matter |
| `latency` (daily histogram) | p50/p95/p99 buckets, runtime, size bucket | Field validation of the 50 ms target |
| `user_correction` (daily aggregate) | un-redact count per type, add-redaction count per type | False-positive and false-negative proxies |
| `adapter_failure` | site domain, adapter version | Detect DOM breakage fast |
| `rehydration` (daily aggregate) | placeholders seen, restored, unknown | Rehydration accuracy in the field |

- Aggregation happens on-device; one batched request per day at most.
- Endpoint is self-hosted (e.g. Plausible-style or a minimal Cloudflare Worker); no third-party analytics SDKs.
- Enterprise policy can force telemetry off or redirect counters to the org's own endpoint.
- The exact payload is viewable in the settings page before opt-in.

## Go-to-market and adoption

Launch is bottom-up and open source: a free extension and a demo that proves itself in ten seconds, then a paid enterprise tier once security teams start asking for policy.

**Positioning:** "Paste anything into ChatGPT or Claude. Your secrets never leave your laptop."

### Launch assets

- A 20-second GIF: paste a `.env` file, watch keys turn into `<AWS_SECRET_KEY_1>`, get an answer, click restore.
- The web app's live demo with sample "dirty" pastes and an in-browser latency readout ("scanned in 14 ms on your machine").
- The PasteBench results page and preprint, which give the Hacker News thread something technical to argue about.
- A clear "what we don't catch" page; honesty about limits earns trust with security audiences.

### Channels and sequence

1. Private beta with 30–50 engineers from 5 friendly companies; fix site adapters and false positives.
2. Show HN with the repo, demo and benchmark; same-day posts to r/programming, r/devops, r/netsec, r/ChatGPT and X/Twitter.
3. Chrome Web Store and Firefox Add-ons listings with security-focused copy.
4. Outreach to security newsletters and podcasts (tl;dr sec, Risky Business-style shows) with the benchmark angle.
5. Enterprise pilot programme for security teams who arrive through employees' installs.

### Business model (hypothesis)

| Tier | Price | Includes |
|---|---|---|
| Free / open source | $0 | Extension, web app, all detection, local settings |
| Team | ~$3 per user / month | Managed policy templates, shared rule packs, priority adapter fixes |
| Enterprise | Custom | Admin console, audit forwarding, SSO for console, support SLA, security review pack |

**Competitive landscape to verify before launch:** browser-based AI DLP features from enterprise browser vendors and SASE providers, Presidio-based self-hosted proxies, and smaller "prompt sanitizer" extensions. Differentiators to defend: on-device model, rehydration, open benchmark, and no server touching content.

**The Toolbox as the funnel.** Tool pages target high-volume searches ("jwt decoder", "regex tester", "cron expression", "json formatter", "sql formatter") and carry a one-line pitch for Redact. The field is crowded: regex101, jwt.io, crontab.guru and the many JSON formatter sites own the searches, and CyberChef, IT-Tools and DevToys already run locally or offline. So "offline" alone is not a differentiator; the pitch is local AI explain and generate, verified against a parser, plus secret awareness that tells you when the token you just pasted is live. Competitor feature sets should be confirmed before launch copy is written.

## Milestones and roadmap

Public launch lands around week 16 and v1.0 around week 26, assuming three engineers (one dedicated to the Toolbox) and one ML researcher; nothing ships until Gate 2 is met, and Toolbox AI may slip to v1.0 without moving launch.

**Launch waits on one gate: accuracy and latency met on cheap laptops**

| Step | Weeks | Contents / criteria |
|---|---|---|
| **M0 · Foundations** | Weeks 1–3 | PasteBench v0 (generator + 500 labelled docs), ~60 rules, Playwright harness, mock AI sites. Runtime spikes on both gate laptops: ONNX Runtime Web (Redact), WebLLM 1B model (Toolbox) |
| ◇ Gate 1 | | rules baseline measured; BERT-mini INT8 under 30 ms p95 on 8 KB. **Restated 2026-10-12:** rules-first paste-to-insert p95 < 50 ms on 8 KB; gated model pass p95 < 150 ms on 8 KB (set 2026-10-14 from the RQ6 experiment, see § Detection engine decision) |
| **M1 · MVP build** | Weeks 4–9 | Chrome MV3 extension, 5 site adapters, model v1 (INT8), toast + Critical review panel. Vault, manual restore, web app scrubber, Toolbox JSON/regex/JWT/cron/SQL tools, CI egress test |
| ◆ **Gate 2** (highlighted) | | **all launch metrics met on realistic-test and both gate laptops** |
| **M2 · Private beta** | Weeks 10–13 | 30–50 engineers at 5 companies, opt-in counters, weekly adapter and rule fixes. Utility study (RQ7), Toolbox AI explain + generate on ToolBench, security review, pen test booked |
| ◇ Gate 3 | | first-week disable rate ≤ 15%; clean-code FPs ≤ 2 per 1,000 lines |
| **M3 · Public launch v0.1** | Weeks 14–16 | Chrome Web Store + Edge listings, Show HN, Toolbox tool pages with AI beta, live benchmark page. PasteBench and preprint released |
| ◇ Gate 4 | | no open P0 bugs for 7 days; adapter health ≥ 99% |
| **M4 · v1.0** | Weeks 17–26 | Firefox, auto-rehydration, drag-drop, custom rules UI, INT4 small tier, 4 more PII languages. Enterprise: managed policy, block mode, local audit log, security documentation pack |

```mermaid
flowchart TB
    M0["M0 · Foundations (Weeks 1–3)"] --> G1{{"Gate 1"}}
    G1 --> M1["M1 · MVP build (Weeks 4–9)"]
    M1 --> G2{{"Gate 2"}}
    G2 --> M2["M2 · Private beta (Weeks 10–13)"]
    M2 --> G3{{"Gate 3"}}
    G3 --> M3["M3 · Public launch v0.1 (Weeks 14–16)"]
    M3 --> G4{{"Gate 4"}}
    G4 --> M4["M4 · v1.0 (Weeks 17–26)"]

    classDef key fill:#3b7dd8,color:#fff,stroke:#3b7dd8;
    class G2 key;
```

*roadmap · 5 milestones, 4 gates, 26 weeks*

If Gate 2 fails on latency, the fallback is to ship the smaller model tier or rules-plus-gated-model (RQ6) rather than move the date.

### Pre-implementation checklist (Milestone 0 entry)

- [x] ~~Name, repo, licence and contributor agreement decided.~~
- [ ] Gate laptops purchased and imaged; benchmark harness can run on them unattended.
- [ ] PasteBench schema and labelling guide written; annotators lined up.
- [ ] Site adapter spikes confirm paste capture works on all five launch sites.
- [ ] Runtime spike confirms offscreen-document model loading and cross-origin isolation for WASM threads.
- [ ] Chrome Web Store developer account and privacy disclosures drafted.
- [ ] Threat model reviewed by one external security engineer.
- [ ] Open questions in this PRD each have an owner and a due date.

## Risks and mitigations

The two risks most likely to kill adoption are AI sites breaking interception and false positives that make users switch the tool off.

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| AI sites change editors or DOM and interception silently fails | High | High | Declarative adapters, nightly live-site tests, health check that warns when not hooked, fast adapter release path |
| False positives annoy users (hashes, UUIDs, test keys) | High | High | Hard-negative set, validators, allowlist, one-click un-redact, Balanced default |
| Model misses Critical secrets in unusual formats | Medium | High | Rules carry Critical types; model is additive; adversarial set; recall gate per release |
| Latency target missed on i3-class laptops | Medium | High | Model-skip gate (RQ6), INT4, smaller tier, rules-only fallback mode |
| Chrome Web Store review rejects or delays (permissions, bundled WASM, size) | Medium | Medium | Minimal host permissions, no remote code, clear privacy disclosure, submit early |
| Rehydration corrupts code the user copies back | Low | High | Round-trip tests, visible restored markers, diff view in v1.0 |
| Placeholders degrade AI answers | Medium | Medium | RQ7 measurement, structure-preserving replacement, format-preserving option |
| A vendor ships built-in redaction | Medium | Medium | Cross-site neutrality, open benchmark, enterprise policy story |
| Users over-trust the tool and paste more carelessly | Medium | Medium | Honest limits page; toast wording says "redacted what we found", not "safe" |
| Liability if a leak occurs despite the tool | Low | High | Clear terms, "best-effort" language, no guarantee claims in marketing |
| Toolbox lost in a crowded market; no reason to switch from regex101 or jwt.io | High | Medium | Lead with local AI + secret warnings, not offline alone; fast pages; ship only tools that match the leaders on core features |
| Small model writes confident but wrong explanations | Medium | High | Parser grounding, consistency checks, deterministic fallback text, "likely meaning" labels, feedback button |
| Model download size deters users or is too slow on cheap laptops | High | Medium | Opt-in download, small tier, Chrome built-in model where present, deterministic tools always free of the model |
| Two pillars split focus for a small team | Medium | High | Toolbox deterministic tools reuse existing open-source parsers; Redact Gate 2 keeps priority; Toolbox AI may slip to v1.0 |

## Open questions: recommended answers

Every open question now has a recommended answer from a senior engineering standpoint; items 1, 9 and 10 still need legal sign-off, and the rest stand unless beta data contradicts them.

| # | Question | Recommendation | Why | Decide by |
|---|---|---|---|---|
| 1 | Product name and trademark | Keep Nearside as the working name. Before M3, run a trademark search in classes 9 and 42 (US and EU), check the .dev/.com domains, Chrome Web Store, npm and GitHub org, and get a short clearance opinion from counsel. Fall back to Keepside if anything conflicts. | Renaming after launch costs store reviews, SEO and backlinks; a few hundred dollars of clearance now is cheap insurance. | End of M0 (search), M2 (opinion) |
| 2 | Overlay vs inline rehydration | Overlay by default. Offer inline restore as a per-site opt-in, never on sites whose edit or regenerate flows read response DOM. | AI sites run their own scripts and often analytics or session replay; originals written into site-owned nodes can be read or uploaded. Security default first, convenience opt-in. | M1, revisit with beta feedback |
| 3 | Rule engine: JS or Rust/WASM | Built-in rules in JS. Write every rule in an RE2-compatible subset so a WASM port stays possible. Run user and org custom rules through RE2 compiled to WASM. | V8 regex easily handles ~60 rules over 8 KB in under 5 ms; the real danger is ReDoS from custom rules, and RE2's linear-time matching removes it. Port the rest only if 64 KB p95 exceeds 10 ms. | M0 runtime spike |
| 4 | Default review-panel mode | Critical only, with "don't ask again for this type". Toast for everything else. | Critical findings are rare, so friction is low, and they are the leaks that matter. Toast-only gives no chance to catch a false negative's neighbour. Switch to toast-only if first-week disable rate passes 15%. | M2 data |
| 5 | Redact hostnames by default for individuals | No. Redact private IPs, hosts under `.internal`, `.local`, `.corp`, `.lan`, `.intranet`, and any host inside a credentialed URL. Flag other FQDNs as Low. Suggest adding a domain once a non-public suffix appears 3+ times. | Hostname over-redaction is the top utility complaint we expect from SREs; public domains are rarely the secret. | M1 |
| 6 | Vault scope without conversation IDs | Scope by origin + tab ID + navigation epoch, re-key when the URL gains an ID (watch the History API). On a scope miss, auto-apply only if exactly one recent scope (same site, last 2 h) holds every placeholder in the response; otherwise ask the user to pick. | Counters restart per scope, so `<EMAIL_1>` exists in many conversations; guessing wrong would show someone else's value. | M1 |
| 7 | Typed-text scanning | Skip keystroke scanning. Move the submit-time check (Enter / send) to v1.0: rules only, blocks on Critical only. | Keystroke scanning burns CPU and rewrites text mid-typing; typed secrets are far rarer than pasted ones. A rules-only send check costs a few ms once. | v1.0 planning |
| 8 | IDE chat panels | Not before v1.0. Keep `packages/engine` free of DOM dependencies from day one. Then run a spike: third-party extensions generally cannot intercept built-in chat panels, so the likely product is a VS Code command "Copy sanitized" plus a clipboard scrubber, not panel interception. | Avoids promising something the editor APIs may not allow; the shared engine keeps the option cheap. | v2 discovery |
| 9 | Licences | Code, model weights and the synthetic PasteBench: proprietary, all rights reserved (changed 2026-12-19; was Apache-2.0, and copies taken under Apache-2.0 before then keep it). Only fine-tune base models whose licence allows closed derivative weights, and keep their attribution. Stack Overflow-derived items: CC BY-SA 4.0 with attribution. GitHub-derived items: release as pointers (URL + offsets + script), not redistributed text. | The product is closed-source; the repository stays public to read. Third-party data licences must still follow their sources. | Decided |
| 10 | Mining GitHub / Stack Overflow | Yes, with counsel review in M0. Replace every real secret and every real person's name, email and handle with fakes before labelling; discard documents with real leaked keys; keep provenance per item. | Public issues contain real people's PII, which creates GDPR exposure even for a test set. | M0 |
| 11 | Competitive comparison | Half-day teardown in M0 of redaction extensions and dev-tool sites; run PasteBench on any installable competitor; compare enterprise browser DLP on features only. | Informs positioning and launch copy, not architecture, so it should not block engineering. | M0 |
| 12 | Team size | 3 engineers (extension/DOM, WASM/performance, Toolbox) + 1 ML researcher + ~0.25 designer + a part-time external security reviewer. With only 2 engineers, ship Toolbox deterministic tools only at v0.1 and move SQL and all Toolbox AI to v1.0. | 26 weeks for two pillars is tight but realistic at this size; the cut line protects Gate 2. | Before M0 starts |
| 13 | Toolbox AI at v0.1 | Ship a labelled beta on the two most verifiable features only: explain regex and explain/generate cron. Regex generation and SQL explain follow in v1.0. | The launch story needs the AI hook, but a narrow surface limits wrong-answer risk while ToolBench matures. | Gate 2 |
| 14 | Toolbox LLM and licence | Default: Qwen2.5-Coder-1.5B-Instruct at 4-bit; small tier: Qwen2.5-Coder-0.5B-Instruct; backup: SmolLM2-1.7B-Instruct. Avoid community licences with use restrictions as the default. Final pick from RQ11. | These sizes fit the memory budget and were Apache-2.0 at last check; re-verify each licence at selection, since licences differ across sizes in the same family. | M1 (RQ11 results) |
| 15 | Model hosting | Our own release host (object storage behind a CDN) with hashes pinned in the signed package; mirror on a public model hub for transparency only. | One domain is easy for enterprises to allowlist, avoids third-party rate limits, and keeps the supply chain under our signature. | M1 |
| 16 | One brand or two | One brand, one domain: tool pages as subpaths (`/regex`, `/jwt`), sub-branded "Nearside Toolbox". | Concentrates SEO authority and turns Toolbox traffic directly into Redact installs. | M0 |

## Appendices

### A. Before and after example

Original paste:

```text
ERROR 2026-10-11 14:02:11 worker-3 Failed to connect
  DATABASE_URL=postgres://svc_billing:Hx9!pQ2vLm@db-prod-2.acme.internal:5432/billing
  AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE
  Retrying charge for jane.okafor@example.com (cus_Q8xL2mZ)
```

Sanitized text the AI receives:

```text
ERROR 2026-10-11 14:02:11 worker-3 Failed to connect
  DATABASE_URL=postgres://<DB_USER_1>:<DB_PASSWORD_1>@<HOSTNAME_1>:5432/billing
  AWS_ACCESS_KEY_ID=<AWS_ACCESS_KEY_1>
  Retrying charge for <EMAIL_1> (<CUSTOMER_ID_1>)
```

### B. Proposed repository layout

```text
nearside/
  packages/
    engine/          # rules, entropy, fusion, placeholder + vault (TS, shared)
    engine-wasm/     # optional Rust regex + tokenizer build
    model/           # training, export to ONNX, quantization scripts (Python)
    extension/       # MV3 extension: content scripts, offscreen doc, UI
    adapters/        # per-site JSON adapters + live-site tests
    webapp/          # PWA scrubber, restore pane, benchmark page, tool pages
    toolbox/         # JSON, regex, JWT, cron, SQL parsers + verification
    toolbox-llm/     # model download/cache, WebLLM + WASM runtimes, prompts, LoRA
  bench/
    pastebench/      # generator, labelled sets, schema
    toolbench/       # regex, cron, SQL, JWT explanation and generation sets
    harness/         # Playwright runner, mock AI sites, reporters
  docs/              # threat model, security pack, rule authoring guide
```

### C. Site adapter schema (sketch)

```json
{
  "site": "claude.ai",
  "version": 3,
  "input": { "selector": "div[contenteditable='true'].ProseMirror", "insert": "execCommand" },
  "conversationId": { "from": "url", "pattern": "/chat/([a-f0-9-]+)" },
  "responses": { "container": "[data-testid='assistant-message']", "copyButton": "button[aria-label='Copy']" },
  "health": { "mustExist": ["input.selector"] }
}
```

Selectors here are illustrative and must be confirmed against each live site during Milestone 1.

### D. Definition of done for any detector change

- PasteBench realistic-test recall and precision do not regress more than 0.5 points on any Critical type.
- Hard-negative FP rate does not rise.
- p95 latency on both gate laptops stays within budget.
- Network-capture test shows zero content egress.
- Rule has unit tests with at least 5 positives and 5 near-miss negatives.

### E. Glossary

| Term | Meaning |
|---|---|
| Placeholder | Typed token like `<API_KEY_1>` that replaces an original value |
| Vault | Local encrypted map from placeholders to originals, scoped per conversation |
| Rehydration | Restoring originals into AI responses, locally |
| Adapter | Declarative per-site config for hooking inputs and responses |
| Fusion | Logic that merges rule, entropy and model findings into final spans |
| Offscreen document | Chrome MV3 hidden page where the model runs outside the site's page |
| Gate laptop | Low-end reference hardware that must meet latency targets for a release |