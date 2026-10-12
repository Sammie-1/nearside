import { inContexts } from "./contexts.js";
import { ALNUM, fake } from "./fake.js";
import type { RuleCases } from "./types.js";

// IPs use private and documentation ranges (192.0.2/24, 198.51.100/24, 203.0.113/24) plus
// well-known public resolvers; 123456789012 is AWS's documented example account ID.

export const NETWORK_CASES: Readonly<Record<string, RuleCases>> = {
  "private-ipv4": {
    positives: [
      { text: "10.2.14.7", match: "10.2.14.7" },
      { text: "host: 192.168.1.20", match: "192.168.1.20" },
      { text: 'cidr_block = "172.16.0.0/12"', match: "172.16.0.0/12" },
      { text: "connect to 169.254.169.254 failed", match: "169.254.169.254" },
      { text: "range 10.0.0.1-10.0.0.9", match: ["10.0.0.1", "10.0.0.9"] },
    ],
    negatives: ["172.32.0.1", "v10.0.0.1", "10.0.0.1.5", "110.0.0.1", "10.0.0.256", "8.8.8.8"],
  },

  "public-ipv4": {
    positives: [
      { text: "8.8.8.8", match: "8.8.8.8" },
      { text: "client=203.0.113.9 path=/", match: "203.0.113.9" },
      { text: '"ip": "198.51.100.23"', match: "198.51.100.23" },
      { text: "connect 192.0.2.44:443", match: "192.0.2.44" },
      { text: "X-Forwarded-For: 198.51.100.7, 10.0.0.1", match: "198.51.100.7" },
    ],
    negatives: ["10.0.0.1", "127.0.0.1", "0.0.0.0", "1.2.3.4.5", "256.1.1.1", "v1.2.3.4", "224.0.0.251"],
  },

  "private-ipv6": {
    positives: [
      { text: "fe80::1", match: "fe80::1" },
      { text: "addr fd12:3456:789a:1::1/64", match: "fd12:3456:789a:1::1" },
      { text: "FE80::1C2D:3E4F:5A6B:7C8D", match: "FE80::1C2D:3E4F:5A6B:7C8D" },
      { text: '"ip": "fc00::abcd"', match: "fc00::abcd" },
      { text: "fd00:1:2:3:4:5:6:7", match: "fd00:1:2:3:4:5:6:7" },
    ],
    negatives: ["2001:db8::1", "fe80:::1", "fe80::1::2", "fd00:1:2:3", "xfe80::1", "fe80::12345"],
  },

  "internal-hostname": {
    positives: [
      { text: "db-prod-3.corp.acme.internal", match: "db-prod-3.corp.acme.internal" },
      { text: "https://jira.acme.corp/browse/OPS-12", match: "jira.acme.corp" },
      { text: "ssh admin@build01.lan", match: "build01.lan" },
      { text: "printer.home.arpa", match: "printer.home.arpa" },
      { text: '"host": "cache.svc.intranet"', match: "cache.svc.intranet" },
      { text: "mynas.local:8080", match: "mynas.local" },
    ],
    negatives: [
      "cp settings.local.json ~/",
      "this.local = 1",
      "config.local()",
      "metadata.localhost",
      "acme.com",
      ".internal",
      "foo_bar.local",
    ],
  },

  "aws-arn": {
    positives: [
      { text: "arn:aws:iam::123456789012:role/deploy", match: "arn:aws:iam::123456789012:role/deploy" },
      {
        text: "invoke arn:aws:lambda:us-east-1:123456789012:function:billing now",
        match: "arn:aws:lambda:us-east-1:123456789012:function:billing",
      },
      {
        text: "arn:aws-us-gov:s3:us-gov-west-1:123456789012:accesspoint/x",
        match: "arn:aws-us-gov:s3:us-gov-west-1:123456789012:accesspoint/x",
      },
      {
        text: '"Resource": "arn:aws:sqs:eu-west-1:123456789012:jobs"',
        match: "arn:aws:sqs:eu-west-1:123456789012:jobs",
      },
      {
        text: "svc=arn:aws:ecs:us-east-1:123456789012:service/prod/api",
        match: "arn:aws:ecs:us-east-1:123456789012:service/prod/api",
      },
    ],
    negatives: [
      "arn:aws:s3:::acme-bucket",
      "arn:aws:iam::12345:role/x",
      "xarn:aws:iam::123456789012:role/x",
      "arn:gcp:iam::123456789012:role/x",
      "ARN:AWS:IAM::123456789012:ROLE/X",
    ],
  },

  "aws-resource-id": {
    positives: [
      { text: "vpc-0a1b2c3d4e5f67890", match: "vpc-0a1b2c3d4e5f67890" },
      { text: "SubnetId: subnet-1a2b3c4d", match: "subnet-1a2b3c4d" },
      { text: '"GroupId": "sg-0123456789abcdef0"', match: "sg-0123456789abcdef0" },
      { text: "terminating i-0abcdef1234567890", match: "i-0abcdef1234567890" },
      { text: "image_id = ami-12345678", match: "ami-12345678" },
    ],
    negatives: [
      "vpc-xyz12345",
      "multi-12345678",
      "sg-1234567",
      "sg-0123456789abcdef01",
      "VPC-0A1B2C3D",
    ],
  },

  "s3-bucket": {
    positives: [
      { text: "s3://acme-prod-backups/db/2024.sql.gz", match: "acme-prod-backups" },
      { text: "aws s3 cp file s3://acme.logs.archive/", match: "acme.logs.archive" },
      { text: '"bucket": "s3://ml-datasets-acme"', match: "ml-datasets-acme" },
      { text: "S3_URI=s3://acme-tfstate-us-east-1/env/prod", match: "acme-tfstate-us-east-1" },
      { text: "s3://ab1", match: "ab1" },
    ],
    negatives: ["s3://", "s3://ACME", "s3://ab", "gs://acme-bucket", "s3://-bad-bucket"],
  },

  "stripe-customer-id": {
    positives: inContexts((s) => `cus_${fake(14, ALNUM, s)}`),
    negatives: [
      "cus_short1",
      `cus-${fake(14, ALNUM, 6)}`,
      `CUS_${fake(14, ALNUM, 7)}`,
      `xcus_${fake(14, ALNUM, 8)}`,
      `cus_${fake(25, ALNUM, 9)}`,
    ],
  },
};
