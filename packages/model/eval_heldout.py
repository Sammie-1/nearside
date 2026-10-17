"""Score a trained NER model on a held-out sentence set (eval/heldout-*.json).

These sets are written by hand, outside the PasteBench templates, and are NEVER used for
training or tuning: they are the honest out-of-distribution signal.

Usage:
    uv run python eval_heldout.py --model artifacts/ner-v1 --cases eval/heldout-prose-v1.json
"""

from __future__ import annotations

import argparse
import json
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
    p.add_argument("--cases", type=Path, default=here / "eval" / "heldout-prose-v1.json")
    args = p.parse_args()
    tok = AutoTokenizer.from_pretrained(MODELS["bert-tiny"])
    sess = ort.InferenceSession(
        str(args.model / "model.int8.onnx"), providers=["CPUExecutionProvider"]
    )

    def run(ids: np.ndarray, mask: np.ndarray) -> np.ndarray:
        feeds = {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)}
        return sess.run(["logits"], feeds)[0]

    enc = tn.Encoder(tok, 256)
    cases = json.loads(args.cases.read_text(encoding="utf-8"))["cases"]
    tp = fp = fn = 0
    for c in cases:
        rec = tn.Record("h", "synthetic", "heldout", c["text"], (), 1)
        got = {(s.type, c["text"][s.start : s.end]) for s in tn.predict([rec], enc, run)[0]}
        exp = {(e["type"], e["value"]) for e in c["expected"]}
        tp += len(got & exp)
        fp += len(got - exp)
        fn += len(exp - got)
        if got != exp:
            print(f"miss: {c['text'][:70]!r} got {sorted(got)} expected {sorted(exp)}")
    precision = tp / max(1, tp + fp)
    recall = tp / max(1, tp + fn)
    print(
        json.dumps(
            {
                "cases": len(cases),
                "tp": tp,
                "fp": fp,
                "fn": fn,
                "precision": round(precision, 3),
                "recall": round(recall, 3),
            }
        )
    )


if __name__ == "__main__":
    main()
