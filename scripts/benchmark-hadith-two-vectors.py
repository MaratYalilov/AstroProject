"""Build and evaluate a standalone BM25 and E5 index from complete Bukhari books."""

import argparse
import hashlib
import json
import os
import re
from collections import Counter, defaultdict
from functools import lru_cache
from math import log1p
from pathlib import Path
from statistics import mean, stdev
from time import perf_counter

SOURCE = Path(__file__).resolve().parents[1] / "src/data/hadis/bukhari_hutba.json"
MODEL = "intfloat/multilingual-e5-large-instruct"
BOOKS = (4, 7, 9, 30)
WINDOW = 120
OVERLAP = 24
MAX_SEQUENCE = 128
TOP_CHUNKS = 30
K1 = 1.2
B = 0.75
RRF_K = 60
QUERY_PREFIX = "Instruct: Given a search query, retrieve relevant passages that answer the query\nQuery: "
HEADING_WEIGHTS = {"book": 0.10, "chapter": 0.25}

# The entire books are indexed. These labels are used only to evaluate the rankings.
CASES = (
    ("Сколько раз мыть сосуд, из которого пила собака?", "form", (172,), (173,)),
    ("Показалось, что нарушил чистоту. Нужно ли прервать молитву?", "paraphrase", (137,), ()),
    ("Где описано, как в дороге протёрли кожаные носки при омовении?", "form", (182,), (202,)),
    ("Потерянное украшение Аиши и первое очищение песком", "paraphrase", (334, 336), ()),
    ("Какие части тела нужно обтереть пылью при очищении?", "paraphrase", (337, 338, 339, 341, 343), ()),
    ("В сильный зной подождать, пока спадёт жара, и только потом молиться", "paraphrase", (533,), (583,)),
    ("Успел прочитать один ракаат до того, как встало солнце", "paraphrase", (556, 579), ()),
    ("Как быть с молитвой, пропущенной по забывчивости?", "paraphrase", (597,), ()),
    ("Ночью облака закрыли молодой месяц. Как считать начало поста?", "paraphrase", (1907, 1909), ()),
    ("После какого призыва на молитву уже прекращают есть перед постом?", "paraphrase", (1918,), ()),
    ("Поел, забыв, что держу пост. Продолжать ли его?", "paraphrase", (1933,), (1959,)),
    ("Пост в пятницу без поста днём раньше и днём позже", "form", (1985, 1986), ()),
    ("Что произошло, когда разговелись в облачный день, а затем показалось солнце?", "form", (1959,), ()),
    ("Через какие ворота рая войдут соблюдавшие уразу?", "paraphrase", (1896, 1897), ()),
)

HEADING_CHECKS = (
    ("Какую награду обещано за молитву в два ракаата после малого омовения?", "new", (159, 164), ()),
    ("Где при омовении протёрли голову от лба до затылка и обратно?", "new", (185, 186), ()),
    ("Где Пророк сначала обтёр лицо и руки пылью о стену, а затем ответил на приветствие?", "new", (337,), ()),
    ("Перед какой молитвой Пророк не любил спать и после неё вести беседы?", "new", (568,), (569,)),
    ("В какие два промежутка после утренней и послеполуденной молитвы не совершали дополнительных молитв?", "new", (581, 586, 588), ()),
    ("Что Аиша передала о поцелуях Пророка во время поста?", "new", (1927, 1928), ()),
    ("Что сказано о том, чтобы не откладывать разговение?", "new", (1957,), ()),
)


def split_passage(text, tokenizer):
    offsets = tokenizer(text, add_special_tokens=False, return_offsets_mapping=True,
                        truncation=False, verbose=False)["offset_mapping"]
    for start in range(0, len(offsets), WINDOW - OVERLAP):
        stop = min(start + WINDOW, len(offsets))
        left = offsets[start][0]
        right = offsets[stop - 1][1]
        chunk = text[left:right].strip()
        if chunk:
            yield start, stop, chunk
        if stop == len(offsets):
            break


def make_points(records, tokenizer):
    points = []
    for record in records:
        body = " ".join(record["russian"]["full_text"].split())
        for start, stop, chunk in split_passage(body, tokenizer):
            points.append({
                "point_id": f'{record["id"]}:translation:{start}',
                "record_id": record["id"],
                "number": record["hadith_numbers"][0],
                "book_id": record["book_id"],
                "field": "translation",
                "token_range": [start, stop],
                "text": chunk,
            })
    return points


def russian_tokens():
    from nltk.stem.snowball import RussianStemmer

    stem = lru_cache(maxsize=50000)(RussianStemmer().stem)
    words = re.compile(r"[^\W_]+", re.UNICODE)

    def tokenize(text):
        return [stem(word) for word in words.findall(text.casefold().replace("ё", "е"))]

    return tokenize


def make_sparse(points, tokenize):
    from scipy.sparse import csr_matrix

    terms = [Counter(tokenize(point["text"])) for point in points]
    frequency = Counter(word for counts in terms for word in counts)
    vocabulary = {word: column for column, word in enumerate(sorted(frequency))}
    size = len(terms)
    avg_length = mean(sum(counts.values()) for counts in terms)
    values, columns, offsets = [], [], [0]
    for counts in terms:
        normalizer = K1 * (1 - B + B * sum(counts.values()) / avg_length)
        for word, count in counts.items():
            idf = log1p((size - frequency[word] + 0.5) / (frequency[word] + 0.5))
            columns.append(vocabulary[word])
            values.append(idf * count * (K1 + 1) / (count + normalizer))
        offsets.append(len(values))
    return csr_matrix((values, columns, offsets), shape=(size, len(vocabulary))), vocabulary


def top_chunks(scores, positive_only=False, limit=TOP_CHUNKS):
    candidates = [(i, float(score)) for i, score in enumerate(scores)
                  if not positive_only or score > 0]
    return sorted(candidates, key=lambda match: (-match[1], match[0]))[:limit]


def fuse(channels, method):
    fused = defaultdict(float)
    for channel in channels:
        if not channel:
            continue
        if method == "dbsf":
            scores = [score for _, score in channel]
            center = mean(scores)
            spread = stdev(scores) if len(scores) > 1 else 0
        for rank, (point, score) in enumerate(channel, start=1):
            if method == "rrf":
                fused[point] += 1 / (RRF_K + rank)
            else:
                fused[point] += (0.5 + (score - center) / (6 * spread)) if spread else 0.5
    return sorted(fused.items(), key=lambda match: (-match[1], match[0]))


def top_documents(points, ranked):
    seen, results = set(), []
    for position, score in ranked:
        point = points[position]
        record = point["record_id"]
        if record in seen:
            continue
        seen.add(record)
        results.append({"number": point["number"], "record_id": record, "point_id": point["point_id"],
                        "field": point["field"], "score": score, "excerpt": point["text"][:360]})
        if len(results) == 5:
            break
    return results


def rank_channels(bm25, e5):
    return {"bm25": bm25, "e5": e5, "rrf": fuse((bm25, e5), "rrf"),
            "dbsf": fuse((bm25, e5), "dbsf")}


def sparse_scores(matrix, vocabulary, words):
    columns = sorted({vocabulary[word] for word in words if word in vocabulary})
    return matrix[:, columns].sum(axis=1).A1


def evaluate(points, sparse, vocabulary, dense, model, tokenize, cases):
    queries = model.encode([QUERY_PREFIX + case[0] for case in cases], normalize_embeddings=True)
    results = []
    for (query, kind, expected, distractors), query_vector in zip(cases, queries):
        bm25 = top_chunks(sparse_scores(sparse, vocabulary, tokenize(query)), positive_only=True)
        e5 = top_chunks(dense @ query_vector)
        rankings = rank_channels(bm25, e5)
        results.append({"query": query, "kind": kind, "expected": expected,
                        "distractors": distractors,
                        **{method: top_documents(points, ranking) for method, ranking in rankings.items()}})
    return results


def save_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def load_model(model_path, *, dtype=None):
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    import torch
    from huggingface_hub import snapshot_download
    from sentence_transformers import SentenceTransformer

    torch.set_num_threads(min(4, os.cpu_count() or 1))
    snapshot = model_path or snapshot_download(MODEL, local_files_only=True)
    model_kwargs = {"dtype": dtype} if dtype is not None else {}
    model = SentenceTransformer(str(snapshot), local_files_only=True, device="cpu", model_kwargs=model_kwargs)
    model.max_seq_length = MAX_SEQUENCE
    return model, snapshot


def unit_range(scores):
    low = scores.min()
    width = scores.max() - low
    return (scores - low) / width if width else scores * 0


def compare_headings(args, raw, corpus):
    import numpy as np
    from scipy.sparse import load_npz

    base = args.compare_headings
    manifest = read_json(base / "manifest.json")
    if manifest["source_sha256"] != hashlib.sha256(raw).hexdigest():
        raise ValueError("Source collection differs from the indexed snapshot")
    if manifest["max_sequence"] != MAX_SEQUENCE or manifest["top_chunks_per_channel"] != TOP_CHUNKS or manifest["rrf_k"] != RRF_K:
        raise ValueError("Index configuration differs from the current benchmark")
    points = [json.loads(line) for line in (base / "points.jsonl").read_text(encoding="utf-8").splitlines()]
    sparse = load_npz(base / "bm25.npz")
    dense = np.load(base / "e5.npy", allow_pickle=False)
    vocabulary = read_json(base / "bm25-vocabulary.json")
    if dense.shape[0] != len(points) or sparse.shape != (len(points), len(vocabulary)):
        raise ValueError("Stored matrices and points are misaligned")
    model, snapshot = load_model(args.model_path)
    if Path(snapshot).name != manifest["e5"]["revision"]:
        raise ValueError("Heading and body embeddings must use the same E5 revision")
    records = {record["id"]: record for record in corpus["records"]}
    headings = {
        "book": {row["id"]: row["title_ru"] for row in corpus["books"] if row.get("title_ru")},
        "chapter": {row["id"]: row["title_ru"] for row in corpus["chapters"] if row.get("title_ru")},
    }
    tokenize = russian_tokens()
    field_models = {}
    for field, titles in headings.items():
        keys = [records[point["record_id"]].get(f"{field}_id") for point in points]
        used = list(dict.fromkeys(key for key in keys if key in titles))
        title_texts = [" ".join(titles[key].split()) for key in used]
        title_indices = {key: index for index, key in enumerate(used)}
        present = np.array([key in title_indices for key in keys])
        locations = [title_indices[key] for key in keys if key in title_indices]
        title_sparse, title_vocab = make_sparse([{"text": text} for text in title_texts], tokenize)
        title_dense = model.encode(title_texts, batch_size=24, normalize_embeddings=True)
        field_models[field] = (present, locations, title_sparse, title_vocab, title_dense)
        print(f"{field}: {len(used)} source titles, {int(present.sum())}/{len(points)} passages", flush=True)

    numbers = {point["number"] for point in points}
    cases = [case for case in (*CASES, *HEADING_CHECKS) if set(case[2]) <= numbers]
    queries = model.encode([QUERY_PREFIX + case[0] for case in cases], normalize_embeddings=True)
    results = []
    for (query, kind, expected, distractors), query_vector in zip(cases, queries):
        words = tokenize(query)
        text_scores = (sparse_scores(sparse, vocabulary, words), dense @ query_vector)
        signals = {}
        for field, (present, locations, title_sparse, title_vocab, title_dense) in field_models.items():
            scores = (sparse_scores(title_sparse, title_vocab, words), title_dense @ query_vector)
            mapped = []
            for signal in scores:
                by_point = np.zeros(len(points))
                by_point[present] = unit_range(signal)[locations]
                mapped.append(by_point * HEADING_WEIGHTS[field])
            signals[field] = mapped

        variants = {}
        for label, fields in (("text", ()), ("book", ("book",)), ("chapter", ("chapter",)),
                              ("both", ("book", "chapter"))):
            scores = [unit_range(signal) + sum(signals[field][channel] for field in fields)
                      if fields else signal for channel, signal in enumerate(text_scores)]
            bm25 = top_chunks(scores[0], positive_only=True, limit=None)
            e5 = top_chunks(scores[1], limit=None)
            channels = rank_channels(bm25[:TOP_CHUNKS], e5[:TOP_CHUNKS])
            ranks = {}
            for channel, ordered in (("bm25", bm25), ("e5", e5)):
                ranks[channel] = {str(number): next((rank for rank, (position, _) in enumerate(ordered, 1)
                                                      if points[position]["number"] == number), None)
                                  for number in expected}
            variants[label] = {"candidate_ranks": ranks,
                               **{method: top_documents(points, ranked) for method, ranked in channels.items()}}
        results.append({"query": query, "kind": kind, "expected": expected,
                        "distractors": distractors, "variants": variants})

    args.output.mkdir(parents=True)
    save_json(args.output / "results.json", results)
    save_json(args.output / "manifest.json", {
        "base_index": str(base.resolve()), "source_sha256": manifest["source_sha256"],
        "points": len(points), "checks": len(results), "weights": {"text": 1, **HEADING_WEIGHTS},
        "source_titles": {field: arrays[2].shape[0] for field, arrays in field_models.items()},
        "missing_title_points": {field: int((~arrays[0]).sum()) for field, arrays in field_models.items()},
        "e5_revision": Path(snapshot).name, "top_chunks_per_channel": TOP_CHUNKS, "rrf_k": RRF_K,
    })
    print(args.output.resolve())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="New directory for index and results")
    parser.add_argument("--model-path", type=Path, help="Existing local E5 snapshot")
    parser.add_argument("--book", type=int, action="append", help="Book ID, repeat to choose complete books")
    parser.add_argument("--compare-headings", type=Path, help="Compare original titles on a previously saved body index")
    args = parser.parse_args()
    if args.output.exists():
        parser.error("--output must be a new directory")
    raw = SOURCE.read_bytes()
    corpus = json.loads(raw)
    if args.compare_headings:
        if args.book:
            parser.error("--compare-headings uses the books of the saved index")
        compare_headings(args, raw, corpus)
        return
    book_ids = set(args.book or BOOKS)
    books = {book["id"]: book["title_ru"] for book in corpus["books"] if book["id"] in book_ids}
    if books.keys() != book_ids:
        parser.error("Unknown book ID")
    records = [record for record in corpus["records"] if record["book_id"] in book_ids]
    numbers = {record["hadith_numbers"][0] for record in records}
    cases = [case for case in CASES if set(case[2]) <= numbers]

    import numpy as np
    from scipy.sparse import save_npz

    model, snapshot = load_model(args.model_path)
    points = make_points(records, model.tokenizer)
    assert points and len({point["point_id"] for point in points}) == len(points)
    indexed_records = {point["record_id"] for point in points}
    assert indexed_records == {record["id"] for record in records}
    print(f"Selected {len(books)} complete books, {len(records)} records, {len(points)} points, {len(cases)} checks", flush=True)
    tokenize = russian_tokens()
    sparse, vocabulary = make_sparse(points, tokenize)
    texts = [point["text"] for point in points]
    lengths = model.tokenizer(texts, truncation=False, verbose=False, return_length=True)["length"]
    if max(lengths) > MAX_SEQUENCE:
        raise ValueError(f"Retokenized chunk exceeds {MAX_SEQUENCE} tokens: {max(lengths)}")
    started = perf_counter()
    dense = model.encode(texts, batch_size=12, normalize_embeddings=True, show_progress_bar=True)
    embedding_seconds = perf_counter() - started
    assert dense.shape == (len(points), 1024) and sparse.shape[0] == len(points)
    assert np.isfinite(dense).all() and np.allclose(np.linalg.norm(dense, axis=1), 1, atol=1e-5)
    results = evaluate(points, sparse, vocabulary, dense, model, tokenize, cases) if cases else []

    args.output.mkdir(parents=True)
    with (args.output / "points.jsonl").open("w", encoding="utf-8") as output:
        for point in points:
            output.write(json.dumps(point, ensure_ascii=False) + "\n")
    save_npz(args.output / "bm25.npz", sparse)
    save_json(args.output / "bm25-vocabulary.json", vocabulary)
    np.save(args.output / "e5.npy", dense)
    save_json(args.output / "results.json", results)
    save_json(args.output / "manifest.json", {
        "collection": corpus["collection"], "source": str(SOURCE),
        "source_sha256": hashlib.sha256(raw).hexdigest(), "books": books,
        "records": len(records), "points": len(points), "fields": dict(Counter(point["field"] for point in points)),
        "window": WINDOW, "overlap": OVERLAP, "max_sequence": MAX_SEQUENCE,
        "longest_retokenized_point": max(lengths), "bm25": {"k1": K1, "b": B, "dimensions": sparse.shape[1]},
        "e5": {"model": MODEL, "revision": Path(snapshot).name, "dimension": dense.shape[1]},
        "top_chunks_per_channel": TOP_CHUNKS, "rrf_k": RRF_K, "checks": len(results),
        "embedding_seconds": round(embedding_seconds, 1),
    })
    print(args.output.resolve())


if __name__ == "__main__":
    main()
