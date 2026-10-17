"""Offline checks for train_ner.py (no model download)."""

from __future__ import annotations

import random
import re
from pathlib import Path

import train_ner as tn

VALUES_TS = Path(__file__).resolve().parents[3] / "bench" / "pastebench" / "src" / "values.ts"


def ts_pool(name: str) -> set[str]:
    src = VALUES_TS.read_text(encoding="utf-8")
    m = re.search(rf"const {name} = \[(.*?)\];", src, re.S)
    assert m, f"{name} not found in values.ts"
    return set(re.findall(r'"([^"]+)"', m.group(1)))


def test_training_pools_are_disjoint_from_pastebench() -> None:
    # Otherwise the PasteBench test score would reward memorising the generator's names.
    assert not set(tn.TRAIN_FIRST) & ts_pool("FIRST")
    assert not set(tn.TRAIN_LAST) & ts_pool("LAST")
    assert not set(tn.TRAIN_STREET) & ts_pool("STREET")
    assert not set(tn.TRAIN_CITY) & ts_pool("CITY")


def test_augment_replaces_values_and_keeps_offsets_consistent() -> None:
    text = 'holder="Mei Petrov" lives at 12 Maple Street, Bristol, NY 27924 ok'
    spans = (tn.Span(8, 18, "PERSON"), tn.Span(29, 63, "ADDRESS"))
    assert text[8:18] == "Mei Petrov" and text[29:63] == "12 Maple Street, Bristol, NY 27924"
    rec = tn.Record("x", "synthetic", "t", text, spans, 1)
    for seed in range(20):
        out = tn.augment(rec, random.Random(seed))
        assert out.text.startswith('holder="') and out.text.endswith(" ok")
        person, address = out.spans
        assert out.text[person.end] == '"'
        assert "Mei" not in out.text and "Maple" not in out.text
        first = out.text[person.start : person.end].split()[0]
        assert first in tn.TRAIN_FIRST or (first.isalpha() and first[0].isupper())
        assert out.text[address.start : address.end][0].isdigit()


def test_single_word_names_stay_single_words() -> None:
    for seed in range(50):
        assert len(tn.fake_person("Sam", random.Random(seed)).split()) == 1


def test_pseudo_names_never_hit_pastebench_names_or_places() -> None:
    taken = ts_pool("FIRST") | ts_pool("LAST") | ts_pool("STREET") | ts_pool("CITY")
    rng = random.Random(0)
    names = {tn.pseudo_name(rng, surname=bool(i % 2)) for i in range(20000)}
    assert not names & taken


TEXT = "hi Ann Lee at 5 Elm St"


def test_bio_labels_and_decode_round_trip() -> None:
    # TEXT with hand-made token offsets ([CLS] / [SEP] are (0, 0)).
    offsets = [(0, 0), (0, 2), (3, 6), (7, 10), (11, 13), (14, 15), (16, 19), (20, 22), (0, 0)]
    spans = [tn.Span(3, 10, "PERSON"), tn.Span(14, 22, "ADDRESS")]
    labels = tn.bio_labels(TEXT, offsets, spans)
    names = [tn.LABELS[i] if i >= 0 else "-" for i in labels]
    assert names == [
        "-",
        "O",
        "B-PERSON",
        "I-PERSON",
        "O",
        "B-ADDRESS",
        "I-ADDRESS",
        "I-ADDRESS",
        "-",
    ]
    assert tn.decode_spans(TEXT, offsets, labels) == spans


def test_name_lists_stay_separate_but_split_names_merge() -> None:
    text = "Ann, Bob"
    offsets = [(0, 3), (3, 4), (5, 8)]
    spans = [tn.Span(0, 3, "PERSON"), tn.Span(5, 8, "PERSON")]
    labels = tn.bio_labels(text, offsets, spans)
    assert [tn.LABELS[i] for i in labels] == ["B-PERSON", "O", "B-PERSON"]
    assert tn.decode_spans(text, offsets, labels) == spans
    # "Hiro Haddad" predicted as two B-PERSON words is one name.
    b = tn.LABEL_ID["B-PERSON"]
    assert tn.decode_spans("Hiro Haddad", [(0, 4), (5, 11)], [b, b]) == [tn.Span(0, 11, "PERSON")]


def test_word_pieces_follow_the_first_piece() -> None:
    # "moreau" -> "more" + "##au": the second piece is ignored in training and, at decode
    # time, extends the span even if the model labelled it B.
    text = "to Moreau ok"
    offsets = [(0, 2), (3, 7), (7, 9), (10, 12)]
    assert tn.word_starts(text, offsets) == [True, True, False, True]
    labels = tn.bio_labels(text, offsets, [tn.Span(3, 9, "PERSON")])
    assert labels[2] == tn.IGNORE
    b, o = tn.LABEL_ID["B-PERSON"], tn.LABEL_ID["O"]
    assert tn.decode_spans(text, offsets, [o, b, b, o]) == [tn.Span(3, 9, "PERSON")]


def test_address_zip_split_off_is_merged() -> None:
    text = "at 5 Elm St, Bristol, OR 13610."
    a, i, o = tn.LABEL_ID["B-ADDRESS"], tn.LABEL_ID["I-ADDRESS"], tn.LABEL_ID["O"]
    # words: at | 5 | Elm | St | , | Bristol | , | OR | 13610 | .
    offsets = [(0, 2), (3, 4), (5, 8), (9, 11), (11, 12), (13, 20), (20, 21), (22, 24), (25, 30)]
    offsets.append((30, 31))
    ids = [o, a, i, i, i, i, i, i, a, o]
    assert tn.decode_spans(text, offsets, ids) == [tn.Span(3, 30, "ADDRESS")]


def test_score_counts_strict_partial_and_hard_negative_fps() -> None:
    syn = tn.Record("a", "synthetic", "t", "x" * 40, (tn.Span(0, 10, "PERSON"),), 2)
    neg = tn.Record("b", "hard-negative", "git-log", "y" * 40, (), 8)
    neg2 = tn.Record("c", "hard-negative", "ci-log", "", (), 10)
    preds = [[tn.Span(0, 8, "PERSON")], [tn.Span(0, 3, "PERSON")], []]
    s = tn.score([syn, neg, neg2], preds)
    assert s["strict"]["PERSON"]["tp"] == 0 and s["partial"]["PERSON"]["tp"] == 1
    assert s["hardNegative"]["falsePositives"] == 1
    assert s["hardNegative"]["fpPer1kLines"] == round(1000 / 18, 2)
    assert s["hardNegative"]["fpPer1kLinesExclGitLog"] == 0.0


def test_prose_records_have_exact_spans_and_no_test_vocabulary() -> None:
    rng = random.Random(3)
    taken = ts_pool("FIRST") | ts_pool("LAST")
    kinds = set()
    for i in range(500):
        r = tn.prose_record(rng, i)
        for sp in r.spans:
            value = r.text[sp.start : sp.end]
            assert value == value.strip() and value
            assert not set(value.replace("-", " ").replace(".", " ").split()) & taken
            if sp.type == "ADDRESS":
                assert value[0].isdigit()
        kinds.add(bool(r.spans))
    assert kinds == {True, False}  # both positive and negative sentences
