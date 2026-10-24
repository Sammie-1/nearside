# NER model v1 (M1): PERSON and ADDRESS

**Status (2026-10-24):** trained, evaluated, and running in the extension as background
suggestions (see "In the extension" below).
**Verdict:** good enough for the role the PRD gave the model after Gate 1, which is gated,
background *suggestions* that the user confirms. Not good enough to redact on its own. A
launch-quality model needs realistic labelled data (PRD realistic-test split, counsel review).

## What it is

- Base: Google BERT-tiny (L2/H128, uncased, Apache-2.0), token classification, labels
  `O, B/I-PERSON, B/I-ADDRESS`. INT8 ONNX: **4.5 MB**.
- Input: exactly what the extension feeds it. The paste goes through the rules, the RQ6 line
  gate and `<TYPE>` masking (`packages/engine/src/gate.ts`), packed into 256-token windows.
- Training data: `pnpm --filter @nearside/pastebench exec tsx src/cli.ts ner …` exports
  gated, masked PasteBench text with gold spans, using the engine itself, so training and
  inference preprocessing cannot drift.
- Training: `packages/model/train_ner.py`, 8 epochs on CPU (~10 min, i7-8665U), model
  selected by validation loss.

## Data hygiene

- **Disjoint values.** Every gold name and address in training is replaced from pools
  disjoint from PasteBench's (`tests/test_train_ner.py` checks this against `values.ts`).
  Half the names are random pseudo-names ("Talveno Okarimu"), rejected if they collide with
  a PasteBench name. Without this the model memorised the generator's 30 first names.
- **Free-prose bank.** ~1,500 generated sentences per epoch with and without people and
  addresses (tech prose, commit messages, places, products, weekdays, companies). They teach
  that a name depends on context, not on a slot in a template.
- **Unlabelled names.** The `git-log` hard-negative template contains author names that
  PasteBench does not label, so it is left out of training negatives and reported apart.

## Decoding (shared with the extension)

`train_ner.decode_spans` and `packages/engine/src/ner.ts` `decodeNer` implement the same
rules, and a parity fixture from the trained model (`__cases__/ner-decode.json`, 60 cases)
proves they agree:

1. **Word-level labels.** A word (touching alphanumeric WordPiece tokens) takes its first
   token's label, so a span never ends mid-word. Training labels only first pieces.
2. **Merge.** Same-type neighbours separated by a single space (PERSON) or `, ` (ADDRESS)
   are one entity (`Hiro` + `Haddad`; `… Lakeside, OR` + `13610`).
3. **Case-aware trim.** The model is uncased, the text is not. A PERSON span keeps only
   capitalised (not all-caps) words at its edges and capitalised words or particles
   (`de`, `van`, …) inside. An ADDRESS starts at a digit or capitalised word, drops trailing
   lowercase words and needs at least two words. **Limitation:** names typed in all lower
   case are not reported.

## Results

INT8 model, onnxruntime on CPU.

**PasteBench test** (official seed, unseen names, *same templates as training*):

| | Partial F1 | Strict P / R / F1 |
|---|---|---|
| PERSON | 0.998 | 0.966 / 0.961 / 0.963 |
| ADDRESS | 1.000 | 1.000 / 1.000 / 1.000 |
| Hard negatives | 0 false positives outside `git-log` (21 author names flagged there) | |

**Held-out prose** (`eval/heldout-prose-v1.json`: 24 hand-written sentences, never trained or
tuned on): **precision 0.57, recall 0.73** (8 TP, 6 FP, 3 FN).

- Misses are partly near-misses: `Mr. Abernathy` for `Abernathy`, `Morozova` for
  `Svetlana Morozova`, one of two first names in a list.
- False positives are capitalised non-people: `Sonoma`, `Apache Flink`, `Jupiter`, `Neptune`.
- An earlier hand-written probe was contaminated (prose-bank frames were modelled on it), so
  only the held-out file counts. **Do not tune against it**; add new held-out sets instead.

The gap between the two tables is the main finding: synthetic templates teach the mechanics
but not real-world language.

## In the extension

- **Separate worker.** The offscreen document runs two workers: `engine-worker` (rules +
  vault, the paste path) and `model-worker` (ONNX Runtime Web + this model). With one worker,
  loading the model (14 MB WASM compile + session) delayed pastes past the 300 ms deadline
  in e2e, so they fell back to rules-only markers. Separate threads remove that coupling.
- **Packaging.** `tools/build.ts` bundles the WASM-only ORT files and, when present, the
  model plus `model.json` (labels + SHA-256). The worker checks both hashes and the label
  order before loading. Any failure makes the model unavailable, so the extension stays
  rules-only (`--require-model` makes release builds fail instead). About 19 MB unpacked.
- **Flow.** Rules-first insert as before. Then the content script asks for suggestions
  (5 s budget, never blocks). If the model finds names or addresses, a toast offers
  **Review**, which opens the review panel with them pre-selected (each can be kept as is).
  Accepting redacts them as `<PERSON_n>` / `<ADDRESS_n>` through the vault and replaces
  the inserted text, refusing if the prompt changed. Popup setting "Suggest names and
  addresses" (default on).

## Next

1. Measure the gated pass inside the extension on the gate laptops against the restated
   Gate 1 budget (p95 < 150 ms for 8 KB); unload the model after 10 min idle (NFR-4).
2. Realistic data: the PRD's hand-labelled realistic-test split and mined GitHub / Stack
   Overflow text after counsel review (PRD open questions 9 and 10). That is what moves the
   held-out numbers.
3. Compare BiLSTM-CRF and a distilled model once real data exists (PRD decision 3).
