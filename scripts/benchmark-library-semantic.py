"""Compare live lexical search with local embeddings on seeded or automatic candidates."""

import argparse
import hashlib
import json
import os
import re
from collections import Counter, defaultdict
from functools import lru_cache
from heapq import nlargest
from math import isfinite, log1p
from pathlib import Path
from random import Random
from statistics import mean, stdev
from time import perf_counter
from urllib.parse import quote, urlencode
from urllib.request import urlopen


MODEL = "intfloat/multilingual-e5-large-instruct"
DATA = Path(__file__).resolve().parents[1] / "src" / "data"
BASE_URL = "http://localhost:4321/api/hadith-reader.json"
CASES = [
    ("как восполнить уразу", "hadith", ("abudawud/507",), ()),
    ("как восполнить уразу", "tafsir", ("2:184", "2:185"), ("4:92",)),
    ("как восполнить пропущенный пост", "ayah", ("2:184", "2:185"), ()),
    ("как сохранить семью", "topic", ("topic-0414-item-002",), ()),
    ("омовение без воды", "hadith", ("tirmidhi/124",), ("muslim/1807a", "tirmidhi/110")),
    ("как сделать вуду без воды", "ayah", ("4:43", "5:6"), ()),
    ("нужно ли омовение водой если воды нет", "tafsir", ("4:43", "5:6"), ("48:29",)),
    ("что делать если проспал намаз", "hadith", ("bukhari/595", "tirmidhi/177", "muslim/684d"), ()),
    ("что делать если проспал намаз в пути", "hadith", ("abudawud/443", "bukhari/595"), ("bukhari/597",)),
    ("что делать если забыл намаз", "hadith", ("bukhari/597", "tirmidhi/178"), ()),
    ("пророк яхья", "hadith", ("bukhari/3207",), ("bukhari/2191", "tirmidhi/758")),
    ("знак перехода к другой цепочке передачи", "hadith", ("bukhari/1188",), ()),
    ("где коран говорит о сокращении молитвы в дороге", "topic", ("topic-0267-item-034",), ()),
    ("не сохранять семью", "topic", (), ("topic-0414-item-002",)),
]
NARRATION = {"isnad", "matn", "matn_reference"}
COLLECTIONS = ("bukhari", "muslim", "abudawud", "tirmidhi")
QUESTION_WORDS = {"а", "в", "где", "делать", "если", "и", "как", "коран", "ли", "на", "нужно", "о", "что"}
BROAD_LIMIT = 24
RERANK_LIMIT = 12


def data(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def lexical(query, group):
    params = urlencode({"action": "search", "q": query, "group": group})
    with urlopen(f"{BASE_URL}?{params}", timeout=30) as response:
        results = json.load(response)
    if group == "topic":
        return [hit["item_id"] for hit in results["topics"][:5]], {}
    hits = [hit for hit in results["hits"] if hit["kind"] == group][:5]
    if group == "hadith":
        by_key = {f'{hit["collection"]}/{hit["numbers"].split(",")[0]}': hit["id"] for hit in hits}
        return list(by_key), by_key
    return [hit["numbers"] for hit in hits], {}


def chunks(text):
    words = text.split()
    for start in range(0, len(words), 70):
        yield " ".join(words[start:start + 95])
        if start + 95 >= len(words):
            break


def short_corpora():
    ayahs = {f'{row["surah"]}:{row["ayah"]}': row["verse"]
             for row in data("quran-kuliev-ru.json")["quran"]["ru.kuliev"].values()}
    comments = data("tafsir/saadi-reader-ru.json")["verses"]
    topics = {item["id"]: f'{topic["title"]}. {item["description"]}'
              for topic in data("quran-index/index.json")["topics"] for item in topic["items"]}
    return (("ayah", ayahs), ("tafsir", comments), ("topic", topics))


def hadith_passages(key, record):
    russian = record["russian"]
    parts = russian.get("parts") or []
    main = russian["full_text"]
    if any(part["kind"] in {"matn", "matn_reference"} and part["text"].strip() for part in parts):
        main = " ".join(part["text"] for part in parts if part["kind"] in NARRATION)
    for chunk in chunks(main):
        yield "hadith", key, "text", chunk
    notes = [part for part in parts if part["kind"] not in NARRATION] + (russian.get("explanations") or [])
    for note in notes:
        for chunk in chunks(note["text"]):
            yield "hadith", key, "explanation", chunk


def passages(pool, hadith_ids):
    background = Random(20261119)
    for group, corpus in short_corpora():
        eligible = sorted(key for key, text in corpus.items() if 0 < len(text.split()) <= 220 and key not in pool[group])
        pool[group].update(background.sample(eligible, max(0, 12 - len(pool[group]))))
        for key in sorted(pool[group]):
            for chunk in chunks(corpus[key]):
                yield group, key, group, chunk
    for collection in sorted({key.split("/")[0] for key in pool["hadith"]}):
        records = data(f"hadis/{collection}_hutba.json")["records"]
        by_id = {record["id"]: record for record in records}
        for key in sorted(key for key in pool["hadith"] if key.startswith(collection + "/")):
            number = key.split("/", 1)[1]
            record = by_id.get(hadith_ids.get(key))
            if record is None:
                record = next(row for row in records if str(row["hadith_numbers"][0]) == number)
            yield from hadith_passages(key, record)


def corpus_passages():
    for group, corpus in short_corpora():
        for key, text in corpus.items():
            for chunk in chunks(text):
                yield group, key, group, chunk
    for collection in COLLECTIONS:
        variants = Counter()
        for record in data(f"hadis/{collection}_hutba.json")["records"]:
            numbers = {str(number) for number in record["hadith_numbers"]}
            variants.update(numbers)
            primary = str(record["hadith_numbers"][0])
            number = quote(primary, safe="-_.!~*'()")
            variant = variants[primary]
            key = f"{collection}/{number}" if variant == 1 else f"{collection}/{number}-{variant}"
            yield from hadith_passages(key, record)


def bm25_tokenizer():
    from nltk.stem.snowball import RussianStemmer

    stem = lru_cache(maxsize=80000)(RussianStemmer().stem)
    words = re.compile(r"[а-я]+")
    alternatives = {stem("намаз"): stem("молитва"), stem("ураза"): stem("пост")}

    def tokens(text, skip=frozenset()):
        return [alternatives.get(term, term)
                for term in map(stem, (word for word in words.findall(text.lower().replace("ё", "е")) if word not in skip))]

    return tokens


def broad_candidates(baseline):
    tokens = bm25_tokenizer()
    queries = [set(tokens(row["query"], QUESTION_WORDS)) for row in baseline]
    wanted = defaultdict(set)
    for row, query in zip(baseline, queries):
        wanted[row["group"]].update(query)
    lengths = defaultdict(list)
    postings = defaultdict(lambda: defaultdict(list))
    matches = defaultdict(dict)
    document_ids = defaultdict(set)
    for passage in corpus_passages():
        group, key, _, text = passage
        document_ids[group].add(key)
        terms = tokens(text)
        position = len(lengths[group])
        lengths[group].append(len(terms))
        counts = Counter(terms)
        for term in wanted[group] & counts.keys():
            postings[group][term].append((position, counts[term]))
            matches[group][position] = passage

    index = {}
    for row, query in zip(baseline, queries):
        group = row["group"]
        size = len(lengths[group])
        average = sum(lengths[group]) / size
        scores = defaultdict(float)
        for term in sorted(query):
            found = postings[group][term]
            weight = log1p((size - len(found) + 0.5) / (len(found) + 0.5))
            for position, count in found:
                norm = 1.2 * (0.25 + 0.75 * lengths[group][position] / average)
                scores[position] += weight * count * 2.2 / (count + norm)
        best = {}
        for position, score in scores.items():
            document = matches[group][position][1]
            if document not in best or score > best[document][1]:
                best[document] = (position, score)
        chosen = nlargest(BROAD_LIMIT, best.values(), key=lambda item: (item[1], -item[0]))
        row["candidate_keys"] = [matches[group][position][1] for position, _ in chosen]
        row["bm25"] = row["candidate_keys"][:5]
        # Labels are consulted only after candidate selection, to diagnose truncation.
        row["bm25_expected_ranks"] = {}
        for key in row["expected"]:
            if key in best:
                position, score = best[key]
                row["bm25_expected_ranks"][key] = 1 + sum(
                    (other_score, -other_position) > (score, -position)
                    for other_position, other_score in best.values()
                )
        row["passage_indices"] = []
        for position, _ in chosen:
            passage = matches[group][position]
            row["passage_indices"].append(index.setdefault(passage, len(index)))
    return list(index), {
        "corpus_documents": {group: len(keys) for group, keys in document_ids.items()},
        "corpus_passages": {group: len(items) for group, items in lengths.items()},
        "candidates_per_check": BROAD_LIMIT,
    }


def rank_passages(index, candidates, scores):
    order = sorted(candidates, key=lambda i: -float(scores[i]))
    return first_documents(index, order)


def first_documents(index, order):
    top = {}
    for i in order:
        _, key, field, text = index[i]
        if key not in top:
            top[key] = {"key": key, "field": field, "excerpt": text[:220]}
        if len(top) == 5:
            break
    return list(top.values())


def sparse_vectors(index):
    from scipy.sparse import csr_matrix

    tokens = bm25_tokenizer()
    counts = [Counter(tokens(row[3])) for row in index]
    groups = defaultdict(list)
    for position, (group, _, _, _) in enumerate(index):
        groups[group].append(position)
    models = {}
    for group, positions in groups.items():
        size = len(positions)
        average = mean(sum(counts[position].values()) for position in positions)
        frequency = Counter(word for position in positions for word in counts[position])
        vocabulary = {word: column for column, word in enumerate(frequency)}
        indices, weights, offsets = [], [], [0]
        for position in positions:
            terms = counts[position]
            normalizer = 1.2 * (0.25 + 0.75 * sum(terms.values()) / average)
            for word, count in terms.items():
                idf = log1p((size - frequency[word] + 0.5) / (frequency[word] + 0.5))
                indices.append(vocabulary[word])
                weights.append(idf * count * 2.2 / (count + normalizer))
            offsets.append(len(indices))
        models[group] = (positions, vocabulary, csr_matrix((weights, indices, offsets), shape=(size, len(vocabulary))))
    return tokens, models


def fuse(rankings, method):
    scores = defaultdict(float)
    for ranked in rankings:
        if not ranked:
            continue
        if method == "dbsf":
            values = [score for _, score in ranked]
            center = mean(values)
            spread = stdev(values) if len(values) > 1 else 0
        for rank, (index, score) in enumerate(ranked):
            if method == "rrf":
                scores[index] += 1 / (2 + rank)
            else:
                scores[index] += 0.5 + (score - center) / (6 * spread) if spread else 0.5
    return sorted(scores, key=lambda index: (-scores[index], index))


def cross_encoder(path):
    import onnxruntime as ort
    from transformers import AutoTokenizer

    tokenizer = AutoTokenizer.from_pretrained(str(path), local_files_only=True)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    session = ort.InferenceSession(str(path / "onnx" / "model_quint8_avx2.onnx"),
                                   sess_options=options, providers=["CPUExecutionProvider"])
    inputs = {node.name for node in session.get_inputs()}

    def score(query, documents):
        scores = []
        for start in range(0, len(documents), 8):
            batch = documents[start:start + 8]
            encoded = tokenizer([query] * len(batch), batch, padding=True, truncation=True,
                                max_length=192, return_tensors="np")
            scores.extend(session.run(None, {name: encoded[name] for name in inputs})[0].reshape(-1).tolist())
        if len(scores) != len(documents) or not all(map(isfinite, scores)):
            raise ValueError("Expected one finite cross-encoder score per query and passage")
        return scores

    return score


def rank_hybrid(index, rows, vectors, queries, rerank):
    tokens, models = sparse_vectors(index)
    rerank_seconds = 0
    rerank_pairs = 0
    for row, query_vector in zip(rows, queries):
        positions, vocabulary, matrix = models[row["group"]]
        columns = sorted({vocabulary[word] for word in tokens(row["query"], QUESTION_WORDS) if word in vocabulary})
        sparse_scores = matrix[:, columns].sum(axis=1).A1
        dense_scores = vectors[positions] @ query_vector
        sparse = nlargest(BROAD_LIMIT, ((position, float(score)) for position, score in zip(positions, sparse_scores)
                                      if score > 0), key=lambda item: (item[1], -item[0]))
        dense = nlargest(BROAD_LIMIT, zip(positions, map(float, dense_scores)), key=lambda item: (item[1], -item[0]))
        row["pool_bm25"] = first_documents(index, (position for position, _ in sparse))
        row["pool_e5"] = first_documents(index, (position for position, _ in dense))
        fused = {method: fuse((sparse, dense), method) for method in ("rrf", "dbsf")}
        for method, order in fused.items():
            row[method] = first_documents(index, order)
        if rerank:
            shortlist = sorted({position for order in fused.values() for position in order[:RERANK_LIMIT]})
            started = perf_counter()
            scores = dict(zip(shortlist, rerank(row["query"], [index[position][3] for position in shortlist])))
            rerank_seconds += perf_counter() - started
            rerank_pairs += len(shortlist)
            for method, order in fused.items():
                row[f"{method}_cross"] = first_documents(index, sorted(order[:RERANK_LIMIT], key=lambda position: -scores[position]))
    return rerank_seconds, rerank_pairs


def encode_index(args, index, snapshot):
    import numpy as np
    import torch
    from sentence_transformers import SentenceTransformer

    instruction = "Instruct: Given a search query, retrieve relevant passages that answer the query\nQuery: " if args.model_id == MODEL else ""
    texts = [text for _, _, _, text in index]
    questions = [instruction + row[0] for row in CASES]
    key = hashlib.sha256(json.dumps([str(snapshot), args.model_id, 192, texts, questions],
                                  ensure_ascii=False).encode("utf-8")).hexdigest()
    cache = args.vector_cache
    if cache and cache.is_file():
        with np.load(cache, allow_pickle=False) as saved:
            if str(saved["key"]) == key:
                return saved["vectors"], saved["queries"], float(saved["seconds"]), True
    torch.set_num_threads(6 if args.model_id == MODEL else 2)
    model = SentenceTransformer(str(snapshot), device="cpu", local_files_only=True)
    model.max_seq_length = 192
    started = perf_counter()
    vectors = model.encode(texts, batch_size=8, normalize_embeddings=True, show_progress_bar=True)
    seconds = perf_counter() - started
    queries = model.encode(questions, normalize_embeddings=True)
    if cache:
        with cache.open("wb") as output:
            np.savez(output, key=key, vectors=vectors, queries=queries, seconds=seconds)
    return vectors, queries, seconds, False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lexical-only", action="store_true")
    parser.add_argument("--broad", action="store_true", help="Select candidates with BM25 over the local library")
    parser.add_argument("--hybrid", action="store_true", help="Compare independent BM25 and E5 signals, RRF and DBSF on the broad pool")
    parser.add_argument("--reranker-path", type=Path, help="Local mMARCO MiniLM snapshot with the AVX2 ONNX model")
    parser.add_argument("--vector-cache", type=Path, help="Optional local cache for the benchmark's computed embeddings")
    parser.add_argument("--model-path", type=Path, help="Use an existing local Sentence Transformers model directory")
    parser.add_argument("--model-id", default=MODEL, choices=[MODEL, "cointegrated/rubert-tiny2"])
    args = parser.parse_args()
    args.broad = args.broad or args.hybrid
    if args.reranker_path and not args.hybrid:
        parser.error("--reranker-path requires --hybrid")
    pool = defaultdict(set)
    hadith_ids = {}
    baseline = []
    for query, group, expected, distractors in CASES:
        keys, ids = lexical(query, group)
        hadith_ids.update(ids)
        baseline.append({"query": query, "group": group, "expected": expected,
                         "distractors": distractors, "lexical": keys})
        if not args.broad:
            pool[group].update([*keys, *expected, *distractors])
    if args.broad:
        index, coverage = broad_candidates(baseline)
    else:
        index = list(passages(pool, hadith_ids))
        coverage = {}
    indexed_documents = defaultdict(set)
    for group, key, _, _ in index:
        indexed_documents[group].add(key)
    print(f"Selected {sum(map(len, indexed_documents.values()))} documents, {len(index)} passages", flush=True)
    output = {"documents": {group: len(keys) for group, keys in indexed_documents.items()},
              "passages": len(index), "results": baseline, **coverage}
    if args.lexical_only:
        for row in baseline:
            row.pop("passage_indices", None)
        print(json.dumps(output, ensure_ascii=False))
        return

    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    from huggingface_hub import snapshot_download
    snapshot = args.model_path or snapshot_download(args.model_id, local_files_only=True)
    vectors, queries, indexing_seconds, cached = encode_index(args, index, snapshot)
    for result, query in zip(baseline, queries):
        candidates = result.pop("passage_indices") if args.broad else (i for i, row in enumerate(index) if row[0] == result["group"])
        result["semantic"] = rank_passages(index, candidates, vectors @ query)
    if args.hybrid:
        rerank = cross_encoder(args.reranker_path) if args.reranker_path else None
        started = perf_counter()
        rerank_seconds, rerank_pairs = rank_hybrid(index, baseline, vectors, queries, rerank)
        output.update(hybrid_seconds=round(perf_counter() - started, 2), rrf_k=2, rerank_limit=RERANK_LIMIT)
        if rerank:
            output.update(reranker_revision=args.reranker_path.name,
                          rerank_seconds=round(rerank_seconds, 2), rerank_pairs=rerank_pairs)
    output.update(model=args.model_id, revision=Path(snapshot).name,
                  indexing_seconds=round(indexing_seconds, 1), cached_embeddings=cached)
    print(json.dumps(output, ensure_ascii=False))


if __name__ == "__main__":
    main()
