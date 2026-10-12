import type { RuleCases } from "./types.js";

// AKIAIOSFODNN7EXAMPLE is AWS's documented example key; the rest are invented fakes.
export const CLOUD_KEY_CASES: Readonly<Record<string, RuleCases>> = {
  "aws-access-key-id": {
    positives: [
      { text: "AKIAIOSFODNN7EXAMPLE", match: "AKIAIOSFODNN7EXAMPLE" },
      { text: "AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE", match: "AKIAIOSFODNN7EXAMPLE" },
      { text: '{"aws_access_key_id": "ASIAEXAMPLEFAKEKEY23"}', match: "ASIAEXAMPLEFAKEKEY23" },
      {
        text: "aws configure set aws_access_key_id AKIAFAKEFAKEFAKE2345 --profile ci",
        match: "AKIAFAKEFAKEFAKE2345",
      },
      { text: "key=(AKIAZZZZEXAMPLE77777)", match: "AKIAZZZZEXAMPLE77777" },
      { text: "export AWS_ACCESS_KEY_ID='ASIA2345672345672345'", match: "ASIA2345672345672345" },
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
    ],
  },
};
