import { inContexts } from "./contexts.js";
import { ALNUM, B64, B64URL, BASE32, HEX, fake } from "./fake.js";
import type { RuleCases } from "./types.js";

// AKIAIOSFODNN7EXAMPLE / wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY are AWS's documented
// example pair; everything else comes from the seeded generator at runtime. Never type a
// provider-format fake as a literal: secret scanners (GitHub's included) cannot tell it from
// a real key and raise public-leak alerts.
const AWS_DOC_SECRET = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";
const awsKeyId = (prefix: "AKIA" | "ASIA", seed: number): string =>
  `${prefix}${fake(16, BASE32, seed)}`;
const awsSecret = (seed: number): string => fake(40, B64, seed);
const awsSession = (seed: number): string => fake(356, B64, seed);
const gcpKey = (seed: number): string => `AIza${fake(35, B64URL, seed)}`;
const gocspx = (seed: number): string => `GOCSPX-${fake(28, B64URL, seed)}`;
const azAccountKey = (seed: number): string => `${fake(86, B64, seed)}==`;
const azSig = (seed: number): string => `${fake(43, B64, seed)}%3D`;
const azClientSecret = (seed: number, tail = 34): string =>
  `${fake(3, ALNUM, seed)}8Q~${fake(tail, `${ALNUM}_~.-`, seed + 100)}`;
const ltai = (seed: number, len = 20): string => `LTAI${fake(len, ALNUM, seed)}`;
const doToken = (seed: number, prefix = "dop", len = 64): string =>
  `${prefix}_v1_${fake(len, HEX, seed)}`;

const SAS_URL = (sig: string): string =>
  "https://acmestore.blob.core.windows.net/backups/db.bak?sv=2022-11-02&ss=b&srt=o&sp=r" +
  `&se=2026-01-01T00:00:00Z&spr=https&sig=${sig}`;

export const CLOUD_KEY_CASES: Readonly<Record<string, RuleCases>> = {
  "aws-access-key-id": {
    positives: [
      { text: "AKIAIOSFODNN7EXAMPLE", match: "AKIAIOSFODNN7EXAMPLE" },
      { text: "AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE", match: "AKIAIOSFODNN7EXAMPLE" },
      { text: `{"aws_access_key_id": "${awsKeyId("ASIA", 1)}"}`, match: awsKeyId("ASIA", 1) },
      {
        text: `aws configure set aws_access_key_id ${awsKeyId("AKIA", 2)} --profile ci`,
        match: awsKeyId("AKIA", 2),
      },
      { text: `key=(${awsKeyId("AKIA", 3)})`, match: awsKeyId("AKIA", 3) },
      { text: `export AWS_ACCESS_KEY_ID='${awsKeyId("ASIA", 4)}'`, match: awsKeyId("ASIA", 4) },
    ],
    negatives: [
      "AKIAIOSFODNN7EXAMPL", // 15 chars after the prefix
      "AKIAIOSFODNN7EXAMPLEX", // 17 chars, no word boundary
      "akiaiosfodnn7example", // lower case
      "AKIAIOSFODNN1EXAMPLE", // '1' is not in the base32 alphabet
      "AKIAIOSFODNN8EXAMPLE", // '8' is not in the base32 alphabet
      "XAKIAIOSFODNN7EXAMPLE", // embedded in a longer token
      "AIDAIOSFODNN7EXAMPLE", // IAM user unique ID, not a credential
      "AROAIOSFODNN7EXAMPLE", // IAM role unique ID, not a credential
      "AKIAXXXXXXXXXXXXXXXX", // documentation placeholder (PasteBench v0.1)
    ],
  },

  "aws-secret-access-key": {
    positives: [
      { text: `aws_secret_access_key = ${AWS_DOC_SECRET}`, match: AWS_DOC_SECRET },
      { text: `AWS_SECRET_ACCESS_KEY="${awsSecret(2)}"`, match: awsSecret(2) },
      { text: `{"SecretAccessKey": "${awsSecret(3)}"}`, match: awsSecret(3) },
      { text: `aws_secret_key: ${awsSecret(4)}`, match: awsSecret(4) },
      { text: `:secret_access_key => '${awsSecret(5)}'`, match: awsSecret(5) },
    ],
    negatives: [
      `aws_secret_access_key = ${fake(41, B64, 6)}`, // 41 chars
      `aws_secret_access_key = ${fake(39, B64, 7)}`, // 39 chars
      'aws_secret_access_key = os.environ["AWS_SECRET_ACCESS_KEY"]',
      `aws_secret_access_key = ${"A".repeat(40)}`, // no entropy
      `token = ${awsSecret(8)}`, // no aws secret key name
      "aws_secret_access_key: ${{ secrets.AWS_SECRET_ACCESS_KEY }}",
    ],
  },

  "aws-secret-key-in-context": {
    positives: [
      {
        text: `provider "aws" {
  access_key = "AKIAIOSFODNN7EXAMPLE"
  secret_key = "${AWS_DOC_SECRET}"
}`,
        match: AWS_DOC_SECRET,
      },
      { text: `aws configure
secret_key: ${awsSecret(12)}`, match: awsSecret(12) },
      {
        text: `boto3.client("s3", aws_access_key_id=key_id, secret_key="${awsSecret(13)}")`,
        match: awsSecret(13),
      },
      { text: `${awsKeyId("ASIA", 5)}\nSECRET_KEY=${awsSecret(14)}`, match: awsSecret(14) },
      { text: `# aws creds\nsecretKey: '${awsSecret(15)}'`, match: awsSecret(15) },
    ],
    negatives: [
      `secret_key = "${awsSecret(16)}"`, // no AWS context
      `# django\nSECRET_KEY = "${awsSecret(17)}"`,
      `aws\nsecret_key = "${fake(39, B64, 18)}"`, // 39 chars
      `aws\nsecret_key = "${"A".repeat(40)}"`, // no entropy
      "aws\nsecret_key = var.aws_secret_key",
    ],
  },

  "aws-session-token": {
    positives: [
      { text: `aws_session_token = ${awsSession(1)}`, match: awsSession(1) },
      { text: `AWS_SESSION_TOKEN=${awsSession(2)}`, match: awsSession(2) },
      { text: `{"AWS_SESSION_TOKEN": "${awsSession(3)}"}`, match: awsSession(3) },
      { text: `export AWS_SESSION_TOKEN='${awsSession(4)}'`, match: awsSession(4) },
      { text: `[ci]\naws_session_token=${awsSession(5)}\n`, match: awsSession(5) },
    ],
    negatives: [
      `aws_session_token = ${fake(99, B64, 6)}`, // too short
      `session_token = ${awsSession(7)}`, // not the AWS name
      "aws_session_token = ${AWS_SESSION_TOKEN}",
      "aws_session_token =",
      `aws_session_token = ${"Q".repeat(200)}`, // no entropy
    ],
  },

  "gcp-api-key": {
    positives: inContexts(gcpKey),
    negatives: [
      `AIza${fake(34, B64URL, 6)}`, // 34 chars
      `AIza${fake(36, B64URL, 7)}`, // 36 chars
      `AIzb${fake(35, B64URL, 8)}`,
      `aiza${fake(35, B64URL, 9)}`,
      `xAIza${fake(35, B64URL, 10)}`, // embedded
    ],
  },

  "gcp-oauth-client-secret": {
    positives: inContexts(gocspx),
    negatives: [
      `GOCSPX-${fake(27, B64URL, 6)}`,
      `GOCSPX-${fake(29, B64URL, 7)}`,
      `GOCSPY-${fake(28, B64URL, 8)}`,
      `gocspx-${fake(28, B64URL, 9)}`,
      `XGOCSPX-${fake(28, B64URL, 10)}`,
    ],
  },

  "azure-storage-account-key": {
    positives: [
      {
        text:
          "DefaultEndpointsProtocol=https;AccountName=acmestore;" +
          `AccountKey=${azAccountKey(1)};EndpointSuffix=core.windows.net`,
        match: azAccountKey(1),
      },
      { text: `STORAGE="AccountName=a;AccountKey=${azAccountKey(2)}"`, match: azAccountKey(2) },
      { text: `{"conn": "accountkey=${azAccountKey(3)}"}`, match: azAccountKey(3) },
      { text: `storage:\n  conn: AccountKey=${azAccountKey(4)};`, match: azAccountKey(4) },
      { text: `AccountKey=${azAccountKey(5)}`, match: azAccountKey(5) },
    ],
    negatives: [
      `AccountKey=${fake(85, B64, 6)}==`,
      `AccountKey=${fake(86, B64, 7)}`, // no padding
      `AccountKey=${fake(86, B64, 8)}=`,
      "AccountKey=${STORAGE_KEY}",
      "DefaultEndpointsProtocol=https;AccountName=acmestore;EndpointSuffix=core.windows.net",
    ],
  },

  "azure-sas-signature": {
    positives: [
      { text: SAS_URL(azSig(1)), match: azSig(1) },
      { text: `curl "${SAS_URL(azSig(2))}"`, match: azSig(2) },
      { text: `?sig=${fake(44, B64, 3)}&sv=2022-11-02`, match: fake(44, B64, 3) },
      { text: `"sasUrl": "${SAS_URL(azSig(4))}"`, match: azSig(4) },
      { text: `SAS_URL=${SAS_URL(azSig(5))}`, match: azSig(5) },
    ],
    negatives: [
      `?sig=${fake(29, B64, 6)}`, // too short
      `&signature=${fake(44, B64, 7)}`,
      `xsig=${fake(44, B64, 8)}`,
      `sig=${fake(44, B64, 9)}`, // not a query parameter
      "?sig=${SAS_SIGNATURE}",
    ],
  },

  "azure-ad-client-secret": {
    positives: [
      { text: azClientSecret(1), match: azClientSecret(1) },
      { text: `AZURE_CLIENT_SECRET=${azClientSecret(2)}`, match: azClientSecret(2) },
      { text: `{"clientSecret": "${azClientSecret(3, 31)}"}`, match: azClientSecret(3, 31) },
      { text: `client_secret: ${azClientSecret(4, 33)}`, match: azClientSecret(4, 33) },
      {
        text: `az login --service-principal -p ${azClientSecret(5)} --tenant t`,
        match: azClientSecret(5),
      },
    ],
    negatives: [
      `ab8Q~${fake(34, ALNUM, 6)}`, // only 2 chars before the digit
      `${fake(3, ALNUM, 7)}8Q~${fake(30, ALNUM, 8)}`, // tail too short
      `${fake(3, ALNUM, 9)}XQ~${fake(34, ALNUM, 10)}`, // letter instead of digit
      `${fake(3, ALNUM, 11)}8Q-${fake(34, ALNUM, 12)}`, // Q- instead of Q~
      `${fake(3, ALNUM, 13)}8Q~${fake(36, ALNUM, 14)}`, // tail too long
    ],
  },

  "alibaba-access-key-id": {
    positives: inContexts((seed) => ltai(seed, seed % 2 === 0 ? 16 : 20)),
    negatives: [
      ltai(6, 11),
      ltai(7, 21),
      `LTAJ${fake(20, ALNUM, 8)}`,
      `ltai${fake(20, ALNUM, 9)}`,
      `X${ltai(10)}`,
    ],
  },

  "digitalocean-token": {
    positives: inContexts((seed) => doToken(seed, ["dop", "doo", "dor"][seed % 3] ?? "dop")),
    negatives: [
      doToken(6, "dop", 63),
      doToken(7, "dop", 65),
      `dop_v1_${fake(64, HEX, 8).toUpperCase()}`,
      doToken(9, "dox"),
      `dop_v2_${fake(64, HEX, 10)}`,
    ],
  },
};
