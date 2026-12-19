"""Train NER model v1 (PERSON, ADDRESS) on gated, masked PasteBench text; export ONNX INT8.

Data comes from `pnpm --filter @nearside/pastebench exec tsx src/cli.ts ner`, which runs each
paste through the engine's rules, line gate and <TYPE> masking: exactly what the model sees
in the extension. Training replaces every gold name and address with values from pools that
are disjoint from PasteBench's, so the held-out test (PasteBench's own seed) measures
generalisation to unseen names, not memorisation of the generator's short lists.

Usage:
    uv run python train_ner.py --train data/ner-train.jsonl --val data/ner-val.jsonl \\
        --test data/ner-test.jsonl --base bert-tiny --out artifacts/ner-v1
"""

from __future__ import annotations

import argparse
import functools
import json
import random
import re
import time
from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import onnxruntime as ort
import torch
from onnxruntime.quantization import QuantType, quantize_dynamic
from transformers import AutoModelForTokenClassification, AutoTokenizer, PreTrainedTokenizerBase

from export_onnx import INPUT_NAMES, MODELS, sha256

MODEL_TYPES = ["PERSON", "ADDRESS"]
LABELS = ["O"] + [f"{p}-{t}" for t in MODEL_TYPES for p in ("B", "I")]
LABEL_ID = {label: i for i, label in enumerate(LABELS)}
IGNORE = -100

# Training-only pools: invented combinations of common names, disjoint from PasteBench's
# (bench/pastebench/src/values.ts; tests/test_train_ner.py checks the disjointness).
TRAIN_FIRST = [
    "Aaliyah",
    "Abdul",
    "Adriana",
    "Akira",
    "Alejandro",
    "Amara",
    "Anders",
    "Anika",
    "Arjun",
    "Astrid",
    "Beatriz",
    "Bilal",
    "Bjorn",
    "Camila",
    "Carlos",
    "Chidi",
    "Clara",
    "Daniel",
    "Dario",
    "Deepa",
    "Diego",
    "Dmitri",
    "Ebony",
    "Elena",
    "Emeka",
    "Emil",
    "Esther",
    "Fatima",
    "Felix",
    "Freya",
    "Gabriel",
    "Gita",
    "Hana",
    "Hassan",
    "Helga",
    "Hugo",
    "Ibrahim",
    "Ingrid",
    "Isaac",
    "Ivan",
    "Jamal",
    "Jasmine",
    "Javier",
    "Joon",
    "Julia",
    "Kai",
    "Karim",
    "Keiko",
    "Kofi",
    "Laila",
    "Lars",
    "Lucia",
    "Luis",
    "Maja",
    "Malik",
    "Marco",
    "Maria",
    "Mohammed",
    "Nadia",
    "Naveen",
    "Nikolai",
    "Noor",
    "Olga",
    "Oscar",
    "Paolo",
    "Pedro",
    "Rahul",
    "Ravi",
    "Rania",
    "Sakura",
    "Santiago",
    "Sasha",
    "Sofia",
    "Sunil",
    "Tariq",
    "Thandiwe",
    "Tobias",
    "Valentina",
    "Vera",
    "Yara",
    "Yuki",
    "Zainab",
    "Zoltan",
    "Alice",
    "Brian",
    "Chloe",
    "David",
    "Emily",
    "Frank",
    "Hannah",
    "Kevin",
    "Laura",
    "Michael",
    "Olivia",
    "Peter",
    "Rachel",
]
TRAIN_LAST = [
    "Abara",
    "Achterberg",
    "Alvarez",
    "Andersson",
    "Bauer",
    "Bianchi",
    "Chowdhury",
    "Dabrowski",
    "Delgado",
    "Dubois",
    "Engel",
    "Esposito",
    "Fischer",
    "Garcia",
    "Gupta",
    "Hansen",
    "Hoffmann",
    "Horvat",
    "Ivanova",
    "Jensen",
    "Kamau",
    "Kaur",
    "Kim",
    "Kovacs",
    "Kruger",
    "Lambert",
    "Lee",
    "Lopez",
    "Mahlangu",
    "Marino",
    "Mendes",
    "Mensah",
    "Muller",
    "Nguyen",
    "Nielsen",
    "Nwosu",
    "Olsen",
    "Ortega",
    "Osei",
    "Park",
    "Patel",
    "Perez",
    "Popescu",
    "Quintero",
    "Rahman",
    "Ramos",
    "Reyes",
    "Romano",
    "Rossi",
    "Sato",
    "Schmidt",
    "Silva",
    "Singh",
    "Sokolov",
    "Suzuki",
    "Takahashi",
    "Torres",
    "Vargas",
    "Virtanen",
    "Wagner",
    "Wang",
    "Weber",
    "Yamamoto",
    "Yilmaz",
    "Zhang",
    "Zielinski",
    "Anderson",
    "Baker",
    "Clarke",
    "Edwards",
    "Foster",
    "Hughes",
    "Murphy",
    "Phillips",
    "Robinson",
    "Thompson",
    "Walsh",
    "Wright",
]
TRAIN_STREET = [
    "Elm",
    "Oak",
    "Pine",
    "Birch",
    "Chestnut",
    "Hillcrest",
    "Lakeview",
    "Meadow",
    "Mill",
    "Park",
    "Spring",
    "Sunset",
    "Valley",
    "Walnut",
    "Highland",
    "Riverside",
    "King",
    "Queen",
    "Church",
    "Victoria",
    "Market",
    "Bridge",
    "Garden",
    "Forest",
    "Bay",
    "Lincoln",
    "Washington",
    "Franklin",
]
TRAIN_STREET_TYPE = [
    "St",
    "Ave",
    "Rd",
    "Blvd",
    "Way",
    "Place",
    "Terrace",
    "Parkway",
    "Close",
    "Crescent",
]
TRAIN_CITY = [
    "Portland",
    "Austin",
    "Denver",
    "Madison",
    "Boulder",
    "Columbus",
    "Raleigh",
    "Tucson",
    "Leeds",
    "Glasgow",
    "Dublin",
    "Toronto",
    "Auckland",
    "Perth",
    "Oakland",
    "Savannah",
]
TRAIN_STATE = ["AZ", "CO", "FL", "GA", "MA", "MI", "NC", "OH", "PA", "VA"]


@dataclass(frozen=True)
class Span:
    start: int
    end: int
    type: str


@dataclass(frozen=True)
class Record:
    id: str
    split: str
    template: str
    text: str
    spans: tuple[Span, ...]
    lines: int


def load(path: Path) -> list[Record]:
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        r = json.loads(line)
        spans = tuple(Span(s["start"], s["end"], s["type"]) for s in r["spans"])
        out.append(Record(r["id"], r["split"], r["template"], r["text"], spans, r["lines"]))
    return out


# Pseudo-names: pronounceable, never-seen strings. Half of all training names come from here,
# so the model must tag names from context (position, "holder=", "customer …") rather than
# from a memorised list; the base model is uncased, so capitalisation cannot help it.
SYLLABLES = [
    "ka",
    "lo",
    "ri",
    "ta",
    "mi",
    "sha",
    "ven",
    "dor",
    "el",
    "an",
    "is",
    "ul",
    "ber",
    "to",
    "na",
    "zi",
    "fa",
    "ho",
    "ge",
    "ru",
    "vi",
    "mo",
    "ne",
    "sa",
    "len",
    "tor",
    "bi",
    "do",
]
SURNAME_ENDINGS = ["", "", "son", "ez", "ova", "ski", "elli", "ani", "berg", "ura", "ou", "ek"]


PASTEBENCH_VALUES = (
    Path(__file__).resolve().parents[2] / "bench" / "pastebench" / "src" / "values.ts"
)


@functools.cache
def pastebench_words() -> frozenset[str]:
    """Names and places PasteBench's test data uses; pseudo-names must never produce them."""
    if not PASTEBENCH_VALUES.exists():
        raise SystemExit(f"missing {PASTEBENCH_VALUES}: needed to keep test vocabulary out")
    src = PASTEBENCH_VALUES.read_text(encoding="utf-8")
    words: set[str] = set()
    for pool in ("FIRST", "LAST", "STREET", "CITY"):
        m = re.search(rf"const {pool} = \[(.*?)\];", src, re.S)
        if not m:
            raise SystemExit(f"{pool} not found in values.ts")
        words |= set(re.findall(r'"([^"]+)"', m.group(1)))
    return frozenset(words)


def pseudo_name(rng: random.Random, surname: bool = False) -> str:
    while True:
        word = "".join(rng.choice(SYLLABLES) for _ in range(rng.randint(2, 3)))
        if surname:
            word += rng.choice(SURNAME_ENDINGS)
        word = word.capitalize()
        if word not in pastebench_words():
            return word


def fake_person(original: str, rng: random.Random) -> str:
    words = original.split()
    pseudo = rng.random() < 0.5
    first = pseudo_name(rng) if pseudo and rng.random() < 0.5 else rng.choice(TRAIN_FIRST)
    last = pseudo_name(rng, surname=True) if pseudo else rng.choice(TRAIN_LAST)
    if len(words) == 1:
        return first
    r = rng.random()
    if r < 0.1:
        return f"{first} {rng.choice('ABCDEFGHJKLMNPRSTW')}. {last}"
    if r < 0.15:
        return f"{first} {last}-{pseudo_name(rng, surname=True)}"
    return f"{first} {last}"


def fake_address(rng: random.Random) -> str:
    num = rng.randint(1, 9999)
    name = rng.choice(TRAIN_STREET) if rng.random() < 0.6 else pseudo_name(rng)
    street = f"{name} {rng.choice(TRAIN_STREET_TYPE)}"
    city = rng.choice(TRAIN_CITY) if rng.random() < 0.6 else pseudo_name(rng)
    state = rng.choice(TRAIN_STATE)
    zip5 = f"{rng.randint(10000, 99999)}"
    form = rng.random()
    if form < 0.5:
        return f"{num} {street}, {city}, {state} {zip5}"
    if form < 0.65:
        unit = (
            f"{rng.choice(['Apt', 'Suite', 'Unit', '#'])} {rng.randint(1, 40)}{rng.choice('ABCD')}"
        )
        return f"{num} {street}, {unit}, {city}, {state} {zip5}"
    if form < 0.8:
        return f"{num} {street}, {city} {state} {zip5}"
    if form < 0.9:
        return f"{num} {street}, {city}"
    return f"{num} {street}"


def augment(rec: Record, rng: random.Random) -> Record:
    """Replace each gold span's text with a training-pool value, shifting offsets."""
    text, spans, shift = rec.text, [], 0
    for s in sorted(rec.spans, key=lambda x: x.start):
        start, end = s.start + shift, s.end + shift
        original = text[start:end]
        new = fake_person(original, rng) if s.type == "PERSON" else fake_address(rng)
        text = text[:start] + new + text[end:]
        spans.append(Span(start, start + len(new), s.type))
        shift += len(new) - len(original)
    return Record(rec.id, rec.split, rec.template, text, tuple(spans), rec.lines)


def word_starts(text: str, offsets: Sequence[tuple[int, int]]) -> list[bool]:
    """True where a token starts a word. A token continues the previous one when they touch
    and both sides are alphanumeric (WordPiece "##" pieces); special tokens start nothing.
    Offset-based so the TypeScript runtime can reproduce it exactly."""
    out = []
    for i, (s, e) in enumerate(offsets):
        prev = offsets[i - 1] if i > 0 else (0, 0)
        cont = (
            s != e
            and prev[0] != prev[1]
            and s == prev[1]
            and 0 < s < len(text)
            and text[s].isalnum()
            and text[s - 1].isalnum()
        )
        out.append(s != e and not cont)
    return out


# Free-prose training bank. PasteBench sentences come from a few templates, so the model
# learns their slots; these frames teach that names and addresses depend on context, and
# that places, products, weekdays, companies and code words are not people.
PERSON_FRAMES = [
    "Please forward this to {P} in {TEAM} before {DAY}.",
    "{P} reported the bug yesterday.",
    "Thanks, {F}",
    "Signed, {P}",
    "assigned_to: {P}",
    "reviewer: {P}",
    "cc: {P}, {P2}",
    "Meeting notes: {F} and {F2} agreed to roll back the deploy.",
    "I talked to {P} and they said the {TECH} cluster is fine.",
    "Customer {P} called about invoice {N}.",
    "Hi {F}, can you check the {TECH} logs?",
    "Owner: {P} ({TEAM})",
    "Escalated to {P} on {DAY}.",
    "{F} thinks the {TECH} upgrade broke it.",
    "Patient {P}, DOB withheld, referred by Dr. {L}.",
    "Contact {P} if the job fails again.",
    "As {F} mentioned in standup, the cache is stale.",
    "TODO({lowerf}): clean this up",
]
ADDRESS_FRAMES = [
    "Ship the replacement to {A}.",
    "Their billing address is {A}.",
    "Office: {A}",
    "Please send the documents to {A}, attn: {F}.",
    "address: {A}",
    "She moved to {A} last month.",
    "Deliver to {A} between 9 and 5.",
]
NEGATIVE_FRAMES = [
    "The {LANDMARK} is in {CITY}.",
    "We deployed {TECH} to the {CITY} region on {DAY}.",
    "{TECH} {N} was released in {MONTH}.",
    "Migrated the {TEAM} service from {TECH} to {TECH2}.",
    "Fix race condition in {TECH} connection pool",
    "Bump {TECH} from {N} to {N2}",
    "Our {ORG} account is billed monthly.",
    "Use {TECH} instead of {TECH2} for the queue.",
    "The {CITY} office closes early on {DAY}.",
    'Revert "Add {TECH} metrics"',
    "Merge branch '{lowerw}' into main",
    "INFO {TECH} worker started on port {N}",
    "See the {ORG} docs for {TECH} configuration.",
    "We need a {TEAM} review before {MONTH} {N}.",
    "{DAY} standup moved to 10am.",
    "Error: {TECH} returned status {N}.",
    "The {LANDMARK} tour starts at noon in {CITY}.",
    "{ORG} and {ORG2} signed the contract in {MONTH}.",
    "Set MAX_RETRIES to {N} for {TECH}.",
    "Open {TECH} and run the migration.",
]
TECH = [
    "Kubernetes",
    "PostgreSQL",
    "Redis",
    "React",
    "Django",
    "Kafka",
    "Terraform",
    "GitHub",
    "Docker",
    "Nginx",
    "Elasticsearch",
    "Grafana",
    "Jenkins",
    "Spark",
    "Airflow",
    "Rails",
    "Linux",
    "Windows",
    "Chrome",
    "Python",
    "Node",
    "Go",
    "Rust",
    "Java",
    "Swift",
    "Vue",
]
ORGS = ["Acme", "Globex", "Initech", "Umbrella", "Stark", "Wayne", "Hooli", "Vandelay", "Cyberdyne"]
LANDMARKS = [
    "Golden Gate Bridge",
    "Eiffel Tower",
    "Central Park",
    "Big Ben",
    "Space Needle",
    "Grand Canyon",
]
PLACES = [
    "San Francisco",
    "London",
    "Berlin",
    "Tokyo",
    "Lagos",
    "Toronto",
    "Sydney",
    "Paris",
    "Madrid",
]
TEAMS = ["accounting", "platform", "billing", "security", "data", "mobile", "infra", "support"]
DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
MONTHS = ["January", "March", "May", "July", "September", "November", "December"]
SLOT = re.compile(r"\{(\w+)\}")


def prose_record(rng: random.Random, i: int) -> Record:
    frames = (
        PERSON_FRAMES
        if (r := rng.random()) < 0.4
        else ADDRESS_FRAMES
        if r < 0.55
        else NEGATIVE_FRAMES
    )
    frame = rng.choice(frames)
    text, spans, pos = "", [], 0

    def fill(slot: str) -> tuple[str, str | None]:
        if slot in ("P", "P2"):
            return fake_person("A B", rng), "PERSON"
        if slot in ("F", "F2"):
            return fake_person("A", rng), "PERSON"
        if slot == "L":
            return rng.choice(TRAIN_LAST), "PERSON"
        if slot == "A":
            return fake_address(rng), "ADDRESS"
        if slot == "lowerf":
            return rng.choice(TRAIN_FIRST).lower(), None
        if slot == "lowerw":
            return f"feature/{rng.choice(TEAMS)}-{rng.randint(1, 999)}", None
        table = {
            "TECH": TECH,
            "TECH2": TECH,
            "ORG": ORGS,
            "ORG2": ORGS,
            "LANDMARK": LANDMARKS,
            "CITY": PLACES,
            "TEAM": TEAMS,
            "DAY": DAYS,
            "MONTH": MONTHS,
        }
        if slot in table:
            return rng.choice(table[slot]), None
        return str(rng.randint(2, 9999)), None  # N, N2

    for m in SLOT.finditer(frame):
        text += frame[pos : m.start()]
        value, typ = fill(m.group(1))
        if typ:
            spans.append(Span(len(text), len(text) + len(value), typ))
        text += value
        pos = m.end()
    text += frame[pos:]
    return Record(f"prose-{i}", "synthetic", "prose", text, tuple(spans), 1)


def bio_labels(text: str, offsets: Sequence[tuple[int, int]], spans: Sequence[Span]) -> list[int]:
    """Word-level BIO: the first token of each word gets B/I/O; later pieces are ignored."""
    starts = word_starts(text, offsets)
    labels = []
    open_span: Span | None = None
    for (s, e), first in zip(offsets, starts, strict=True):
        if s == e:  # special / padding token
            labels.append(IGNORE)
            open_span = None
            continue
        if not first:
            labels.append(IGNORE)
            continue
        hit = next((sp for sp in spans if s < sp.end and sp.start < e), None)
        if hit is None:
            labels.append(LABEL_ID["O"])
            open_span = None
        elif hit is open_span:
            labels.append(LABEL_ID[f"I-{hit.type}"])
        else:
            labels.append(LABEL_ID[f"B-{hit.type}"])
            open_span = hit
    return labels


# Same-type spans separated only by these gaps are one entity ("Hiro" + "Haddad",
# "... Lakeside, OR" + "13610"). Lists such as "Ann, Bob" stay separate for PERSON.
MERGE_GAP = {"PERSON": re.compile(r"^ $"), "ADDRESS": re.compile(r"^[ ,]{1,2}$")}


def decode_spans(
    text: str, offsets: Sequence[tuple[int, int]], label_ids: Sequence[int]
) -> list[Span]:
    """Token labels back to character spans. A word takes its first token's label, so spans
    never end mid-word; an I- after a different type starts a new span; then same-type
    neighbours separated by a MERGE_GAP are joined."""
    starts = word_starts(text, offsets)
    spans: list[Span] = []
    cur: tuple[int, int, str] | None = None
    for (s, e), lid, first in zip(offsets, label_ids, starts, strict=True):
        if s == e:
            if cur:
                spans.append(Span(*cur))
            cur = None
            continue
        if not first:
            if cur and cur[1] == s:
                cur = (cur[0], e, cur[2])
            continue
        label = LABELS[lid] if lid >= 0 else "O"
        if label == "O":
            if cur:
                spans.append(Span(*cur))
            cur = None
            continue
        tag, typ = label.split("-", 1)
        if tag == "I" and cur and cur[2] == typ:
            cur = (cur[0], e, typ)
        else:
            if cur:
                spans.append(Span(*cur))
            cur = (s, e, typ)
    if cur:
        spans.append(Span(*cur))
    merged: list[Span] = []
    for sp in spans:
        last = merged[-1] if merged else None
        if last and last.type == sp.type and MERGE_GAP[sp.type].match(text[last.end : sp.start]):
            merged[-1] = Span(last.start, sp.end, sp.type)
        else:
            merged.append(sp)
    trimmed = (trim_span(text, sp) for sp in merged)
    return [sp for sp in trimmed if sp is not None]


# Name particles allowed inside (never at the edge of) a PERSON span.
PARTICLES = {
    "de",
    "da",
    "di",
    "du",
    "del",
    "der",
    "van",
    "von",
    "bin",
    "binti",
    "al",
    "la",
    "le",
    "dos",
}
WORD_RE = re.compile(r"\S+")
EDGE_PUNCT = "\"'()[]{}<>:;,.!?"


def trim_span(text: str, sp: Span) -> Span | None:
    """Use the casing the uncased model cannot see: a PERSON span keeps only capitalised
    words at its edges (particles allowed inside); an ADDRESS span starts at a digit or a
    capitalised word and drops trailing lowercase words. Edge punctuation is stripped.
    Names typed in all lower case are therefore not reported (documented limitation)."""
    words = [
        (m.start() + sp.start, m.end() + sp.start)
        for m in WORD_RE.finditer(text[sp.start : sp.end])
    ]

    def core(a: int, b: int) -> tuple[int, int]:
        while a < b and text[a] in EDGE_PUNCT:
            a += 1
        while b > a and text[b - 1] in EDGE_PUNCT:
            b -= 1
        return a, b

    words = [core(a, b) for a, b in words]
    words = [(a, b) for a, b in words if b > a]

    def keeps_edge(a: int, b: int) -> bool:
        w = text[a:b]
        if sp.type == "PERSON":
            # "TODO", "INFO", "API": all-caps words are markers, not name edges.
            return w[0].isupper() and not (len(w) > 1 and w.isupper())
        return w[0].isupper() or w[0].isdigit()

    while words and not keeps_edge(*words[0]):
        words.pop(0)
    while words and not keeps_edge(*words[-1]):
        words.pop()
    if sp.type == "PERSON":
        # Inside a name only capitalised words, hyphenated parts and particles belong.
        for i, (a, b) in enumerate(words):
            w = text[a:b]
            if not (w[0].isupper() or w.lower() in PARTICLES):
                words = words[:i]
                break
    if not words or (sp.type == "ADDRESS" and len(words) < 2):
        return None
    return Span(words[0][0], words[-1][1], sp.type)


def match(gold: Span, pred: Span, strict: bool) -> bool:
    if gold.type != pred.type:
        return False
    if strict:
        return gold.start == pred.start and gold.end == pred.end
    overlap = max(0, min(gold.end, pred.end) - max(gold.start, pred.start))
    return overlap / max(gold.end - gold.start, pred.end - pred.start) >= 0.5


def score(records: Sequence[Record], preds: Sequence[Sequence[Span]]) -> dict[str, Any]:
    """Span P/R/F1 (strict and partial) per type on synthetic records; FPs on hard negatives."""
    result: dict[str, Any] = {}
    for mode in ("strict", "partial"):
        counts = {t: {"tp": 0, "fp": 0, "fn": 0} for t in MODEL_TYPES}
        for rec, ps in zip(records, preds, strict=True):
            if rec.split != "synthetic":
                continue
            used: set[int] = set()
            for g in rec.spans:
                j = next(
                    (
                        k
                        for k, p in enumerate(ps)
                        if k not in used and match(g, p, mode == "strict")
                    ),
                    None,
                )
                if j is None:
                    counts[g.type]["fn"] += 1
                else:
                    used.add(j)
                    counts[g.type]["tp"] += 1
            for k, p in enumerate(ps):
                if k not in used:
                    counts[p.type]["fp"] += 1
        per_type = {}
        for t, c in counts.items():
            p = c["tp"] / (c["tp"] + c["fp"]) if c["tp"] + c["fp"] else 1.0
            r = c["tp"] / (c["tp"] + c["fn"]) if c["tp"] + c["fn"] else 1.0
            f = 2 * p * r / (p + r) if p + r else 0.0
            per_type[t] = {**c, "precision": round(p, 4), "recall": round(r, 4), "f1": round(f, 4)}
        result[mode] = per_type
    neg = [
        (rec, ps) for rec, ps in zip(records, preds, strict=True) if rec.split == "hard-negative"
    ]
    lines = sum(r.lines for r, _ in neg)
    by_template: dict[str, int] = {}
    for r, ps in neg:
        if ps:
            by_template[r.template] = by_template.get(r.template, 0) + len(ps)
    fps = sum(by_template.values())
    git = by_template.get("git-log", 0)
    result["hardNegative"] = {
        "lines": lines,
        "falsePositives": fps,
        "fpPer1kLines": round(1000 * fps / lines, 2) if lines else 0.0,
        # git-log contains unlabelled (but real-looking) author names: reported apart.
        "fpPer1kLinesExclGitLog": round(1000 * (fps - git) / lines, 2) if lines else 0.0,
        "byTemplate": by_template,
    }
    return result


class Encoder:
    """Tokenises records into ≤ max_len windows (stride for long ones) with BIO labels."""

    def __init__(self, tokenizer: PreTrainedTokenizerBase, max_len: int) -> None:
        self.tok = tokenizer
        self.max_len = max_len

    def windows(self, rec: Record) -> list[dict[str, Any]]:
        enc = self.tok(
            rec.text,
            truncation=True,
            max_length=self.max_len,
            stride=32,
            return_overflowing_tokens=True,
            return_offsets_mapping=True,
        )
        out = []
        for i in range(len(enc["input_ids"])):
            offsets = [tuple(o) for o in enc["offset_mapping"][i]]
            out.append(
                {
                    "input_ids": enc["input_ids"][i],
                    "offsets": offsets,
                    "labels": bio_labels(rec.text, offsets, rec.spans),
                }
            )
        return out


Batch = tuple[list[dict[str, Any]], torch.Tensor, torch.Tensor, torch.Tensor]


def batches(items: list[dict[str, Any]], size: int, rng: random.Random | None) -> Iterator[Batch]:
    order = list(range(len(items)))
    if rng:
        rng.shuffle(order)
    for i in range(0, len(order), size):
        chunk = [items[j] for j in order[i : i + size]]
        width = max(len(c["input_ids"]) for c in chunk)
        ids = np.zeros((len(chunk), width), dtype=np.int64)
        mask = np.zeros((len(chunk), width), dtype=np.int64)
        labels = np.full((len(chunk), width), IGNORE, dtype=np.int64)
        for r, c in enumerate(chunk):
            n = len(c["input_ids"])
            ids[r, :n] = c["input_ids"]
            mask[r, :n] = 1
            labels[r, :n] = c["labels"]
        yield chunk, torch.from_numpy(ids), torch.from_numpy(mask), torch.from_numpy(labels)


Runner = Callable[[np.ndarray, np.ndarray], np.ndarray]


def predict(records: Sequence[Record], enc: Encoder, run: Runner) -> list[list[Span]]:
    """`run(ids, mask) -> logits ndarray`; spans per record, windows merged without duplicates."""
    out = []
    for rec in records:
        if not rec.text:
            out.append([])
            continue
        spans: list[Span] = []
        for w in enc.windows(rec):
            ids = np.array([w["input_ids"]], dtype=np.int64)
            logits = run(ids, np.ones_like(ids))
            for sp in decode_spans(rec.text, w["offsets"], logits[0].argmax(-1).tolist()):
                if not any(sp.start < x.end and x.start < sp.end for x in spans):
                    spans.append(sp)
        out.append(sorted(spans, key=lambda s: s.start))
    return out


def validation_loss(model: torch.nn.Module, items: list[dict[str, Any]], batch: int) -> float:
    total, n = 0.0, 0
    with torch.no_grad():
        for _, ids, mask, labels in batches(items, batch, None):
            total += float(model(input_ids=ids, attention_mask=mask, labels=labels).loss)
            n += 1
    return total / max(1, n)


def train(args: argparse.Namespace) -> dict[str, Any]:
    random.seed(args.seed)
    torch.manual_seed(args.seed)
    rng = random.Random(args.seed)
    repo = MODELS[args.base]
    tok = AutoTokenizer.from_pretrained(repo)
    model = AutoModelForTokenClassification.from_pretrained(
        repo, num_labels=len(LABELS), id2label=dict(enumerate(LABELS)), label2id=LABEL_ID
    )
    enc = Encoder(tok, args.max_len)
    train_recs, val_recs, test_recs = load(args.train), load(args.val), load(args.test)
    # Validation also uses training-pool values: model selection must not see PasteBench names.
    val_aug = [augment(r, random.Random(args.seed + 1 + i)) for i, r in enumerate(val_recs)]
    val_rng = random.Random(args.seed - 1)
    val_aug += [prose_record(val_rng, i) for i in range(args.prose // 5)]
    val_items = [w for r in val_aug for w in enc.windows(r)]

    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.01)
    steps_per_epoch = (sum(len(enc.windows(r)) for r in train_recs) + args.prose) // args.batch + 1
    total = steps_per_epoch * args.epochs
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt, lambda s: min(1.0, (s + 1) / (0.1 * total)) * max(0.0, (total - s) / total)
    )

    def torch_run(ids: np.ndarray, mask: np.ndarray) -> np.ndarray:
        with torch.no_grad():
            out = model(input_ids=torch.from_numpy(ids), attention_mask=torch.from_numpy(mask))
        return out.logits.numpy()

    best: tuple[float, dict[str, torch.Tensor], int] | None = None
    history = []
    for epoch in range(args.epochs):
        model.train()
        prose = [prose_record(rng, i) for i in range(args.prose)]
        items = [
            w for r in [*map(lambda r: augment(r, rng), train_recs), *prose] for w in enc.windows(r)
        ]
        t0, loss_sum, n = time.perf_counter(), 0.0, 0
        for _, ids, mask, labels in batches(items, args.batch, rng):
            out = model(input_ids=ids, attention_mask=mask, labels=labels)
            out.loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            sched.step()
            opt.zero_grad()
            loss_sum += float(out.loss)
            n += 1
        model.eval()
        val = score(val_aug, predict(val_aug, enc, torch_run))
        f1 = sum(val["partial"][t]["f1"] for t in MODEL_TYPES) / len(MODEL_TYPES)
        val_loss = validation_loss(model, val_items, args.batch)
        history.append(
            {
                "epoch": epoch + 1,
                "loss": round(loss_sum / max(1, n), 4),
                "valPartialF1": round(f1, 4),
                "valLoss": round(val_loss, 5),
                "seconds": round(time.perf_counter() - t0, 1),
            }
        )
        print(json.dumps(history[-1]))
        # Lower validation loss wins: F1 on validation saturates and cannot rank epochs.
        if best is None or val_loss < best[0]:
            best = (val_loss, {k: v.clone() for k, v in model.state_dict().items()}, epoch + 1)

    assert best is not None
    model.load_state_dict(best[1])
    model.eval()
    test_torch = score(test_recs, predict(test_recs, enc, torch_run))

    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    sample = tok(["hello world " * 8, "a short one"], padding=True, return_tensors="pt")
    fp32 = out / "model.fp32.onnx"
    torch.onnx.export(
        model,
        tuple(sample[name] for name in INPUT_NAMES),
        str(fp32),
        input_names=INPUT_NAMES,
        output_names=["logits"],
        dynamic_axes={
            **{n: {0: "batch", 1: "sequence"} for n in INPUT_NAMES},
            "logits": {0: "batch", 1: "sequence"},
        },
        opset_version=17,
        dynamo=False,
    )
    int8 = out / "model.int8.onnx"
    quantize_dynamic(str(fp32), str(int8), weight_type=QuantType.QInt8)
    sess = ort.InferenceSession(str(int8), providers=["CPUExecutionProvider"])

    def onnx_run(ids: np.ndarray, mask: np.ndarray) -> np.ndarray:
        return sess.run(
            ["logits"],
            {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)},
        )[0]

    test_int8 = score(test_recs, predict(test_recs, enc, onnx_run))

    vocab = sorted(tok.get_vocab().items(), key=lambda kv: kv[1])
    (out / "vocab.txt").write_text(
        "".join(f"{t}\n" for t, _ in vocab), encoding="utf-8", newline="\n"
    )
    files = ["model.int8.onnx", "model.fp32.onnx", "vocab.txt"]
    manifest = {
        "model": f"ner-v1-{args.base}",
        "source": repo,
        "baseLicense": "apache-2.0",  # licence of the base model; Nearside weights are proprietary
        "trained": True,
        "labels": LABELS,
        "maxLength": args.max_len,
        "data": {
            "train": args.train.name,
            "val": args.val.name,
            "test": args.test.name,
            "note": "Gated, masked PasteBench text; train/val names and addresses "
            "replaced from disjoint pools.",
        },
        "hyper": {
            "epochs": args.epochs,
            "bestEpoch": best[2],
            "lr": args.lr,
            "batch": args.batch,
            "seed": args.seed,
        },
        "history": history,
        "test": {"torch": test_torch, "onnxInt8": test_int8},
        "files": {n: {"bytes": (out / n).stat().st_size, "sha256": sha256(out / n)} for n in files},
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def main() -> None:
    here = Path(__file__).parent
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--train", type=Path, default=here / "data" / "ner-train.jsonl")
    p.add_argument("--val", type=Path, default=here / "data" / "ner-val.jsonl")
    p.add_argument("--test", type=Path, default=here / "data" / "ner-test.jsonl")
    p.add_argument("--base", choices=sorted(MODELS), default="bert-tiny")
    p.add_argument("--out", type=Path, default=here / "artifacts" / "ner-v1")
    p.add_argument("--epochs", type=int, default=8)
    p.add_argument("--lr", type=float, default=5e-4)
    p.add_argument("--batch", type=int, default=32)
    p.add_argument("--max-len", type=int, default=256)
    p.add_argument("--seed", type=int, default=20261017)
    p.add_argument("--prose", type=int, default=1500, help="free-prose records per epoch")
    args = p.parse_args()
    m = train(args)
    t = m["test"]["onnxInt8"]
    print(
        json.dumps(
            {
                "bestEpoch": m["hyper"]["bestEpoch"],
                "testInt8Partial": t["partial"],
                "testInt8Strict": t["strict"],
                "hardNegative": t["hardNegative"],
                "int8Bytes": m["files"]["model.int8.onnx"]["bytes"],
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
