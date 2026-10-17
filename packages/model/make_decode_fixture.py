"""Write the NER decode parity fixture for packages/engine (ner.test.ts).

Runs the trained INT8 model over synthetic text (prose bank + a PasteBench test sample) and
records, per window, the token offsets (without [CLS]/[SEP]), the model's label ids and the
spans train_ner.decode_spans produces. The TypeScript decoder must reproduce them exactly.
Synthetic, BMP-only text: Python offsets are code points, TypeScript's are UTF-16 units.

Usage:
    uv run python make_decode_fixture.py --model artifacts/ner-v1 \\
        --out ../engine/src/__cases__/ner-decode.json
"""

from __future__ import annotations

import argparse
import json
import random
from pathlib import Path

import numpy as np
import onnxruntime as ort
from transformers import AutoTokenizer

import train_ner as tn
from export_onnx import MODELS


def main() -> None:
    here = Path(__file__).parent
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--model", type=Path, default=here / "artifacts" / "ner-v1")
    p.add_argument("--test", type=Path, default=here / "data" / "ner-test.jsonl")
    p.add_argument(
        "--out", type=Path, default=here.parent / "engine" / "src" / "__cases__" / "ner-decode.json"
    )
    p.add_argument("--count", type=int, default=60)
    args = p.parse_args()

    manifest = json.loads((args.model / "manifest.json").read_text(encoding="utf-8"))
    if manifest["labels"] != tn.LABELS:
        raise SystemExit("model labels differ from train_ner.LABELS")
    tok = AutoTokenizer.from_pretrained(MODELS["bert-tiny"])
    sess = ort.InferenceSession(
        str(args.model / "model.int8.onnx"), providers=["CPUExecutionProvider"]
    )
    rng = random.Random(7)
    records = [tn.prose_record(rng, i) for i in range(args.count // 2)]
    records += [r for r in tn.load(args.test) if r.text and r.text.isascii()][: args.count // 2]

    cases = []
    for rec in records:
        enc = tok(rec.text, return_offsets_mapping=True, truncation=True, max_length=256)
        ids = np.array([enc["input_ids"]], dtype=np.int64)
        feeds = {
            "input_ids": ids,
            "attention_mask": np.ones_like(ids),
            "token_type_ids": np.zeros_like(ids),
        }
        labels = sess.run(["logits"], feeds)[0][0].argmax(-1).tolist()
        offsets = [tuple(o) for o in enc["offset_mapping"]]
        spans = tn.decode_spans(rec.text, offsets, labels)
        inner = [(i, o) for i, o in enumerate(offsets) if o[0] != o[1]]  # drop [CLS]/[SEP]
        cases.append(
            {
                "text": rec.text,
                "starts": [o[0] for _, o in inner],
                "ends": [o[1] for _, o in inner],
                "labels": [labels[i] for i, _ in inner],
                "spans": [{"start": s.start, "end": s.end, "type": s.type} for s in spans],
            }
        )
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps({"labels": tn.LABELS, "cases": cases}, indent=1) + "\n", encoding="utf-8"
    )
    print(f"{len(cases)} cases -> {args.out}")


if __name__ == "__main__":
    main()
