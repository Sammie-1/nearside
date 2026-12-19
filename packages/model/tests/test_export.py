"""Offline checks for export_onnx.py (no model download)."""

from __future__ import annotations

import hashlib
from pathlib import Path

import export_onnx as ex


def test_labels_are_o_plus_bio_per_model_type() -> None:
    assert ex.LABELS[0] == "O"
    assert len(ex.LABELS) == 1 + 2 * len(ex.MODEL_TYPES)
    for t in ex.MODEL_TYPES:
        assert f"B-{t}" in ex.LABELS
        assert f"I-{t}" in ex.LABELS


def test_models_are_apache_licensed_bert_miniatures() -> None:
    # PRD open question 9: only fine-tune bases whose licence allows closed derivative weights.
    assert set(ex.MODELS) == {"bert-mini", "bert-tiny"}
    assert all(repo.startswith("google/bert_uncased_L-") for repo in ex.MODELS.values())


def test_sha256_matches_hashlib(tmp_path: Path) -> None:
    f = tmp_path / "blob.bin"
    data = bytes(range(256)) * 5000
    f.write_bytes(data)
    assert ex.sha256(f) == hashlib.sha256(data).hexdigest()


def test_tokenizer_samples_cover_edge_cases() -> None:
    joined = "".join(ex.TOKENIZER_SAMPLES)
    assert any(ord(c) > 0xFFFF for c in joined)  # astral (emoji)
    assert "\u200b" in joined and "\u00ad" in joined  # zero-width, soft hyphen
    assert any(len(s) > 100 for s in ex.TOKENIZER_SAMPLES)  # over max_input_chars_per_word
