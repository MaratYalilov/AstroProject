"""Refresh a verified local Tirmidhi index from an updated translation."""

import argparse
import hashlib
import json
import runpy
from pathlib import Path

import numpy as np
from filelock import FileLock
from qdrant_client import QdrantClient


INDEX = runpy.run_path(str(Path(__file__).with_name("index-tirmidhi.py")))
PILOT, MATN, TOOLS = INDEX["PILOT"], INDEX["MATN"], INDEX["TOOLS"]


def source_hash(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def full_matns(source):
    return {row["id"]: matn[0] for row in source["records"] if (matn := MATN["matn_for"](row)) is not None}


def previous_vectors(index, manifest, source, short_texts):
    previous_matns = full_matns(source)
    reused = {}
    with np.load(index / "ranking-signals.npz", allow_pickle=False) as signals:
        for title, vector in zip(signals["title_names"], signals["title_vectors"], strict=True):
            if title in short_texts:
                reused[title] = vector
        for identifier, vector in zip(signals["matn_ids"], signals["matn_vectors"], strict=True):
            reused[previous_matns[identifier]] = vector

    client = QdrantClient(path=str(index / "qdrant"))
    try:
        if client.count(manifest["collection"], exact=True).count != manifest["points"]:
            raise ValueError("Previous collection has the wrong point count")
        offset = None
        while True:
            points, offset = client.scroll(manifest["collection"], offset=offset, limit=256,
                                          with_payload=["text"], with_vectors=["e5"])
            for point in points:
                text = point.payload["text"]
                if text in short_texts:
                    reused[text] = np.asarray(point.vector["e5"], dtype=np.float32)
            if offset is None:
                break
    finally:
        client.close()
    return reused


def refresh(output, index, previous_source, model, snapshot, *, matn_only=False):
    old = TOOLS["read_json"](index / "progress.json")
    if (old["stage"] != "ready" or old["source_sha256"] != source_hash(previous_source)
            or old["model_revision"] != snapshot.name):
        raise ValueError("Previous index, source and E5 model must match")
    path = PILOT["SOURCE"]
    sha = source_hash(path)
    source = TOOLS["read_json"](path)
    books = sorted(book["id"] for book in source["books"])
    records = PILOT["node"](PILOT["NODE_CORPUS"], books)
    ids = {row["id"] for row in source["records"]}
    if len(records) != len(ids) or {row["id"] for row in records} != ids:
        raise ValueError("The search corpus does not match the source")
    raw_matns = full_matns(source)
    chunk_limit, matn_limit = TOOLS["MAX_SEQUENCE"], MATN["FULL_LIMIT"]
    matn_lengths = {}
    if matn_only:
        text_ids = model.tokenizer(list(raw_matns.values()), truncation=False, verbose=False)["input_ids"]
        special_tokens = model.tokenizer.num_special_tokens_to_add()
        matn_lengths = {identifier: len(tokens) - special_tokens
                        for identifier, tokens in zip(raw_matns, text_ids, strict=True)
                        if len(tokens) <= matn_limit}
        for record in records:
            matn = raw_matns.get(record["id"])
            explanations = [fragment for fragment in record["fragments"] if fragment["field"] == "explanation"]
            record["fragments"] = ([{"field": "text", "body": matn}] if matn else []) + explanations
    points = PILOT["make_points"](records, model.tokenizer, full_matn_tokens=matn_lengths)
    indexed_ids = {point["id"] for point in points}
    required_ids = ({record["id"] for record in records if record["fragments"]} if matn_only else ids)
    if indexed_ids != required_ids:
        raise ValueError("The points do not cover every indexable record")
    indexed_records = [record for record in records if record["id"] in indexed_ids]

    titles = sorted({point[key] for point in points for key in ("book", "chapter")} - {""})
    texts = sorted({point["text"] for point in points} | set(titles) | set(raw_matns.values()))
    tokenized = model.tokenizer(texts, truncation=False, verbose=False)["input_ids"]
    lengths = dict(zip(texts, map(len, tokenized), strict=True))
    matns = {identifier: text for identifier, text in raw_matns.items() if lengths[text] <= matn_limit}
    reused = previous_vectors(index, old, TOOLS["read_json"](previous_source),
                              {text for text in texts if lengths[text] <= chunk_limit})

    def chunk_key(text):
        return (chunk_limit if lengths[text] > chunk_limit else matn_limit, text)

    point_keys = [(matn_limit, point["text"]) if point["field"] == "text" and point["id"] in matn_lengths
                  else chunk_key(point["text"]) for point in points]
    title_keys = {title: chunk_key(title) for title in titles}
    matn_keys = {identifier: (matn_limit, text) for identifier, text in matns.items()}
    required = set(point_keys) | set(title_keys.values()) | set(matn_keys.values())
    lookup = {key: reused[key[1]] for key in required if key[0] == matn_limit and key[1] in reused}
    jobs = sorted(required - lookup.keys(), key=lambda key: (key[0], min(lengths[key[1]], key[0]), key[1]))
    fingerprint = json.dumps([snapshot.name, INDEX["CHECKPOINT_SIZE"], jobs], ensure_ascii=False)
    manifest = {
        "source_sha256": sha, "model_revision": snapshot.name,
        "previous_collection": old["collection"], "books": books, "records": len(indexed_records),
        "points": len(points), "matn_vectors": len(matns),
        "reused_fragments": sum(key in lookup for key in point_keys),
        "reused_matns": sum(key in lookup for key in matn_keys.values()),
        "reused_texts": len(lookup), "new_texts": len(jobs),
        "long_matns_without_bonus": sorted(row["number"] for row in records
                                          if row["id"] in raw_matns and row["id"] not in matns),
        "checkpoint_size": INDEX["CHECKPOINT_SIZE"], "batch_size": INDEX["BATCH_SIZE"],
        "bm25": {"k1": TOOLS["K1"], "b": TOOLS["B"], "tokenizer": "Snowball Russian"},
        "job_sha256": hashlib.sha256(fingerprint.encode()).hexdigest(),
    }
    if matn_only:
        manifest.update(text_profile="matn", source_records=len(records), matn_records=len(raw_matns),
                        complete_matn_token_limit=matn_limit)
    print(json.dumps(manifest, ensure_ascii=False), flush=True)
    INDEX["save_json"](output / "corpus.json", manifest)
    vectors = INDEX["encode_pending"](output, model, {"jobs": jobs, "reused": lookup}, manifest, None)
    if sha != source_hash(path):
        raise ValueError("The source changed during indexing")
    updated = {"records": indexed_records, "points": points, "dense": np.stack([vectors[key] for key in point_keys]),
               "titles": {title: vectors[key] for title, key in title_keys.items()},
               "matn": {identifier: vectors[key] for identifier, key in matn_keys.items()}}
    INDEX["publish_local"](output, updated, manifest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", type=Path, required=True)
    parser.add_argument("--previous-source", type=Path, required=True)
    parser.add_argument("--model-path", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--matn-only", action="store_true", help="Index the matn and explanations as separate fields")
    args = parser.parse_args()
    if args.index.resolve() == args.output.resolve():
        parser.error("Choose a separate output directory")
    args.output.mkdir(parents=True, exist_ok=True)
    with FileLock(args.output / "index.lock", timeout=0):
        model, snapshot = TOOLS["load_model"](args.model_path)
        refresh(args.output, args.index, args.previous_source, model, snapshot, matn_only=args.matn_only)


if __name__ == "__main__":
    main()
