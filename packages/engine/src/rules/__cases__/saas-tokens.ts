import { inContexts } from "./contexts.js";
import { ALNUM, B64, B64URL, DIGITS, HEX, UPPER_ALNUM, fake } from "./fake.js";
import type { PositiveCase, RuleCases } from "./types.js";

/** Five positives for a secret embedded in a URL; `match` is the secret part only. */
function urlContexts(make: (seed: number) => { url: string; secret: string }): PositiveCase[] {
  const [a, b, c, d, e] = [1, 2, 3, 4, 5].map(make) as [
    ReturnType<typeof make>,
    ReturnType<typeof make>,
    ReturnType<typeof make>,
    ReturnType<typeof make>,
    ReturnType<typeof make>,
  ];
  return [
    { text: a.url, match: a.secret },
    { text: `WEBHOOK_URL=${b.url}`, match: b.secret },
    { text: `{"webhook": "${c.url}"}`, match: c.secret },
    { text: `curl -X POST -d '{"text":"hi"}' ${d.url}`, match: d.secret },
    { text: `notify:\n  url: ${e.url}\n`, match: e.secret },
  ];
}

const slackHook = (seed: number): { url: string; secret: string } => {
  const secret = `T${fake(10, UPPER_ALNUM, seed)}/B${fake(10, UPPER_ALNUM, seed + 50)}/${fake(24, ALNUM, seed + 99)}`;
  return { url: `https://hooks.slack.com/services/${secret}`, secret };
};

const discordHook = (seed: number): { url: string; secret: string } => {
  const secret = fake(68, B64URL, seed);
  return { url: `https://discord.com/api/webhooks/${fake(18, DIGITS, seed)}/${secret}`, secret };
};

const slackToken = (seed: number): string =>
  seed % 2 === 0
    ? `xapp-1-${fake(11, UPPER_ALNUM, seed)}-${fake(13, DIGITS, seed)}-${fake(64, HEX, seed)}`
    : `xox${"bpa"[seed % 3] ?? "b"}-${fake(12, DIGITS, seed)}-${fake(13, DIGITS, seed + 7)}-${fake(24, ALNUM, seed)}`;

const ATL = `${ALNUM}_=-`;
const SENTRY = `${B64}_-=`;

export const SAAS_TOKEN_CASES: Readonly<Record<string, RuleCases>> = {
  "github-token": {
    positives: inContexts((s) => `gh${"pousr"[s % 5] ?? "p"}_${fake(36, ALNUM, s)}`),
    negatives: [
      `ghp_${fake(35, ALNUM, 6)}`,
      `ghp_${fake(37, ALNUM, 7)}`,
      `ghx_${fake(36, ALNUM, 8)}`,
      `GHP_${fake(36, ALNUM, 9)}`,
      `xghp_${fake(36, ALNUM, 10)}`,
    ],
  },
  "github-fine-grained-pat": {
    positives: inContexts((s) => `github_pat_${fake(22, ALNUM, s)}_${fake(59, ALNUM, s + 9)}`),
    negatives: [
      `github_pat_${fake(21, ALNUM, 6)}_${fake(59, ALNUM, 6)}`,
      `github_pat_${fake(22, ALNUM, 7)}_${fake(58, ALNUM, 7)}`,
      `github_pat_${fake(22, ALNUM, 8)}_${fake(60, ALNUM, 8)}`,
      `github_pat-${fake(22, ALNUM, 9)}_${fake(59, ALNUM, 9)}`,
      `GITHUB_PAT_${fake(22, ALNUM, 10)}_${fake(59, ALNUM, 10)}`,
    ],
  },
  "gitlab-pat": {
    positives: inContexts((s) => `glpat-${fake(s % 2 === 0 ? 26 : 20, ALNUM, s)}`),
    negatives: [
      `glpat-${fake(19, ALNUM, 6)}`,
      `glpat_${fake(20, ALNUM, 7)}`,
      `GLPAT-${fake(20, ALNUM, 8)}`,
      `xglpat-${fake(20, ALNUM, 9)}`,
      `glpat-${fake(65, ALNUM, 10)}`,
    ],
  },
  "slack-token": {
    positives: inContexts(slackToken),
    negatives: [
      `xoxz-${fake(12, DIGITS, 6)}-${fake(13, DIGITS, 6)}-${fake(24, ALNUM, 6)}`,
      `xoxb-abcdefghij-${fake(13, DIGITS, 7)}-${fake(24, ALNUM, 7)}`,
      `xoxb-1234567-${fake(13, DIGITS, 8)}-${fake(24, ALNUM, 8)}`,
      `XOXB-${fake(12, DIGITS, 9)}-${fake(13, DIGITS, 9)}-${fake(24, ALNUM, 9)}`,
      `axoxb-${fake(12, DIGITS, 10)}-${fake(13, DIGITS, 10)}-${fake(24, ALNUM, 10)}`,
    ],
  },
  "slack-webhook": {
    positives: urlContexts(slackHook),
    negatives: [
      `http://hooks.slack.com/services/T${fake(10, UPPER_ALNUM, 6)}/B${fake(10, UPPER_ALNUM, 6)}/${fake(24, ALNUM, 6)}`,
      `https://hooks.slack.com/services/T${fake(10, UPPER_ALNUM, 7)}/B${fake(10, UPPER_ALNUM, 7)}/${fake(23, ALNUM, 7)}`,
      `https://hooks.slack.com/services/T${fake(10, UPPER_ALNUM, 8)}/B${fake(10, UPPER_ALNUM, 8)}/${fake(25, ALNUM, 8)}`,
      `https://hooks.slack.com.evil.test/services/T${fake(10, UPPER_ALNUM, 9)}/B${fake(10, UPPER_ALNUM, 9)}/${fake(24, ALNUM, 9)}`,
      "https://hooks.slack.com/services/T00000000/B00000000/XXXXXXXX",
    ],
  },
  "stripe-secret-key": {
    positives: inContexts((s) => `${s % 2 === 0 ? "rk" : "sk"}_${s % 3 === 0 ? "test" : "live"}_${fake(24 + s, ALNUM, s)}`),
    negatives: [
      `pk_live_${fake(24, ALNUM, 6)}`, // publishable key, public by design
      `sk_prod_${fake(24, ALNUM, 7)}`,
      `sk_live_${fake(23, ALNUM, 8)}`,
      `SK_LIVE_${fake(24, ALNUM, 9)}`,
      `xsk_live_${fake(24, ALNUM, 10)}`,
    ],
  },
  "stripe-webhook-secret": {
    positives: inContexts((s) => `whsec_${fake(32, ALNUM, s)}`),
    negatives: [
      `whsec_${fake(31, ALNUM, 6)}`,
      `whsec-${fake(32, ALNUM, 7)}`,
      `WHSEC_${fake(32, ALNUM, 8)}`,
      `xwhsec_${fake(32, ALNUM, 9)}`,
      `whsec_${fake(65, ALNUM, 10)}`,
    ],
  },
  "openai-api-key": {
    positives: inContexts((s) =>
      s % 2 === 0
        ? `sk-${fake(20, ALNUM, s)}T3BlbkFJ${fake(20, ALNUM, s + 3)}`
        : `sk-proj-${fake(74, B64URL, s)}T3BlbkFJ${fake(74, B64URL, s + 3)}`,
    ),
    negatives: [
      `sk-proj-${fake(156, B64URL, 6)}`, // no marker
      `sk-${fake(10, ALNUM, 7)}T3BlbkFJ${fake(20, ALNUM, 7)}`,
      `sk_${fake(20, ALNUM, 8)}T3BlbkFJ${fake(20, ALNUM, 8)}`,
      `xsk-${fake(20, ALNUM, 9)}T3BlbkFJ${fake(20, ALNUM, 9)}`,
      `sk-${fake(20, ALNUM, 10)}T3BlbkFJ${fake(19, ALNUM, 10)}`,
    ],
  },
  "anthropic-api-key": {
    positives: inContexts((s) => `sk-ant-${s % 2 === 0 ? "admin01" : "api03"}-${fake(93, B64URL, s)}AA`),
    negatives: [
      `sk-ant-api3-${fake(93, B64URL, 6)}AA`,
      `sk-ant-xyz03-${fake(93, B64URL, 7)}AA`,
      `sk-ant-api03-${fake(79, B64URL, 8)}`,
      `sk-ant-api03-${fake(121, ALNUM, 9)}`,
      `SK-ANT-API03-${fake(93, B64URL, 10)}AA`,
    ],
  },
  "huggingface-token": {
    positives: inContexts((s) => `hf_${fake(34, ALNUM, s)}`),
    negatives: [
      `hf_${fake(33, ALNUM, 6)}`,
      `hf_${fake(35, ALNUM, 7)}`,
      `HF_${fake(34, ALNUM, 8)}`,
      `hf-${fake(34, ALNUM, 9)}`,
      `xhf_${fake(34, ALNUM, 10)}`,
    ],
  },
  "npm-token": {
    positives: inContexts((s) => `npm_${fake(36, ALNUM, s)}`),
    negatives: [
      `npm_${fake(35, ALNUM, 6)}`,
      `npm_${fake(37, ALNUM, 7)}`,
      `NPM_${fake(36, ALNUM, 8)}`,
      `npm-${fake(36, ALNUM, 9)}`,
      `xnpm_${fake(36, ALNUM, 10)}`,
    ],
  },
  "pypi-token": {
    positives: inContexts((s) => `pypi-AgEIcHlwaS5vcmc${fake(150, B64URL, s)}`),
    negatives: [
      `pypi-AgEIcHlwaS5vcmc${fake(49, ALNUM, 6)}`,
      `pypi-${fake(150, ALNUM, 7)}`,
      `PYPI-AgEIcHlwaS5vcmc${fake(150, ALNUM, 8)}`,
      `xpypi-AgEIcHlwaS5vcmc${fake(150, ALNUM, 9)}`,
      `pypi_AgEIcHlwaS5vcmc${fake(150, ALNUM, 10)}`,
    ],
  },
  "sendgrid-api-key": {
    positives: inContexts((s) => `SG.${fake(22, B64URL, s)}.${fake(43, B64URL, s + 4)}`),
    negatives: [
      `SG.${fake(21, ALNUM, 6)}.${fake(43, ALNUM, 6)}`,
      `SG.${fake(22, ALNUM, 7)}.${fake(42, ALNUM, 7)}`,
      `SG.${fake(22, ALNUM, 8)}.${fake(44, ALNUM, 8)}`,
      `sg.${fake(22, ALNUM, 9)}.${fake(43, ALNUM, 9)}`,
      `xSG.${fake(22, ALNUM, 10)}.${fake(43, ALNUM, 10)}`,
    ],
  },
  "mailgun-api-key": {
    positives: inContexts((s) => `key-${fake(32, HEX, s)}`),
    negatives: [
      `key-${fake(31, HEX, 6)}`,
      `key-${fake(33, HEX, 7)}`,
      `key-${fake(32, HEX, 8).toUpperCase()}`,
      `monkey-${fake(32, HEX, 9)}`,
      `key_${fake(32, HEX, 10)}`,
    ],
  },
  "shopify-token": {
    positives: inContexts((s) => `shp${["at", "ca", "pa", "ss"][s % 4] ?? "at"}_${fake(32, HEX, s)}`),
    negatives: [
      `shpxx_${fake(32, HEX, 6)}`,
      `shpat_${fake(31, HEX, 7)}`,
      `shpat_${fake(33, HEX, 8)}`,
      `SHPAT_${fake(32, HEX, 9)}`,
      `xshpat_${fake(32, HEX, 10)}`,
    ],
  },
  "google-oauth-access-token": {
    positives: inContexts((s) => `ya29.${fake(150, B64URL, s)}`),
    negatives: [
      `ya29.${fake(19, ALNUM, 6)}`,
      `ya30.${fake(150, ALNUM, 7)}`,
      `YA29.${fake(150, ALNUM, 8)}`,
      `xya29.${fake(150, ALNUM, 9)}`,
      `ya29-${fake(150, ALNUM, 10)}`,
    ],
  },
  "atlassian-api-token": {
    positives: inContexts((s) => `ATATT3${fake(180, ATL, s)}`),
    negatives: [
      `ATATT3${fake(149, ALNUM, 6)}`,
      `ATATT4${fake(180, ALNUM, 7)}`,
      `atatt3${fake(180, ALNUM, 8)}`,
      `xATATT3${fake(180, ALNUM, 9)}`,
      `ATATT3${fake(251, ALNUM, 10)}`,
    ],
  },
  "linear-api-key": {
    positives: inContexts((s) => `lin_api_${fake(40, ALNUM, s)}`),
    negatives: [
      `lin_api_${fake(39, ALNUM, 6)}`,
      `lin_api_${fake(41, ALNUM, 7)}`,
      `LIN_API_${fake(40, ALNUM, 8)}`,
      `lin-api-${fake(40, ALNUM, 9)}`,
      `xlin_api_${fake(40, ALNUM, 10)}`,
    ],
  },
  "databricks-token": {
    positives: inContexts((s) => `dapi${fake(32, HEX, s)}${s % 2 === 0 ? "-2" : ""}`),
    negatives: [
      `dapi${fake(31, HEX, 6)}`,
      `dapi${fake(33, HEX, 7)}`,
      `dapi${fake(32, HEX, 8).toUpperCase()}`,
      `dapx${fake(32, HEX, 9)}`,
      `xdapi${fake(32, HEX, 10)}`,
    ],
  },
  "telegram-bot-token": {
    positives: inContexts((s) => `${fake(8 + (s % 3), DIGITS, s)}:AA${fake(33, B64URL, s)}`),
    negatives: [
      `${fake(7, DIGITS, 6)}:AA${fake(33, ALNUM, 6)}`,
      `${fake(9, DIGITS, 7)}:AB${fake(33, ALNUM, 7)}`,
      `${fake(9, DIGITS, 8)}:AA${fake(32, ALNUM, 8)}`,
      `${fake(9, DIGITS, 9)}:AA${fake(34, ALNUM, 9)}`,
      `${fake(11, DIGITS, 10)}:AA${fake(33, ALNUM, 10)}`,
    ],
  },
  "discord-webhook": {
    positives: urlContexts(discordHook),
    negatives: [
      `http://discord.com/api/webhooks/${fake(18, DIGITS, 6)}/${fake(68, ALNUM, 6)}`,
      `https://discord.com/api/webhooks/${fake(16, DIGITS, 7)}/${fake(68, ALNUM, 7)}`,
      `https://discord.com/api/webhooks/${fake(18, DIGITS, 8)}/${fake(59, ALNUM, 8)}`,
      `https://discord.com.evil.test/api/webhooks/${fake(18, DIGITS, 9)}/${fake(68, ALNUM, 9)}`,
      `https://discord.com/api/webhook/${fake(18, DIGITS, 10)}/${fake(68, ALNUM, 10)}`,
    ],
  },
  "square-token": {
    positives: inContexts((s) =>
      s % 3 === 0
        ? `sq0csp-${fake(43, B64URL, s)}`
        : s % 3 === 1
          ? `EAAA${fake(60, B64URL, s)}`
          : `sq0atp-${fake(22, B64URL, s)}`,
    ),
    negatives: [
      `EAAA${fake(59, ALNUM, 6)}`,
      `EAAB${fake(60, ALNUM, 7)}`,
      `sq0xyz-${fake(22, ALNUM, 8)}`,
      `sq0atp-${fake(21, ALNUM, 9)}`,
      `xEAAA${fake(60, ALNUM, 10)}`,
    ],
  },
  "heroku-api-key": {
    positives: inContexts((s) => `HRKU-${fake(60, B64URL, s)}`),
    negatives: [
      `HRKU-${fake(59, ALNUM, 6)}`,
      `HRKU-${fake(61, ALNUM, 7)}`,
      `hrku-${fake(60, ALNUM, 8)}`,
      `HRKU_${fake(60, ALNUM, 9)}`,
      `xHRKU-${fake(60, ALNUM, 10)}`,
    ],
  },
  "doppler-token": {
    positives: inContexts((s) => `dp.${["pt", "st", "sa", "ct", "scim"][s % 5] ?? "pt"}.${fake(43, ALNUM, s)}`),
    negatives: [
      `dp.xx.${fake(43, ALNUM, 6)}`,
      `dp.pt.${fake(39, ALNUM, 7)}`,
      `dp.pt.${fake(45, ALNUM, 8)}`,
      `DP.PT.${fake(43, ALNUM, 9)}`,
      `xdp.pt.${fake(43, ALNUM, 10)}`,
    ],
  },
  "vault-token": {
    positives: inContexts((s) => `hv${"sbr"[s % 3] ?? "s"}.${fake(90, B64URL, s)}`),
    negatives: [
      `hvs.${fake(23, ALNUM, 6)}`,
      `hvx.${fake(90, ALNUM, 7)}`,
      `HVS.${fake(90, ALNUM, 8)}`,
      `xhvs.${fake(90, ALNUM, 9)}`,
      `hvs.${"a".repeat(30)}`, // not random
    ],
  },
  "grafana-token": {
    positives: inContexts((s) =>
      s % 2 === 0 ? `glc_${fake(120, ALNUM, s)}==` : `glsa_${fake(32, ALNUM, s)}_${fake(8, HEX, s)}`,
    ),
    negatives: [
      `glsa_${fake(31, ALNUM, 6)}_${fake(8, HEX, 6)}`,
      `glsa_${fake(32, ALNUM, 7)}_${fake(7, HEX, 7)}`,
      `GLSA_${fake(32, ALNUM, 8)}_${fake(8, HEX, 8)}`,
      `glc_${fake(31, ALNUM, 9)}`,
      `xglc_${fake(120, ALNUM, 10)}`,
    ],
  },
  "newrelic-api-key": {
    positives: inContexts((s) => `NRAK-${fake(27, UPPER_ALNUM, s)}`),
    negatives: [
      `NRAK-${fake(26, UPPER_ALNUM, 6)}`,
      `NRAK-${fake(28, UPPER_ALNUM, 7)}`,
      `nrak-${fake(27, UPPER_ALNUM, 8)}`,
      `NRAK_${fake(27, UPPER_ALNUM, 9)}`,
      `xNRAK-${fake(27, UPPER_ALNUM, 10)}`,
    ],
  },
  "sentry-token": {
    positives: inContexts((s) => `sntry${s % 2 === 0 ? "u" : "s"}_${fake(120, SENTRY, s)}`),
    negatives: [
      `sntrys_${fake(39, ALNUM, 6)}`,
      `sntryx_${fake(120, ALNUM, 7)}`,
      `SNTRYS_${fake(120, ALNUM, 8)}`,
      `xsntrys_${fake(120, ALNUM, 9)}`,
      `sntrys-${fake(120, ALNUM, 10)}`,
    ],
  },
  "postman-api-key": {
    positives: inContexts((s) => `PMAK-${fake(24, HEX, s)}-${fake(34, HEX, s + 2)}`),
    negatives: [
      `PMAK-${fake(23, HEX, 6)}-${fake(34, HEX, 6)}`,
      `PMAK-${fake(24, HEX, 7)}-${fake(33, HEX, 7)}`,
      `PMAK-${fake(24, HEX, 8)}-${fake(35, HEX, 8)}`,
      `pmak-${fake(24, HEX, 9)}-${fake(34, HEX, 9)}`,
      `PMAK_${fake(24, HEX, 10)}-${fake(34, HEX, 10)}`,
    ],
  },
};
