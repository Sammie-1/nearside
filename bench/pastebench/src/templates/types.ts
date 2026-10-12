import type { DocBuilder } from "../builder.js";
import type { ContentKind } from "../schema.js";
import type { Gen } from "../values.js";

/** A document skeleton. `build` writes text and labels through the builder. */
export interface Template {
  readonly name: string;
  readonly kind: ContentKind;
  build(b: DocBuilder, g: Gen): void;
}
