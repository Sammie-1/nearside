# PasteBench labelling guide

How gold spans are drawn. The synthetic generator follows these rules in code; human
annotators of the realistic-test split (PRD § PasteBench dataset) follow them by hand. When
the guide and a detector disagree, the guide wins and the detector gets fixed, or the guide
is changed deliberately, with a version bump.

## General rules

1. **Label the value, not its name.** In `DB_PASSWORD="s3cret"` the span is `s3cret`, not
   the key name, `=` or the quotes.
2. **One span per value, no overlaps.** If two types fit, use the most specific one (a JWT
   in a `Bearer` header is `JWT`, not `BEARER_TOKEN`; a Stripe key in `API_KEY=` is
   `API_KEY`, not `SECRET`).
3. **No leading or trailing whitespace** inside a span.
4. **Every occurrence is labelled**, including repeats of the same value.
5. **Never label stand-ins:** `${VAR}`, `{{ .Values.x }}`, `<your-api-key>`, `****`,
   `sk_live_...`, `AKIAXXXXXXXXXXXXXXXX`, or anything under reserved documentation domains
   (`example.com/.net/.org`, `*.example`, `*.test`, `*.invalid`, `localhost`).
6. **Offsets** are UTF-16 code units, `end` exclusive (JavaScript string indices).

## By type

| Type | Span covers | Notes |
|---|---|---|
| `AWS_ACCESS_KEY` | `AKIA…` / `ASIA…` ID | Not `AIDA`/`AROA` unique IDs |
| `AWS_SECRET_KEY` | the 40-char secret | Also when assigned to a bare `secret_key` in an AWS context |
| `GCP_KEY`, `AZURE_KEY` | the key / secret / SAS `sig` value | Azure storage key includes `==` |
| `API_KEY` | the whole token incl. prefix (`ghp_…`, `sk_live_…`) | Slack/Discord webhooks: the secret path only, host stays visible |
| `PRIVATE_KEY` | `-----BEGIN` through `-----END …-----` | Including JSON-escaped `\n` and indentation inside the block |
| `PASSWORD` | the password value | Includes `Authorization: Basic` credentials (the base64 blob) and CLI `-p` / `-a` / `--password` values |
| `DB_USER`, `DB_PASSWORD` | user and password inside a database URI | Label separately; port, database name and query are not labelled |
| `HOSTNAME` | host of any credentialed URI; any host under `.internal`, `.local`, `.corp`, `.lan`, `.intranet`, `.home.arpa` | Public FQDNs in plain URLs are **not** labelled (PRD open question 5); loopback hosts are not labelled |
| `IP_ADDRESS` | private (RFC 1918, link-local) and public IPv4, private IPv6 | Include a CIDR suffix (`/16`); exclude the `:port` |
| `JWT` | `header.payload.signature` | |
| `BEARER_TOKEN` | the token after `Bearer` | |
| `SESSION_ID` | cookie / parameter value | Not the cookie name |
| `SECRET` | high-entropy value assigned to a secret-like name with no specific provider type | |
| `EMAIL` | whole address | Not `ssh user@host` logins, not `git@github.com:` remotes, not `icon@2x.png` |
| `PHONE` | number incl. `+`, country code and separators | Not a `tel:` prefix |
| `PERSON` | a person's name as written (full or first name alone) | Model-detected type |
| `ADDRESS` | the full postal address string | Model-detected type |
| `SSN`, `CARD_NUMBER`, `IBAN` | the number incl. its separators | |
| `CUSTOMER_ID` | `cus_…` and org-configured customer IDs | |
| `RESOURCE_ID` | AWS ARN (whole), resource IDs (`vpc-…`), S3 bucket name in `s3://` | Low severity: flagged, not redacted |

## Hard negatives

Documents in the `hard-negative` split contain **no** sensitive values. Every finding on them
is a false positive. They hold the text that tends to fool detectors: hashes, UUIDs, commit
SHAs, base64 blobs, version strings, env/template references, test fixtures and placeholders.
