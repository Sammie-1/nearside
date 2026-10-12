// Builds a document and its gold spans together: labelled values record their own offsets,
// so labels can never drift from the text.

import type { EntityType } from "@nearside/engine";
import type { ContentKind, GoldSpan, PasteDoc, Split } from "./schema.js";
import { SCHEMA_VERSION } from "./schema.js";

export interface Labelled {
  readonly type: EntityType;
  readonly value: string;
}

/** A value that must be labelled as `type` wherever it is written. */
export function L(type: EntityType, value: string): Labelled {
  return { type, value };
}

export type Part = string | number | Labelled;

export class DocBuilder {
  private text = "";
  private readonly spans: GoldSpan[] = [];

  /** Tagged template: `b.t\`KEY=${L("API_KEY", key)}\n\``. */
  t(strings: TemplateStringsArray, ...parts: readonly Part[]): this {
    strings.forEach((s, i) => {
      this.text += s;
      const part = parts[i];
      if (part !== undefined) this.add(part);
    });
    return this;
  }

  add(part: Part): this {
    if (typeof part === "string" || typeof part === "number") {
      this.text += String(part);
    } else {
      const start = this.text.length;
      this.text += part.value;
      this.spans.push({ start, end: this.text.length, type: part.type });
    }
    return this;
  }

  /** Appends parts separated by `sep` (e.g. CSV cells). */
  join(parts: readonly Part[], sep: string): this {
    parts.forEach((p, i) => {
      if (i > 0) this.text += sep;
      this.add(p);
    });
    return this;
  }

  build(meta: { id: string; split: Split; template: string; contentKind: ContentKind }): PasteDoc {
    return { schemaVersion: SCHEMA_VERSION, ...meta, text: this.text, spans: [...this.spans] };
  }
}
