"""Export a BERT miniature with an UNTRAINED token-classification head to ONNX (FP32 + INT8).

M0 runtime spike for Gate 1 ("BERT-mini INT8 under 30 ms p95 on 8 KB"). Inference cost does
not depend on the head's weights, so latency measured with this model is representative;
its predictions are meaningless. Training comes with PasteBench-based fine-tuning later.

Usage:
    uv run python export_onnx.py --model bert-mini
    uv run python export_onnx.py --model bert-tiny --out artifacts
"""

from __future__ import annotations

import argparse
import hashlib
import json
import platform
import statistics
import time
from pathlib import Path
from typing import Any

import numpy as np
import onnxruntime as ort
import torch
from onnxruntime.quantization import QuantType, quantize_dynamic
from transformers import AutoModelForTokenClassification, AutoTokenizer

# Apache-2.0 BERT miniatures (Turc et al., 2019), matching PRD open question 9.
MODELS: dict[str, str] = {
    "bert-mini": "google/bert_uncased_L-4_H-256_A-4",
    "bert-tiny": "google/bert_uncased_L-2_H-128_A-2",
}

# Model-detected types from the PRD (§ Model candidates), BIO-tagged.
MODEL_TYPES = ["PERSON", "ADDRESS", "PASSWORD", "SECRET", "HOSTNAME", "CUSTOMER_ID", "ORG_INTERNAL"]
LABELS = ["O"] + [f"{prefix}-{t}" for t in MODEL_TYPES for prefix in ("B", "I")]

INPUT_NAMES = ["input_ids", "attention_mask", "token_type_ids"]

# Synthetic strings covering tokenizer edge cases; used for the TS tokenizer parity fixture.
TOKENIZER_SAMPLES = [
    "Hello, World!",
    "ERROR 2026-10-11 14:02:11 worker-3 Failed to connect",
    "DATABASE_URL=postgres://svc_billing:Hx9!pQ2vLm@db-prod-2.acme.internal:5432/billing",
    "Retrying charge for <EMAIL_1> (<CUSTOMER_ID_1>)",
    "Café naïve résumé Ångström",
    "東京 and 서울 mixed with ascii",
    "tabs\tand\nnewlines\r\nhere",
    "emoji 🙂 and symbols © ™ €",
    "camelCaseIdentifier snake_case_name kebab-case-name",
    "a" * 120,
    "unbelievably antidisestablishmentarianism",
    'json: {"key": [1, 2.5, null], "nested": {"ok": true}}',
    "   leading and trailing spaces   ",
    "zero\u200bwidth and soft\u00adhyphen",
]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def export(model_key: str, out_root: Path, seed: int, opset: int) -> dict[str, Any]:
    repo = MODELS[model_key]
    out = out_root / model_key
    out.mkdir(parents=True, exist_ok=True)
    torch.manual_seed(seed)

    tokenizer = AutoTokenizer.from_pretrained(repo)
    model = AutoModelForTokenClassification.from_pretrained(
        repo,
        num_labels=len(LABELS),
        id2label=dict(enumerate(LABELS)),
        label2id={label: i for i, label in enumerate(LABELS)},
    )
    model.eval()

    sample = tokenizer(
        ["hello world " * 8, "a short one"],
        padding=True,
        return_tensors="pt",
    )
    inputs = tuple(sample[name] for name in INPUT_NAMES)
    fp32_path = out / "model.fp32.onnx"
    dynamic = {name: {0: "batch", 1: "sequence"} for name in INPUT_NAMES}
    torch.onnx.export(
        model,
        inputs,
        str(fp32_path),
        input_names=INPUT_NAMES,
        output_names=["logits"],
        dynamic_axes={**dynamic, "logits": {0: "batch", 1: "sequence"}},
        opset_version=opset,
        dynamo=False,
    )

    int8_path = out / "model.int8.onnx"
    quantize_dynamic(str(fp32_path), str(int8_path), weight_type=QuantType.QInt8)

    # Parity: ONNX FP32 must match PyTorch; INT8 error is reported, not asserted.
    feeds = {name: sample[name].numpy().astype(np.int64) for name in INPUT_NAMES}
    with torch.no_grad():
        ref = model(**{k: sample[k] for k in INPUT_NAMES}).logits.numpy()
    fp32 = ort.InferenceSession(str(fp32_path), providers=["CPUExecutionProvider"])
    int8 = ort.InferenceSession(str(int8_path), providers=["CPUExecutionProvider"])
    fp32_out = fp32.run(["logits"], feeds)[0]
    int8_out = int8.run(["logits"], feeds)[0]
    fp32_err = float(np.max(np.abs(fp32_out - ref)))
    int8_err = float(np.max(np.abs(int8_out - fp32_out)))
    if fp32_err > 1e-3:
        raise SystemExit(f"FP32 ONNX diverges from PyTorch: max abs error {fp32_err}")

    tokenizer.save_pretrained(out)
    # The browser tokenizer needs the plain WordPiece vocabulary, one token per line in id order
    # (transformers 5 no longer writes vocab.txt for fast tokenizers).
    vocab = sorted(tokenizer.get_vocab().items(), key=lambda kv: kv[1])
    if [i for _, i in vocab] != list(range(len(vocab))):
        raise SystemExit("vocabulary ids are not contiguous")
    # newline="\n": on Windows the default would write CRLF and corrupt every token.
    vocab_text = "".join(f"{token}\n" for token, _ in vocab)
    (out / "vocab.txt").write_text(vocab_text, encoding="utf-8", newline="\n")
    fixture = []
    for text in TOKENIZER_SAMPLES:
        enc = tokenizer(text, return_offsets_mapping=True, add_special_tokens=True)
        fixture.append(
            {
                "text": text,
                "ids": enc["input_ids"],
                "offsets": [list(o) for o in enc["offset_mapping"]],
            }
        )
    (out / "tokenizer-fixture.json").write_text(
        json.dumps(fixture, ensure_ascii=False, indent=1), encoding="utf-8"
    )

    files = ["model.fp32.onnx", "model.int8.onnx", "vocab.txt"]
    manifest = {
        "model": model_key,
        "source": repo,
        "baseLicense": "apache-2.0",  # licence of the base model; Nearside weights are proprietary
        "trained": False,
        "note": "Untrained classification head: for latency measurement only.",
        "labels": LABELS,
        "opset": opset,
        "seed": seed,
        "maxLength": 512,
        "parity": {"fp32MaxAbsError": fp32_err, "int8VsFp32MaxAbsError": int8_err},
        "files": {
            name: {"bytes": (out / name).stat().st_size, "sha256": sha256(out / name)}
            for name in files
        },
        "cpuReference": cpu_reference(fp32_path, int8_path),
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def cpu_reference(fp32_path: Path, int8_path: Path, runs: int = 20) -> dict[str, Any]:
    """Native onnxruntime latency for one 512-token chunk: an upper bound for WASM speed."""
    rng = np.random.default_rng(0)
    feeds = {
        "input_ids": rng.integers(1000, 20000, size=(1, 512), dtype=np.int64),
        "attention_mask": np.ones((1, 512), dtype=np.int64),
        "token_type_ids": np.zeros((1, 512), dtype=np.int64),
    }
    result: dict[str, Any] = {"cpu": platform.processor(), "chunkTokens": 512, "runs": runs}
    for label, path in (("fp32", fp32_path), ("int8", int8_path)):
        for threads in (1, 0):
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = threads
            sess = ort.InferenceSession(str(path), opts, providers=["CPUExecutionProvider"])
            for _ in range(3):
                sess.run(["logits"], feeds)
            times = []
            for _ in range(runs):
                t0 = time.perf_counter()
                sess.run(["logits"], feeds)
                times.append((time.perf_counter() - t0) * 1000)
            key = f"{label}_{'1thread' if threads == 1 else 'allThreads'}_medianMs"
            result[key] = round(statistics.median(times), 2)
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--model", choices=sorted(MODELS), default="bert-mini")
    parser.add_argument("--out", type=Path, default=Path(__file__).parent / "artifacts")
    parser.add_argument("--seed", type=int, default=1234)
    parser.add_argument("--opset", type=int, default=17)
    args = parser.parse_args()
    manifest = export(args.model, args.out, args.seed, args.opset)
    sizes = {k: f"{v['bytes'] / 1e6:.1f} MB" for k, v in manifest["files"].items()}
    print(
        json.dumps(
            {
                "model": manifest["model"],
                "sizes": sizes,
                "parity": manifest["parity"],
                "cpuReference": manifest["cpuReference"],
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
