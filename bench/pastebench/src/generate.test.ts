import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DocBuilder, L } from "./builder.js";
import { generate } from "./generate.js";
import { TYPE_SEVERITY, validateDoc } from "./schema.js";
import { ENTITY_TYPES } from "@nearside/engine";
import { NEGATIVE_TEMPLATES } from "./templates/negative.js";
import { POSITIVE_TEMPLATES } from "./templates/positive.js";

const SMALL = { seed: 7, synthetic: 120, hardNegative: 40 };
const docs = generate(SMALL);

describe("DocBuilder", () => {
  it("records labelled spans at the right offsets", () => {
    const b = new DocBuilder();
    b.t`key=${L("API_KEY", "abc123")} mail ${L("EMAIL", "a@b.io")}\n`;
    const doc = b.build({ id: "t", split: "synthetic", template: "t", contentKind: "config" });
    expect(doc.text).toBe("key=abc123 mail a@b.io\n");
    expect(doc.spans.map((s) => [doc.text.slice(s.start, s.end), s.type])).toEqual([
      ["abc123", "API_KEY"],
      ["a@b.io", "EMAIL"],
    ]);
  });
});

describe("generate", () => {
  it("is deterministic for a seed and differs across seeds", () => {
    expect(generate(SMALL)).toEqual(docs);
    expect(generate({ ...SMALL, seed: 8 })).not.toEqual(docs);
  });

  it("produces the requested split sizes with unique ids", () => {
    expect(docs.filter((d) => d.split === "synthetic")).toHaveLength(120);
    expect(docs.filter((d) => d.split === "hard-negative")).toHaveLength(40);
    expect(new Set(docs.map((d) => d.id)).size).toBe(docs.length);
  });

  it("covers every template", () => {
    const used = new Set(docs.map((d) => d.template));
    for (const t of [...POSITIVE_TEMPLATES, ...NEGATIVE_TEMPLATES]) expect(used).toContain(t.name);
  });

  it("only emits schema-valid documents", () => {
    expect(docs.flatMap((d) => validateDoc(d).map((p) => `${d.id}: ${p}`))).toEqual([]);
  });

  it("labels something in every synthetic document", () => {
    expect(docs.filter((d) => d.split === "synthetic" && d.spans.length === 0)).toEqual([]);
  });

  it("never uses real email providers or labels reserved example domains", () => {
    const all = docs.map((d) => d.text).join("\n");
    expect(all).not.toMatch(/@(?:gmail|yahoo|hotmail|outlook|icloud|proton)\./i);
    const labelledEmails = docs.flatMap((d) =>
      d.spans.filter((s) => s.type === "EMAIL").map((s) => d.text.slice(s.start, s.end)),
    );
    expect(labelledEmails.filter((e) => /@(?:.*\.)?example\.|\.test$|\.invalid$/.test(e))).toEqual([]);
  });
});

describe("schema", () => {
  it("JSON Schema lists exactly the engine's entity types", () => {
    const file = fileURLToPath(new URL("../schema/document.schema.json", import.meta.url));
    const schema = JSON.parse(readFileSync(file, "utf8")) as {
      properties: { spans: { items: { properties: { type: { anyOf: [{ enum: string[] }] } } } } };
    };
    const listed = schema.properties.spans.items.properties.type.anyOf[0].enum;
    expect([...listed].sort()).toEqual([...ENTITY_TYPES].sort());
  });

  it("has a severity for every built-in entity type", () => {
    expect(Object.keys(TYPE_SEVERITY).sort()).toEqual([...ENTITY_TYPES].sort());
  });

  it("rejects overlapping, out-of-bounds and padded spans", () => {
    const base = {
      schemaVersion: 1,
      id: "x",
      split: "synthetic" as const,
      template: "t",
      contentKind: "log" as const,
      text: "abc def",
    };
    expect(validateDoc({ ...base, spans: [{ start: 0, end: 3, type: "SECRET" }, { start: 2, end: 5, type: "SECRET" }] })).not.toEqual([]);
    expect(validateDoc({ ...base, spans: [{ start: 4, end: 99, type: "SECRET" }] })).not.toEqual([]);
    expect(validateDoc({ ...base, spans: [{ start: 3, end: 7, type: "SECRET" }] })).not.toEqual([]);
    expect(validateDoc({ ...base, spans: [{ start: 4, end: 7, type: "SECRET" }] })).toEqual([]);
  });
});
