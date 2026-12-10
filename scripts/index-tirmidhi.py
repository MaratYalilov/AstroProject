"""Build the complete local Tirmidhi index with resumable E5 batches."""

import argparse
import hashlib
import json
import os
import runpy
from pathlib import Path
from time import perf_counter

import numpy as np
from filelock import FileLock


EXPANDED = runpy.run_path(str(Path(__file__).with_name("benchmark-tirmidhi-expanded.py")))
MATN, PILOT, TOOLS = EXPANDED["MATN"], EXPANDED["PILOT"], EXPANDED["TOOLS"]
BATCH_SIZE = 12
CHECKPOINT_SIZE = 48


def save_json(file, value):
    temporary = file.with_suffix(".partial.json")
    TOOLS["save_json"](temporary, value)
    os.replace(temporary, file)


def prepare(pilot_path, model, snapshot):
    _, base, meta, _ = EXPANDED["make_indexes"](pilot_path, pilot_path / "expanded", model, snapshot, cache_only=True)
    source = TOOLS["read_json"](PILOT["SOURCE"])
    added_books = sorted({book["id"] for book in source["books"]} - set(meta["books"]))
    records = PILOT["node"](PILOT["NODE_CORPUS"], added_books)
    points = PILOT["make_points"](records, model.tokenizer)
    titles = sorted({point[key] for point in points for key in ("book", "chapter")} - {""} - set(base["titles"]))
    added_ids = {record["id"] for record in records}
    raw_matns = {}
    for record in source["records"]:
        if record["id"] in added_ids and (matn := MATN["matn_for"](record)) is not None:
            raw_matns[record["id"]] = matn[0]
    # Include the old full matn texts so an identical new passage can reuse its vector.
    prior_matns = {record["id"]: MATN["matn_for"](record)[0] for record in source["records"] if record["id"] in base["matn"]}
    ordinary = list(dict.fromkeys([point["text"] for point in (base["points"] + points)] + list(base["titles"]) + titles))
    all_texts = list(dict.fromkeys(ordinary + list(raw_matns.values()) + list(prior_matns.values())))
    input_ids = model.tokenizer(all_texts, truncation=False, verbose=False)["input_ids"]
    lengths = dict(zip(all_texts, map(len, input_ids), strict=True))
    matns = {identifier: text for identifier, text in raw_matns.items() if lengths[text] <= MATN["FULL_LIMIT"]}
    omitted = sorted(str(row["hadith_numbers"][0]) for row in source["records"] if row["id"] in raw_matns and row["id"] not in matns)
    def short_key(text):
        return (TOOLS["MAX_SEQUENCE"] if lengths[text] > TOOLS["MAX_SEQUENCE"] else MATN["FULL_LIMIT"], text)

    point_keys = [short_key(point["text"]) for point in points]
    title_keys = {title: short_key(title) for title in titles}
    matn_keys = {identifier: (MATN["FULL_LIMIT"], text) for identifier, text in matns.items()}
    reused = {short_key(point["text"]): vector for point, vector in zip(base["points"], base["dense"], strict=True)}
    reused.update((short_key(text), vector) for text, vector in base["titles"].items())
    reused.update(((MATN["FULL_LIMIT"], prior_matns[identifier]), vector) for identifier, vector in base["matn"].items())
    required = set(point_keys) | set(title_keys.values()) | set(matn_keys.values())
    jobs = sorted(required - reused.keys(), key=lambda job: (job[0], min(lengths[job[1]], job[0]), job[1]))
    all_records = base["records"] + records
    all_points = base["points"] + points
    ids = {record["id"] for record in all_records}
    if len(ids) != len(all_records) or ids != {point["id"] for point in all_points} or ids != {row["id"] for row in source["records"]}:
        raise ValueError("The planned points do not cover the complete collection")
    corpus = {"records": all_records, "points": all_points, "base": base, "point_keys": point_keys,
              "title_keys": title_keys, "matn_keys": matn_keys, "reused": reused, "jobs": jobs}
    manifest = {"source_sha256": meta["source_sha256"], "model_revision": meta["model_revision"],
                "books": sorted((*meta["books"], *added_books)), "records": len(all_records),
                "points": len(all_points), "matn_vectors": len(base["matn"]) + len(matns),
                "reused_fragments": len(base["points"]), "reused_added_texts": len(required) - len(jobs),
                "new_texts": len(jobs), "new_points": len(points), "long_matns_without_bonus": omitted,
                "checkpoint_size": CHECKPOINT_SIZE, "batch_size": BATCH_SIZE,
                "bm25": {"k1": TOOLS["K1"], "b": TOOLS["B"], "tokenizer": "Snowball Russian"},
                "job_sha256": hashlib.sha256(json.dumps([meta["model_revision"], CHECKPOINT_SIZE, jobs], ensure_ascii=False).encode()).hexdigest()}
    return corpus, manifest


def load_batch(path, expected):
    vectors = np.load(path, allow_pickle=False)
    if (vectors.shape != (expected, 1024) or not np.isfinite(vectors).all()
            or not np.allclose(np.linalg.norm(vectors, axis=1), 1.0, atol=1e-5)):
        raise ValueError(f"Invalid checkpoint {path}")
    return vectors


def checkpoint_batches(output, corpus, manifest):
    jobs = corpus["jobs"]
    directory = output / "batches" / manifest["job_sha256"]
    directory.mkdir(parents=True, exist_ok=True)
    for number, start in enumerate(range(0, len(jobs), CHECKPOINT_SIZE)):
        block = jobs[start:start + CHECKPOINT_SIZE]
        path = directory / f"{number:05d}.npy"
        vectors = load_batch(path, len(block)) if path.exists() else None
        yield block, path, vectors


def encode_pending(output, model, corpus, manifest, max_batches):
    jobs = corpus["jobs"]
    completed = list(checkpoint_batches(output, corpus, manifest))
    done = sum(len(block) for block, _, vectors in completed if vectors is not None)
    def update(stage):
        save_json(output / "progress.json", {"stage": stage, "texts_done": done, "texts_total": len(jobs),
                                             "job_sha256": manifest["job_sha256"]})

    update("encoding")
    print(f"Resumed {done}/{len(jobs)} texts, {len(completed)} checkpoint batches", flush=True)
    encoded_batches = 0
    lookup = dict(corpus["reused"])
    start = perf_counter()
    for block, path, vectors in completed:
        if vectors is None:
            if max_batches is not None and encoded_batches >= max_batches:
                print(f"Stopped at checkpoint: {done}/{len(jobs)}", flush=True)
                return None
            parts = []
            for limit in sorted({limit for limit, _ in block}):
                model.max_seq_length = limit
                texts = [text for key_limit, text in block if key_limit == limit]
                parts.append(model.encode(texts, normalize_embeddings=True, batch_size=BATCH_SIZE, show_progress_bar=False))
            vectors = np.vstack(parts)
            temporary = path.with_suffix(".partial.npy")
            np.save(temporary, vectors, allow_pickle=False)
            vectors = load_batch(temporary, len(block))
            os.replace(temporary, path)
            done += len(block)
            encoded_batches += 1
            update("encoding")
            print(f"Encoded {done}/{len(jobs)} texts | {perf_counter() - start:.1f}s since resume", flush=True)
        lookup.update(zip(block, vectors, strict=True))
    update("embeddings_ready")
    model.max_seq_length = TOOLS["MAX_SEQUENCE"]
    return lookup


def materialize(corpus, lookup):
    base = corpus["base"]
    dense = np.vstack((base["dense"], np.stack([lookup[key] for key in corpus["point_keys"]])))
    titles = base["titles"] | {title: lookup[key] for title, key in corpus["title_keys"].items()}
    matn = base["matn"] | {identifier: lookup[key] for identifier, key in corpus["matn_keys"].items()}
    return {"records": corpus["records"], "points": corpus["points"], "dense": dense, "titles": titles, "matn": matn}


def verify_collection(client, name, index):
    expected_ids = {record["id"] for record in index["records"]}
    ids, seen = set(), 0
    offset = None
    while True:
        points, offset = client.scroll(name, limit=256, offset=offset, with_payload=["id"], with_vectors=True)
        for point in points:
            vectors = point.vector
            if set(vectors) != {"e5", "bm25"} or len(vectors["e5"]) != 1024 or not vectors["bm25"].indices:
                raise ValueError(f"Point {point.id} is missing a valid E5 or BM25 vector")
        ids.update(point.payload["id"] for point in points)
        seen += len(points)
        if offset is None:
            break
    if ids != expected_ids or seen != len(index["points"]):
        raise ValueError("Qdrant points do not cover every indexed record")


def check_quality(output, pilot_path, model, corpus, manifest):
    from qdrant_client import QdrantClient

    ready = TOOLS["read_json"](output / "progress.json")
    if ready["stage"] != "ready" or any(ready.get(key) != value for key, value in manifest.items()):
        raise ValueError("No verified local index for the current source and model")

    lookup = dict(corpus["reused"])
    for block, path, vectors in checkpoint_batches(output, corpus, manifest):
        if vectors is None:
            raise ValueError(f"Missing checkpoint {path}")
        lookup.update(zip(block, vectors, strict=True))
    full = materialize(corpus, lookup)
    pilot = corpus["base"]
    control = TOOLS["read_json"](pilot_path / "expanded" / "coverage.json")["cases"]
    cases = {
        "pilot_books": [{key: row[key] for key in ("query", "expected", "distractors")} for row in control["new_questions"]],
        "previously_outside": [dict(query=row["query"], expected=[row["outside_source"]], distractors=[])
                               for row in control["outside_expanded"]],
        "new_books": [{"query": query, "expected": [f"/library/tirmidhi/{n}" for n in numbers],
                       "distractors": []} for query, numbers in (
            ("Признал ли Пророк брак, в котором брачным даром были две сандалии?", (1113,)),
            ("Если ребёнка приложили к груди один или два раза, достаточно ли этого для запрета брака?", (1150,)),
            ("Можно ли идти в одной сандалии, если вторая потерялась?", (1774,)),
            ("Кого Пророк трижды назвал первым, когда спросили, к кому проявлять почтение?", (1897,)),
            ("Сколько дней можно избегать общения с братом после ссоры?", (1935,)),
            ("Где сказано, что благодарность Аллаху связана с благодарностью людям?", (1954,)),
            ("Как сравнили знающего человека с тем, кто усердно поклоняется?", (2685,)),
            ("Что Пророк велел сказать Кальде, когда тот вошёл без разрешения и приветствия?", (2710,)),
            ("Какая сура из тридцати аятов будет заступаться за человека?", (2891,)),
            ("Что произнёс Зу-н-Нун, когда оказался внутри рыбы?", (3505,)),
            ("Что ответил Пророк Сафийе, когда она заплакала из-за слов Хафсы?", (3894,)),
        )],
    }
    rows = [row for group in cases.values() for row in group]
    hrefs = {record["href"] for record in full["records"]}
    if any(set(row["expected"]) - hrefs for row in rows):
        raise ValueError("A control hadith is missing from the complete corpus")

    tokens = TOOLS["russian_tokens"]()
    full_sparse = TOOLS["make_sparse"](full["points"], tokens)
    pilot_sparse = TOOLS["make_sparse"](pilot["points"], tokens)
    model.max_seq_length = TOOLS["MAX_SEQUENCE"]
    queries = model.encode([TOOLS["QUERY_PREFIX"] + row["query"] for row in rows], normalize_embeddings=True,
                           batch_size=BATCH_SIZE, show_progress_bar=False)
    before = EXPANDED["corpus_rankings"](pilot, pilot_sparse, tokens, queries, rows)
    after = EXPANDED["corpus_rankings"](full, full_sparse, tokens, queries, rows)
    for row, old, new in zip(rows, before, after, strict=True):
        row.update(before=old, after=new)

    vocab = TOOLS["read_json"](output / "bm25-vocabulary.json")
    if vocab != full_sparse[1]:
        raise ValueError("Stored BM25 vocabulary differs from the current corpus")
    query = rows[0]["query"]
    word_ids = sorted({vocab[word] for word in tokens(query) if word in vocab})
    client = QdrantClient(path=str(output / "qdrant"))
    try:
        name = ready["collection"]
        verify_collection(client, name, full)
        native = PILOT["qdrant_rankings"](client, name, queries[0], word_ids)
        if not all(native.values()):
            raise ValueError("Native Qdrant query returned an empty search channel")
    finally:
        client.close()

    summary = {}
    for group, checks in cases.items():
        summary[group] = {method: {f"hit_at_{limit}": sum(
            any(rank is not None and rank <= limit for rank in row[method]["ranks"].values()) for row in checks
        ) for limit in (1, 5, 10)} for method in ("before", "after")}
    save_json(output / "quality.json", {"collection": name, "job_sha256": manifest["job_sha256"],
               "summary": summary, "cases": cases, "native_smoke": {"query": query,
               "chunks_by_channel": {method: len(points) for method, points in native.items()}}})
    print(json.dumps(summary, ensure_ascii=False), flush=True)


def publish_local(output, index, manifest, *, collection_prefix="tirmidhi"):
    save_json(output / "progress.json", {"stage": "writing_qdrant", "texts_done": manifest["new_texts"],
                                         "texts_total": manifest["new_texts"], "job_sha256": manifest["job_sha256"]})
    tokenizer = TOOLS["russian_tokens"]()
    sparse, vocabulary = TOOLS["make_sparse"](index["points"], tokenizer)
    save_json(output / "bm25-vocabulary.json", vocabulary)
    temporary = output / "ranking-signals.partial.npz"
    np.savez(temporary, title_names=list(index["titles"]), title_vectors=np.stack(list(index["titles"].values())),
             matn_ids=list(index["matn"]),
             matn_vectors=np.stack(list(index["matn"].values())) if index["matn"] else np.empty((0, 1024), dtype=np.float32))
    os.replace(temporary, output / "ranking-signals.npz")
    client, name = PILOT["open_index"](output, index["points"], sparse, index["dense"], collection_prefix=collection_prefix)
    try:
        verify_collection(client, name, index)
    finally:
        client.close()
    ready = {**manifest, "stage": "ready", "collection": name, "texts_done": manifest["new_texts"],
             "texts_total": manifest["new_texts"]}
    save_json(output / "progress.json", ready)
    print(f"Qdrant {name}: verified {manifest['records']} records and {manifest['points']} points", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pilot", required=True, type=Path)
    parser.add_argument("--model-path", required=True, type=Path)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--max-batches", type=int, help="Stop after saving this many new checkpoint batches")
    action.add_argument("--check", action="store_true", help="Benchmark the completed local index")
    args = parser.parse_args()
    if args.max_batches is not None and args.max_batches < 1:
        parser.error("--max-batches must be positive")
    output = args.pilot / "full"
    output.mkdir(parents=True, exist_ok=True)
    with FileLock(output / "index.lock", timeout=0):
        model, snapshot = TOOLS["load_model"](args.model_path)
        corpus, manifest = prepare(args.pilot, model, snapshot)
        if args.check:
            check_quality(output, args.pilot, model, corpus, manifest)
            return
        save_json(output / "corpus.json", manifest)
        lookup = encode_pending(output, model, corpus, manifest, args.max_batches)
        if lookup is not None:
            publish_local(output, materialize(corpus, lookup), manifest)


if __name__ == "__main__":
    main()
