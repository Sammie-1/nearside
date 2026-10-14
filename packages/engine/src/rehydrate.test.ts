import { describe, expect, it } from "vitest";
import { rehydrate } from "./rehydrate.js";

// Fake values only.
const VAULT = new Map([
  ["<API_KEY_1>", "sk-test-FAKE0000000000000000"],
  ["<EMAIL_1>", "mei.kowalski@tidewater-systems.co"],
  ["<EMAIL_2>", "farid.ferreira@oakmere-works.app"],
]);
const KEY = VAULT.get("<API_KEY_1>") ?? "";
const MAIL = VAULT.get("<EMAIL_1>") ?? "";

describe("rehydrate (FR-RH-6)", () => {
  it.each([
    ["exact", "use <API_KEY_1> here"],
    ["lower case", "use <api_key_1> here"],
    ["HTML-escaped", "use &lt;API_KEY_1&gt; here"],
    ["markdown-escaped", "use \\<API\\_KEY\\_1\\> here"],
    ["bare whole word", "use API_KEY_1 here"],
    ["bare markdown-escaped", "use API\\_KEY\\_1 here"],
    ["inline code", "use `<API_KEY_1>` here"],
  ])("restores the %s form", (_name, input) => {
    const r = rehydrate(input, VAULT);
    expect(r.restored).toBe(1);
    expect(r.text).toContain(KEY);
    expect(r.text).not.toMatch(/API.?.?KEY/i);
  });

  it("restores inside fenced code and keeps surrounding syntax", () => {
    const r = rehydrate("```bash\nexport OPENAI_API_KEY=<API_KEY_1>\ncurl -H \"From: <EMAIL_1>\"\n```", VAULT);
    expect(r.text).toBe(`\`\`\`bash\nexport OPENAI_API_KEY=${KEY}\ncurl -H "From: ${MAIL}"\n\`\`\``);
    expect(r.restored).toBe(2);
  });

  it.each([
    ["lower-case bare word (looks like a variable)", "api_key_1 = load()"],
    ["part of a longer identifier", "MY_API_KEY_1 and API_KEY_10 and XAPI_KEY_1"],
    ["glued to a word", "fooAPI_KEY_1"],
  ])("leaves %s alone", (_name, input) => {
    const r = rehydrate(input, VAULT);
    expect(r.restored).toBe(0);
    expect(r.text).toBe(input);
  });

  it("segments restored values for the overlay", () => {
    expect(rehydrate("a <EMAIL_1> b <EMAIL_2>.", VAULT).segments).toEqual([
      { kind: "text", text: "a " },
      { kind: "restored", text: MAIL, placeholder: "<EMAIL_1>" },
      { kind: "text", text: " b " },
      { kind: "restored", text: VAULT.get("<EMAIL_2>"), placeholder: "<EMAIL_2>" },
      { kind: "text", text: "." },
    ]);
  });
});

describe("rehydrate (FR-RH-7 and offers)", () => {
  it("highlights invented placeholders of known types and leaves them unchanged", () => {
    const r = rehydrate("try <API_KEY_7> or <PHONE_1> or <WIDGET_2>", VAULT);
    expect(r.unknown).toBe(2);
    expect(r.text).toBe("try <API_KEY_7> or <PHONE_1> or <WIDGET_2>");
    expect(r.segments.filter((s) => s.kind === "unknown").map((s) => s.placeholder)).toEqual([
      "<API_KEY_7>",
      "<PHONE_1>",
    ]);
  });

  it("offers, but does not apply, a number-less placeholder with one candidate", () => {
    const r = rehydrate("set <API_KEY> and mail <EMAIL>", VAULT);
    expect(r.text).toBe("set <API_KEY> and mail <EMAIL>");
    expect(r.segments.filter((s) => s.kind === "offer")).toEqual([
      { kind: "offer", text: "<API_KEY>", placeholder: "<API_KEY_1>" },
    ]);
  });

  it("removes one escape char from the user's own literals and never restores them", () => {
    const r = rehydrate("literal <​EMAIL_1> vs <​​EMAIL_1>", VAULT);
    expect(r.text).toBe("literal <EMAIL_1> vs <​EMAIL_1>");
    expect(r.restored).toBe(0);
  });

  it("returns the input unchanged with an empty vault", () => {
    const input = "nothing <EMAIL_1> to do";
    const r = rehydrate(input, new Map());
    expect(r.text).toBe(input);
    expect(r.unknown).toBe(1);
  });
});
