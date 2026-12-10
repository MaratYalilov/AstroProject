"""Extend the Tirmidhi pilot by four books and compare catalog coverage."""

import argparse
import hashlib
import os
import runpy
from pathlib import Path
from time import perf_counter

import numpy as np


RERANK = runpy.run_path(str(Path(__file__).with_name("benchmark-tirmidhi-matn-rerank.py")))
MATN, PILOT, TOOLS = RERANK["MATN"], RERANK["PILOT"], RERANK["TOOLS"]
ADDED_BOOKS = (4, 5, 6, 7)
MATN_WEIGHT = 0.03

# Fresh questions, expected sources, and checked near matches with a different condition.
HOLDOUT = (
    ("Кто пришёл к пятничной молитве в первый час, с каким жертвоприношением сравнили его награду?", (499,), ()),
    ("Как разделял Пророк две части пятничной проповеди, оставаясь на минбаре?", (506,), (531,)),
    ("Можно ли сказать соседу «помолчи и послушай», пока имам произносит пятничную проповедь?", (512,), ()),
    ("При ком появился дополнительный призыв к пятничной молитве в аз-Зауре?", (516,), (199,)),
    ("Что советовали тому, кого клонит в сон во время пятничной молитвы?", (526,), ()),
    ("Что делали первым в оба праздника - произносили проповедь или совершали молитву?", (531,), (506,)),
    ("Созывали ли людей азаном и икамой на молитву в оба праздника?", (532,), (516,)),
    ("Ибн Аббас видел, молился ли Пророк дополнительно до и после двух ракаатов на Ураза-байрам?", (537, 538), ()),
    ("Возвращался ли Пророк с праздничной молитвы той же дорогой, по которой шёл туда?", (541,), (530,)),
    ("Когда Пророк ел относительно праздничной молитвы в день разговения и в день жертвоприношения?", (542,), ()),
    ("В походе на Табук как объединяли две дневные молитвы, когда выезжали до зенита?", (553,), (544, 555)),
    ("В какой передаче при затмении описаны три поясных поклона в одном ракаате?", (560,), (561,)),
    ("Что подстилали под себя для земного поклона, когда земля в полдень была горячей?", (584,), (157, 158)),
    ("За какие действия от утренней молитвы до восхода и после него упомянута награда как за хадж и умру?", (586,), (585,)),
    ("С какой стороны Пророк обычно начинал, когда омывался, причёсывался и обувался?", (608,), ()),
    ("Что Му‘азу велели учитывать при выборе имущества людей для сбора закята в Йемене?", (625,), ()),
    ("С какой доли урожая берут закят, если поливали дождём, и как меняется доля при искусственном поливе?", (639, 640), ()),
    ("Что велено делать опекуну с имуществом сироты, чтобы закят не исчерпал его?", (641,), ()),
    ("Почему милостыня бедному родственнику считается двумя делами?", (658,), ()),
    ("Позволили ли аль-Аббасу внести закят заранее, до наступления срока?", (678, 679), (631, 632)),
)


def encode_new(output, model, snapshot, texts, *, cache_only=False):
    signature = f"{Path(snapshot).name}:512:" + "\0".join(texts)
    fingerprint = hashlib.sha256(signature.encode()).hexdigest()
    cache = output / "added-embeddings.npz"
    if cache.exists():
        with np.load(cache, allow_pickle=False) as saved:
            if saved["fingerprint"].item() == fingerprint:
                return saved["vectors"], float(saved["seconds"].item()), fingerprint
    if cache_only:
        raise ValueError(f"No embeddings matching the added books in {cache}")
    print(f"Encoding {len(texts)} new and distinct texts", flush=True)
    model.max_seq_length = MATN["FULL_LIMIT"]
    start = perf_counter()
    vectors = model.encode(texts, normalize_embeddings=True, batch_size=12, show_progress_bar=True)
    seconds = round(perf_counter() - start, 1)
    model.max_seq_length = TOOLS["MAX_SEQUENCE"]
    temporary = cache.with_suffix(".partial.npz")
    np.savez(temporary, fingerprint=fingerprint, vectors=vectors, seconds=seconds)
    os.replace(temporary, cache)
    return vectors, seconds, fingerprint


def make_indexes(pilot_path, output, model, snapshot, *, cache_only=False):
    old_records, old_points, old_titles, old_vectors = PILOT["encode_corpus"](pilot_path, model, snapshot, cache_only=True)
    old_dense = old_vectors[:len(old_points)]
    old_title_vectors = dict(zip(old_titles, old_vectors[len(old_points):], strict=True))
    _, _, old_chunks, old_full = MATN["make_representations"](old_records, old_points, old_vectors, model.tokenizer)
    _, old_matn, _ = MATN["encode_matn"](model, snapshot, pilot_path, old_chunks, old_full, cache_only=True)

    new_records = PILOT["node"](PILOT["NODE_CORPUS"], ADDED_BOOKS)
    new_points = PILOT["make_points"](new_records, model.tokenizer)
    title_names = sorted({point[key] for point in new_points for key in ("book", "chapter")} - {""} - old_title_vectors.keys())
    added_ids = {record["id"] for record in new_records}
    source = TOOLS["read_json"](PILOT["SOURCE"])
    new_matn = {}
    oversize = []
    for record in source["records"]:
        if record["id"] not in added_ids or (matn := MATN["matn_for"](record)) is None:
            continue
        if len(model.tokenizer(matn[0], verbose=False)["input_ids"]) > MATN["FULL_LIMIT"]:
            oversize.append(record["hadith_numbers"][0])
            continue
        new_matn[record["id"]] = matn[0]

    reused = {point["text"]: vector for point, vector in zip(old_points, old_dense, strict=True)}
    reused.update(old_title_vectors)
    reused.update((point["text"], vector) for point, vector in zip(old_full, old_matn, strict=True))
    texts = list(dict.fromkeys([point["text"] for point in new_points] + title_names + list(new_matn.values())))
    missing = [text for text in texts if text not in reused]
    print(f"Adding {len(new_records)} records, {len(new_points)} passages, {len(title_names)} titles and {len(new_matn)} full matns", flush=True)
    delta, seconds, fingerprint = encode_new(output, model, snapshot, missing, cache_only=cache_only)
    assert delta.shape == (len(missing), old_dense.shape[1])
    assert np.isfinite(delta).all() and np.allclose(np.linalg.norm(delta, axis=1), 1.0, atol=1e-5)
    lookup = reused | dict(zip(missing, delta, strict=True))
    old_matn_vectors = {point["id"]: vector for point, vector in zip(old_full, old_matn, strict=True)}
    expanded = {"records": old_records + new_records, "points": old_points + new_points,
                "dense": np.vstack((old_dense, np.stack([lookup[point["text"]] for point in new_points]))),
                "titles": old_title_vectors | {title: lookup[title] for title in title_names},
                "matn": old_matn_vectors | {record_id: lookup[text] for record_id, text in new_matn.items()}}
    original = {"records": old_records, "points": old_points, "dense": old_dense, "titles": old_title_vectors,
                "matn": old_matn_vectors}
    metadata = {"model_revision": Path(snapshot).name, "source_sha256": hashlib.sha256(PILOT["SOURCE"].read_bytes()).hexdigest(),
                "books": sorted((*PILOT["BOOKS"], *ADDED_BOOKS)), "added_books": ADDED_BOOKS,
                "records": len(expanded["records"]), "points": len(expanded["points"]), "matn": len(expanded["matn"]),
                "added_records": len(new_records), "added_fragments": len(new_points), "added_titles": len(title_names),
                "added_matn": len(new_matn), "oversize_matn": oversize, "reused_old_fragments": len(old_points),
                "reused_added_texts": len(texts) - len(missing), "encoded_texts": len(missing), "added_vector_fingerprint": fingerprint}
    return original, expanded, metadata, seconds


def make_cases(pilot_path, old, new):
    old_hrefs = {row["href"] for row in old["records"]}
    added_hrefs = {row["href"] for row in new["records"]} - old_hrefs
    first_pilot = TOOLS["read_json"](pilot_path / "supplemental.json")["cases"]
    previous = [{"query": row["query"], "expected": [row["outside_source"]["href"]], "distractors": []}
                for row in first_pilot if row.get("outside_source", {}).get("href") in added_hrefs]
    assert len(previous) == 5

    def href(number):
        return f"/library/tirmidhi/{number}"

    fresh = [{"query": query, "expected": [href(n) for n in targets], "distractors": [href(n) for n in distractors]}
             for query, targets, distractors in HOLDOUT]
    prior_rerank = TOOLS["read_json"](pilot_path / "matn-rerank.json")["cases"]
    controls = [{key: row[key] for key in ("query", "expected", "distractors")} for row in prior_rerank["holdout"]]
    boundary = [{key: row[key] for key in ("query", "expected", "distractors", "outside_source")} for row in prior_rerank["outside"]]
    assert all(set(row["expected"]) <= added_hrefs for row in previous + fresh)
    assert all(set(row["expected"]) <= old_hrefs for row in controls)
    assert all(row["outside_source"] not in old_hrefs | added_hrefs for row in boundary)
    known = {row["query"] for row in first_pilot} | {row["query"] for row in controls}
    assert not {row["query"] for row in fresh} & known
    return {"previous_gaps": previous, "new_questions": fresh, "previous_books": controls, "outside_expanded": boundary}


def corpus_rankings(corpus, sparse, tokens, queries, rows):
    points = corpus["points"]
    bm25, vocabulary = sparse
    title_index = PILOT["build_title_indexes"](points, corpus["titles"], tokens)
    doc_ids = {row["id"]: index for index, row in enumerate(corpus["records"])}
    matn = np.full((len(doc_ids), corpus["dense"].shape[1]), np.nan, dtype=np.float32)
    for record_id, vector in corpus["matn"].items():
        matn[doc_ids[record_id]] = vector
    for row, vector in zip(rows, queries, strict=True):
        words = tokens(row["query"])
        lexical = TOOLS["sparse_scores"](bm25, vocabulary, words)
        ranks = PILOT["compare_titles"](lexical, corpus["dense"] @ vector, title_index, words, vector)
        candidates = RERANK["document_candidates"](points, ranks, doc_ids, matn @ vector)
        ranked = RERANK["rank"]({"candidates": candidates}, MATN_WEIGHT)
        yield {"in_candidates": sorted(set(row["expected"]) & {hit["href"] for hit in ranked}),
               "ranks": {target: next((position for position, hit in enumerate(ranked, 1) if hit["href"] == target), None)
                         for target in row["expected"]}, "hits": ranked[:10]}


def summarize(groups):
    summary = {}
    for group, cases in groups.items():
        summary[group] = {}
        for method in ("before", "after"):
            def hits(case, limit):
                batch = case[method]["hits"][:limit]
                return {hit["href"] for hit in batch}

            summary[group][method] = {"cases": len(cases), "with_cards": sum(bool(row[method]["hits"]) for row in cases),
                "in_candidates": sum(bool(row[method]["in_candidates"]) for row in cases),
                **{f"hit_at_{k}": sum(bool(hits(row, k) & set(row["expected"])) for row in cases) for k in (1, 5, 10)},
                "distractor_at_5": sum(bool(hits(row, 5) & set(row["distractors"])) for row in cases)}
        summary[group]["site_at_5"] = sum(bool({hit["href"] for hit in row["site"]} & set(row["expected"])) for row in cases)
        summary[group]["site_nonempty"] = sum(bool(row["site"]) for row in cases)
    return summary


def evaluate(pilot_path, output, model, old, new, client, name, expanded_sparse, tokens, metadata, seconds):
    groups = make_cases(pilot_path, old, new)
    rows = [row for group in groups.values() for row in group]
    current = MATN["SUPPLEMENTAL"]
    site = PILOT["node"](current["NODE_CURRENT"], {"queries": [row["query"] for row in rows], "referenceNumbers": []})
    start = perf_counter()
    query_vectors = model.encode([TOOLS["QUERY_PREFIX"] + row["query"] for row in rows], normalize_embeddings=True, batch_size=12)
    query_seconds = perf_counter() - start
    old_sparse = TOOLS["make_sparse"](old["points"], tokens)
    before = corpus_rankings(old, old_sparse, tokens, query_vectors, rows)
    after = corpus_rankings(new, expanded_sparse, tokens, query_vectors, rows)
    for row, prior, updated, current_result in zip(rows, before, after, site["queries"], strict=True):
        row.update({"before": prior, "after": updated, "site": current_result["hits"]})

    # Check the actual expanded Qdrant collection with a two-channel query.
    vocabulary = expanded_sparse[1]
    word_ids = sorted({vocabulary[word] for word in tokens(rows[0]["query"]) if word in vocabulary})
    native = PILOT["qdrant_rankings"](client, name, query_vectors[0], word_ids)
    assert all(native.values())
    assert np.array_equal(old["dense"], new["dense"][:len(old["points"])])
    result = {"corpus": metadata, "collection": name, "matn_weight": MATN_WEIGHT,
              "summary": summarize(groups), "cases": groups, "native_smoke": {"query": rows[0]["query"],
              "chunks_by_channel": {method: len(points) for method, points in native.items()}},
              "timings": {"new_corpus_encoding_seconds": seconds, "query_encoding_seconds": round(query_seconds, 3)}}
    TOOLS["save_json"](output / "coverage.json", result)
    print(result["summary"], flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pilot", required=True, type=Path)
    parser.add_argument("--model-path", required=True, type=Path)
    args = parser.parse_args()
    output = args.pilot / "expanded"
    output.mkdir(parents=True, exist_ok=True)
    model, snapshot = TOOLS["load_model"](args.model_path)
    original, expanded, metadata, seconds = make_indexes(args.pilot, output, model, snapshot)
    TOOLS["save_json"](output / "corpus.json", metadata)
    tokenize = TOOLS["russian_tokens"]()
    sparse = TOOLS["make_sparse"](expanded["points"], tokenize)
    client, name = PILOT["open_index"](output, expanded["points"], sparse[0], expanded["dense"])
    try:
        evaluate(args.pilot, output, model, original, expanded, client, name, sparse, tokenize, metadata, seconds)
    finally:
        client.close()
    print({**metadata, "encoding_seconds": seconds, "collection": name}, flush=True)


if __name__ == "__main__":
    main()
