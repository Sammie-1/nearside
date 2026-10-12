// SaaS API tokens with distinctive prefixes (PRD § Detection taxonomy: SaaS API token,
// Critical, rule by prefix). `subtype` names the provider for the review panel.

import type { EntityType, Rule, Severity } from "../types.js";
import { all, bounded, randomLooking, TOKEN_CHAR } from "./helpers.js";

interface PrefixRule {
  readonly id: string;
  readonly subtype: string;
  readonly description: string;
  readonly pattern: string;
  readonly group?: string;
  readonly type?: EntityType;
  readonly severity?: Severity;
  readonly tokenChar?: RegExp;
  readonly minBits?: number;
}

function prefixRule(r: PrefixRule): Rule {
  // Every prefix starts with a letter/digit, so only identifier chars glue on the left.
  const boundary = bounded(r.tokenChar ?? TOKEN_CHAR, TOKEN_CHAR);
  return {
    id: r.id,
    type: r.type ?? "API_KEY",
    severity: r.severity ?? "critical",
    subtype: r.subtype,
    description: r.description,
    pattern: r.pattern,
    ...(r.group === undefined ? {} : { group: r.group }),
    confidence: 0.98,
    validate: r.minBits === undefined ? boundary : all(boundary, randomLooking(r.minBits, 1)),
  };
}

export const SAAS_TOKEN_RULES: readonly Rule[] = [
  prefixRule({
    id: "github-token",
    subtype: "github",
    description: "GitHub classic PAT / OAuth / app tokens: gh[pousr]_ + 36 alphanumerics.",
    pattern: "gh[pousr]_[A-Za-z0-9]{36}",
  }),
  prefixRule({
    id: "github-fine-grained-pat",
    subtype: "github",
    description: "GitHub fine-grained PAT: github_pat_ + 22 + _ + 59 alphanumerics.",
    pattern: "github_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59}",
  }),
  prefixRule({
    id: "gitlab-pat",
    subtype: "gitlab",
    description: "GitLab personal access token: glpat- + 20+ base64url chars.",
    pattern: "glpat-[A-Za-z0-9_-]{20,64}",
  }),
  prefixRule({
    id: "slack-token",
    subtype: "slack",
    description: "Slack bot/user/app tokens (xoxb-, xoxp-, xoxa-, xoxr-, xoxe-, xapp-).",
    pattern:
      "(?:xox[abpre]-[0-9]{8,14}-[0-9A-Za-z-]{8,200}|xapp-[0-9]-[A-Z0-9]{9,12}-[0-9]{10,14}-[a-f0-9]{64})",
  }),
  prefixRule({
    id: "slack-webhook",
    subtype: "slack-webhook",
    description: "Slack incoming-webhook path secret; the hooks.slack.com host stays visible.",
    pattern:
      "https://hooks\\.slack\\.com/(?:services|workflows|triggers)/(?<secret>T[A-Z0-9]{8,12}/[A-Z0-9]{8,12}/[A-Za-z0-9]{24})",
    group: "secret",
  }),
  prefixRule({
    id: "stripe-secret-key",
    subtype: "stripe",
    description: "Stripe secret / restricted keys, live or test (sk_, rk_). Not pk_ (public).",
    pattern: "(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{24,99}",
  }),
  prefixRule({
    id: "stripe-webhook-secret",
    subtype: "stripe",
    description: "Stripe webhook signing secret: whsec_ + 32+ alphanumerics.",
    pattern: "whsec_[A-Za-z0-9]{32,64}",
  }),
  prefixRule({
    id: "openai-api-key",
    subtype: "openai",
    description: "OpenAI API key: sk-… containing the T3BlbkFJ marker.",
    pattern: "sk-[A-Za-z0-9_-]{20,200}T3BlbkFJ[A-Za-z0-9_-]{20,200}",
  }),
  prefixRule({
    id: "anthropic-api-key",
    subtype: "anthropic",
    description: "Anthropic API / admin key: sk-ant-<kind><NN>- + 80–120 chars.",
    pattern: "sk-ant-(?:api|admin|oat|ort)[0-9]{2}-[A-Za-z0-9_-]{80,120}",
  }),
  prefixRule({
    id: "huggingface-token",
    subtype: "huggingface",
    description: "Hugging Face access token: hf_ + 34 alphanumerics.",
    pattern: "hf_[A-Za-z0-9]{34}",
  }),
  prefixRule({
    id: "npm-token",
    subtype: "npm",
    description: "npm access token: npm_ + 36 alphanumerics.",
    pattern: "npm_[A-Za-z0-9]{36}",
  }),
  prefixRule({
    id: "pypi-token",
    subtype: "pypi",
    description: "PyPI upload token (macaroon): pypi-AgEIcHlwaS5vcmc…",
    pattern: "pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}",
  }),
  prefixRule({
    id: "sendgrid-api-key",
    subtype: "sendgrid",
    description: "SendGrid API key: SG.<22>.<43>.",
    pattern: "SG\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{43}",
  }),
  prefixRule({
    id: "mailgun-api-key",
    subtype: "mailgun",
    description: "Mailgun private API key: key- + 32 hex.",
    pattern: "key-[0-9a-f]{32}",
  }),
  prefixRule({
    id: "shopify-token",
    subtype: "shopify",
    description: "Shopify access / custom-app / private-app / shared-secret tokens.",
    pattern: "shp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}",
  }),
  prefixRule({
    id: "google-oauth-access-token",
    type: "BEARER_TOKEN",
    severity: "high",
    subtype: "google",
    description: "Google OAuth 2.0 access token: ya29. + 20+ chars.",
    pattern: "ya29\\.[0-9A-Za-z_-]{20,}",
  }),
  prefixRule({
    id: "atlassian-api-token",
    subtype: "atlassian",
    description: "Atlassian API token: ATATT3 + ~180 chars.",
    pattern: "ATATT3[A-Za-z0-9_=-]{150,250}",
    tokenChar: /[A-Za-z0-9_=-]/,
  }),
  prefixRule({
    id: "linear-api-key",
    subtype: "linear",
    description: "Linear API key: lin_api_ + 40 alphanumerics.",
    pattern: "lin_api_[A-Za-z0-9]{40}",
  }),
  prefixRule({
    id: "databricks-token",
    subtype: "databricks",
    description: "Databricks personal access token: dapi + 32 hex (optional -N suffix).",
    pattern: "dapi[a-f0-9]{32}(?:-[0-9]+)?",
  }),
  prefixRule({
    id: "telegram-bot-token",
    subtype: "telegram",
    description: "Telegram bot token: <8–10 digit bot id>:AA + 33 chars.",
    pattern: "[0-9]{8,10}:AA[A-Za-z0-9_-]{33}",
  }),
  prefixRule({
    id: "discord-webhook",
    subtype: "discord-webhook",
    description: "Discord webhook token; the discord.com host and webhook id stay visible.",
    pattern:
      "https://(?:ptb\\.|canary\\.)?discord(?:app)?\\.com/api/webhooks/[0-9]{17,20}/(?<secret>[A-Za-z0-9_-]{60,80})",
    group: "secret",
  }),
  prefixRule({
    id: "square-token",
    subtype: "square",
    description: "Square access token (EAAA…) and legacy sq0atp- / sq0csp- tokens.",
    pattern: "(?:EAAA[A-Za-z0-9_-]{60}|sq0(?:atp|csp)-[0-9A-Za-z_-]{22,43})",
  }),
  prefixRule({
    id: "heroku-api-key",
    subtype: "heroku",
    description: "Heroku platform API key: HRKU- + 60 chars.",
    pattern: "HRKU-[A-Za-z0-9_-]{60}",
  }),
  prefixRule({
    id: "doppler-token",
    subtype: "doppler",
    description: "Doppler tokens: dp.pt. / dp.st. / dp.sa. / dp.ct. / dp.scim. / dp.audit.",
    pattern: "dp\\.(?:pt|st|sa|ct|scim|audit)\\.[A-Za-z0-9]{40,44}",
  }),
  prefixRule({
    id: "vault-token",
    subtype: "hashicorp-vault",
    description: "HashiCorp Vault service / batch / recovery tokens: hv[sbr]. + 24+ chars.",
    pattern: "hv[sbr]\\.[A-Za-z0-9_-]{24,}",
    minBits: 3,
  }),
  prefixRule({
    id: "grafana-token",
    subtype: "grafana",
    description: "Grafana service-account token (glsa_) and Grafana Cloud token (glc_).",
    pattern: "(?:glsa_[A-Za-z0-9]{32}_[a-f0-9]{8}|glc_[A-Za-z0-9+/]{32,400}={0,2})",
    tokenChar: /[A-Za-z0-9_+/]/,
  }),
  prefixRule({
    id: "newrelic-api-key",
    subtype: "newrelic",
    description: "New Relic user API key: NRAK- + 27 uppercase alphanumerics.",
    pattern: "NRAK-[A-Z0-9]{27}",
  }),
  prefixRule({
    id: "sentry-token",
    subtype: "sentry",
    description: "Sentry org / user auth tokens: sntrys_ / sntryu_ + 40+ chars.",
    pattern: "sntry[su]_[A-Za-z0-9+/=_-]{40,}",
    tokenChar: /[A-Za-z0-9+/=_-]/,
  }),
  prefixRule({
    id: "postman-api-key",
    subtype: "postman",
    description: "Postman API key: PMAK-<24 hex>-<34 hex>.",
    pattern: "PMAK-[a-f0-9]{24}-[a-f0-9]{34}",
  }),
];
