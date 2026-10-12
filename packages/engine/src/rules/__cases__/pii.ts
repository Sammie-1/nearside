import type { RuleCases } from "./types.js";

// People and addresses are invented. Phone numbers use ranges reserved for fiction
// (NANP 555-01xx, Ofcom 020 7946 0xxx, ACMA 0491 570 15x). SSNs are publicly
// invalidated/advertising numbers; card numbers are network test numbers; IBANs are
// published specimens.

export const PII_CASES: Readonly<Record<string, RuleCases>> = {
  email: {
    positives: [
      { text: "jane.okafor@acme-widgets.io", match: "jane.okafor@acme-widgets.io" },
      {
        text: "Retrying charge for dana.k+billing@acme-mail.co.uk (cus_Q8xL2mZ9)",
        match: "dana.k+billing@acme-mail.co.uk",
      },
      { text: '{"email": "m.chen@acme-support.io"}', match: "m.chen@acme-support.io" },
      { text: "42,Mei Chen,mei.chen@acme-retail.com,TX", match: "mei.chen@acme-retail.com" },
      { text: "From: Support <help@acme-desk.io>", match: "help@acme-desk.io" },
      { text: "mailto:sam@acme-ops.net?subject=hi", match: "sam@acme-ops.net" },
      { text: "ssh failed, contact jane@acme-ops.io", match: "jane@acme-ops.io" },
    ],
    negatives: [
      "jane@example.com",
      'background: url("icon@2x.png")',
      "git@github.com:acme/app.git",
      "npm i @acme/ui@1.2.3",
      "ssh deploy@10.0.0.5",
      "user@localhost",
      "qa@acme.test",
      "ssh -p 2222 -i ~/.ssh/ci deploy@build-01.acme-ci.io", // logins (PasteBench v0.1)
      "scp dump.sql backup@files.acme-ops.io:/tmp/",
    ],
  },

  "phone-international": {
    positives: [
      { text: "+44 20 7946 0958", match: "+44 20 7946 0958" },
      { text: "call +1 (202) 555-0143 now", match: "+1 (202) 555-0143" },
      { text: '{"phone": "+61491570156"}', match: "+61491570156" },
      { text: "mobile: +234 803 555 0101", match: "+234 803 555 0101" },
      { text: "tel:+33-1-55-55-01-23", match: "+33-1-55-55-01-23" },
    ],
    negatives: [
      "TZ=+0530",
      "version 1.0.0+20130313144700",
      "+2024-01-31",
      "+1234567",
      "+12345678901234567",
      "x+12345678",
    ],
  },

  "phone-nanp": {
    positives: [
      { text: "(415) 555-0132", match: "(415) 555-0132" },
      { text: "Call 212-555-0187 for support", match: "212-555-0187" },
      { text: "phone: 646.555.0199", match: "646.555.0199" },
      { text: "+1 202-555-0143", match: "202-555-0143" },
      { text: '{"tel":"(617)555-0110"}', match: "(617)555-0110" },
    ],
    negatives: [
      "123-45-6789",
      "ext 555-0132",
      "10.234.567.8901",
      "ver 415-555-01325",
      "115-555-0132",
      "ID-415-555-0132-7",
    ],
  },

  ssn: {
    positives: [
      { text: "SSN: 078-05-1120", match: "078-05-1120" },
      { text: "ssn=219-09-9999", match: "219-09-9999" },
      { text: "applicant 123-45-6789 on file", match: "123-45-6789" },
      { text: "Okafor,078-05-1120,TX", match: "078-05-1120" },
      { text: '{"ssn":"219-09-9999"}', match: "219-09-9999" },
    ],
    negatives: [
      "000-12-3456",
      "666-12-3456",
      "912-34-5678",
      "123-00-4567",
      "123-45-0000",
      "2023-10-1234",
      "123-45-67890",
    ],
  },

  "card-number": {
    positives: [
      { text: "4111111111111111", match: "4111111111111111" },
      { text: "card: 4111 1111 1111 1111", match: "4111 1111 1111 1111" },
      { text: "5555-5555-5555-4444", match: "5555-5555-5555-4444" },
      { text: "amex 3782 822463 10005", match: "3782 822463 10005" },
      { text: '"pan": "6011111111111117"', match: "6011111111111117" },
      { text: "mc2=2223003122003222", match: "2223003122003222" },
      { text: "jcb 3566002020360505", match: "3566002020360505" },
    ],
    negatives: [
      "4111111111111112", // fails Luhn
      "2100000000000005", // Luhn-valid, no network uses 21xx
      "3300000000000001", // Luhn-valid, no network uses 33xx
      "order 1234567812345678",
      "4111 1111-1111 1111", // mixed separators
      "4111 1111 1111 1111 1111", // part of a longer group run
      "x4111111111111111",
    ],
  },

  iban: {
    positives: [
      { text: "GB82WEST12345698765432", match: "GB82WEST12345698765432" },
      { text: "IBAN: GB82 WEST 1234 5698 7654 32", match: "GB82 WEST 1234 5698 7654 32" },
      { text: "DE89370400440532013000", match: "DE89370400440532013000" },
      { text: '"iban": "FR1420041010050500013M02606"', match: "FR1420041010050500013M02606" },
      { text: "pay to NL91ABNA0417164300 by Friday", match: "NL91ABNA0417164300" },
    ],
    negatives: [
      "GB82WEST12345698765433",
      "gb82west12345698765432",
      "XGB82WEST12345698765432",
      "GB82 WEST",
      "AB12 CDEF GHIJ KLMN",
    ],
  },
};
