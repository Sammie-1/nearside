// Deterministic dataset generation. Each document gets its own RNG derived from
// (seed, split, index), so documents are independent and reproducible one by one.

import { DocBuilder } from "./builder.js";
import { createRng } from "./rng.js";
import type { PasteDoc, Split } from "./schema.js";
import { NEGATIVE_TEMPLATES } from "./templates/negative.js";
import { POSITIVE_TEMPLATES } from "./templates/positive.js";
import type { Template } from "./templates/types.js";
import { Gen } from "./values.js";

/** Bump when templates or value generators change output for the same seed. */
export const GENERATOR_VERSION = "0.1.0";

export interface GenerateOptions {
  readonly seed: number;
  readonly synthetic: number;
  readonly hardNegative: number;
}

export const DEFAULT_OPTIONS: GenerateOptions = { seed: 20261012, synthetic: 500, hardNegative: 100 };

function docSeed(seed: number, split: Split, index: number): number {
  // FNV-1a over the identifying tuple.
  let h = 0x811c9dc5;
  for (const ch of `${String(seed)}:${split}:${String(index)}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

function generateSplit(
  split: Split,
  templates: readonly Template[],
  count: number,
  seed: number,
): PasteDoc[] {
  // Balanced coverage: templates are dealt in shuffled rounds.
  const order = createRng(docSeed(seed, split, -1));
  let deck: Template[] = [];
  const prefix = split === "synthetic" ? "syn" : "neg";
  return Array.from({ length: count }, (_, i) => {
    if (deck.length === 0) deck = order.shuffle(templates);
    const template = deck.pop() as Template;
    const b = new DocBuilder();
    template.build(b, new Gen(createRng(docSeed(seed, split, i))));
    return b.build({
      id: `${prefix}-${String(i + 1).padStart(4, "0")}`,
      split,
      template: template.name,
      contentKind: template.kind,
    });
  });
}

export function generate(options: GenerateOptions = DEFAULT_OPTIONS): PasteDoc[] {
  return [
    ...generateSplit("synthetic", POSITIVE_TEMPLATES, options.synthetic, options.seed),
    ...generateSplit("hard-negative", NEGATIVE_TEMPLATES, options.hardNegative, options.seed),
  ];
}
