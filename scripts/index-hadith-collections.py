"""Build local BM25 and E5 Qdrant collections from the existing Russian markup."""

import argparse
import hashlib
import json
import os
import re
import runpy
import shutil
from collections import Counter
from pathlib import Path

import numpy as np
from filelock import FileLock


INDEX = runpy.run_path(str(Path(__file__).with_name("index-tirmidhi.py")))
PILOT, TOOLS, MATN = INDEX["PILOT"], INDEX["TOOLS"], INDEX["MATN"]
ROOT = PILOT["ROOT"]
COLLECTIONS = ("abudawud", "muslim", "bukhari")
WORD = re.compile(r"[^\W_]+")
NARRATION = {"isnad", "matn", "matn_reference"}
RECORD_LINKS = """
const { recordPath } = load('src/lib/hadith/collections.ts');
const source = load(input);
return Object.fromEntries(source.records.map(record => [record.id, recordPath(source, record)]));
"""


def clean(value):
    return " ".join(value.replace("\u2013", "-").replace("\u2014", "-").split())


def body_fragments(russian):
    parts = russian.get("parts") or []
    matns = [clean(part["text"]) for part in parts if part["kind"] == "matn" and part["text"].strip()]
    notes = list(dict.fromkeys(clean(part["text"]) for part in [*parts, *(russian.get("explanations") or [])]
                              if part["kind"] not in NARRATION and part["text"].strip()))
    fragments = [{"field": "explanation", "body": note} for note in notes if WORD.search(note)]
    if matns:
        return [{"field": "text", "body": " ".join(matns)}, *fragments], "matn", False

    body = clean(russian.get("full_text", ""))
    narration_to_remove = [clean(part["text"]) for part in parts
                           if part["kind"] in {"isnad", "matn_reference"} and part["text"].strip()]
    unmatched_isnad = False
    for part in parts:
        if part["kind"] == "isnad" and clean(part["text"]) and clean(part["text"]) not in body:
            unmatched_isnad = True
    if unmatched_isnad:
        return fragments, None, True
    for segment in sorted([*narration_to_remove, *notes], key=len, reverse=True):
        body = body.replace(segment, " ", 1)
    body = " ".join(body.split())
    if WORD.search(body):
        return [{"field": "text", "body": body}, *fragments], "full_text", False
    return fragments, None, False


def snapshot_sources(output):
    directory = output / "source"
    directory.mkdir(parents=True, exist_ok=True)
    paths = {}
    for name in COLLECTIONS:
        original = ROOT / "src/data/hadis" / f"{name}_hutba.json"
        saved = directory / original.name
        if not saved.exists():
            temporary = saved.with_suffix(".partial.json")
            shutil.copyfile(original, temporary)
            os.replace(temporary, saved)
        paths[name] = saved
    return paths


def read_bukhari_pilot(snapshot):
    directory = ROOT / "reports/hadith-two-vectors-bukhari"
    if not (directory / "manifest.json").is_file():
        return {}
    manifest = TOOLS["read_json"](directory / "manifest.json")
    if manifest["e5"]["revision"] != snapshot.name or manifest["max_sequence"] != TOOLS["MAX_SEQUENCE"]:
        return {}
    texts = [json.loads(line)["text"] for line in (directory / "points.jsonl").read_text(encoding="utf-8").splitlines()]
    vectors = INDEX["load_batch"](directory / "e5.npy", len(texts))
    return dict(zip(texts, vectors, strict=True))


def prepare(name, path, tokenizer, snapshot, shared, pilot):
    source = TOOLS["read_json"](path)
    hrefs = PILOT["node"](RECORD_LINKS, str(path.resolve()))
    books = {item["id"]: item["title_ru"] for item in source["books"]}
    chapters = {item["id"]: item["title_ru"] for item in source["chapters"]}
    records, bodies, matns, provenance = [], {}, {}, Counter()
    unmatched = []
    for row in source["records"]:
        fragments, basis, unmatched_isnad = body_fragments(row["russian"])
        if unmatched_isnad:
            unmatched.append(row["id"])
        if not fragments:
            continue
        identifier = row["id"]
        if basis:
            bodies[identifier] = fragments[0]["body"]
            provenance[basis] += 1
            if basis == "matn":
                matns[identifier] = bodies[identifier]
        records.append({"id": identifier, "number": str(row["hadith_numbers"][0]), "href": hrefs[identifier],
                        "collection": name, "book_id": row["book_id"], "book": books.get(row["book_id"], ""),
                        "chapter_id": row["chapter_id"], "chapter": chapters.get(row["chapter_id"], ""),
                        "text_basis": basis, "fragments": fragments})

    short_limit, full_limit = TOOLS["MAX_SEQUENCE"], MATN["FULL_LIMIT"]
    body_tokens = tokenizer(list(bodies.values()), truncation=False, verbose=False)["input_ids"]
    special_tokens = tokenizer.num_special_tokens_to_add()
    complete = {identifier: len(tokens) - special_tokens for identifier, tokens in zip(bodies, body_tokens, strict=True)
                if len(tokens) <= full_limit}
    points = [point for point in PILOT["make_points"](records, tokenizer, full_matn_tokens=complete)
              if WORD.search(point["text"])]
    indexed = {point["id"] for point in points}
    records = [record for record in records if record["id"] in indexed]
    titles = sorted({point[key] for point in points for key in ("book", "chapter")} - {""})
    matns = {identifier: text for identifier, text in matns.items() if identifier in complete}
    texts = sorted({point["text"] for point in points} | set(titles))
    lengths = dict(zip(texts, map(len, tokenizer(texts, truncation=False, verbose=False)["input_ids"]), strict=True))

    def chunk_key(text):
        return short_limit if lengths[text] > short_limit else full_limit, text

    point_keys = [(full_limit, point["text"]) if point["field"] == "text" and point["id"] in complete
                  else chunk_key(point["text"]) for point in points]
    title_keys = {title: chunk_key(title) for title in titles}
    matn_keys = {identifier: (full_limit, text) for identifier, text in matns.items()}
    required = set(point_keys) | set(title_keys.values()) | set(matn_keys.values())
    reused = {key: shared[key] for key in required if key in shared}
    for key in required - reused.keys():
        limit, text = key
        if text in pilot and (limit == short_limit or lengths[text] <= short_limit):
            reused[key] = pilot[text]
    jobs = sorted(required - reused.keys(), key=lambda key: (key[0], min(lengths[key[1]], key[0]), key[1]))
    job_info = json.dumps([snapshot.name, INDEX["CHECKPOINT_SIZE"], jobs], ensure_ascii=False)
    manifest = {
        "collection_id": name, "source_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "model_revision": snapshot.name, "source_records": len(source["records"]), "records": len(records),
        "points": len(points), "fields": dict(Counter(point["field"] for point in points)),
        "text_basis": dict(provenance), "unmatched_marked_isnad": unmatched, "matn_vectors": len(matns),
        "complete_text_token_limit": full_limit, "window": TOOLS["WINDOW"], "overlap": TOOLS["OVERLAP"],
        "reused_fragments": sum(key in reused for key in point_keys), "reused_texts": len(reused),
        "new_texts": len(jobs), "checkpoint_size": INDEX["CHECKPOINT_SIZE"], "batch_size": INDEX["BATCH_SIZE"],
        "bm25": {"k1": TOOLS["K1"], "b": TOOLS["B"], "tokenizer": "Snowball Russian"},
        "job_sha256": hashlib.sha256(job_info.encode()).hexdigest(),
    }
    return manifest, records, points, point_keys, title_keys, matn_keys, {"jobs": jobs, "reused": reused}


def build_one(root, name, path, model, snapshot, shared, pilot):
    output = root / name
    output.mkdir(exist_ok=True)
    manifest, records, points, point_keys, title_keys, matn_keys, corpus = prepare(
        name, path, model.tokenizer, snapshot, shared, pilot,
    )
    print(f"{name}: {json.dumps(manifest, ensure_ascii=False)}", flush=True)
    INDEX["save_json"](output / "corpus.json", manifest)
    progress = output / "progress.json"
    saved = TOOLS["read_json"](progress) if progress.exists() else {}
    if saved.get("stage") == "ready" and all(saved.get(key) == value for key, value in manifest.items()):
        vectors = dict(corpus["reused"])
        for block, checkpoint, batch in INDEX["checkpoint_batches"](output, corpus, manifest):
            if batch is None:
                raise ValueError(f"Missing completed checkpoint: {checkpoint}")
            vectors.update(zip(block, batch, strict=True))
    else:
        vectors = INDEX["encode_pending"](output, model, corpus, manifest, None)
        index = {"records": records, "points": points, "dense": np.stack([vectors[key] for key in point_keys]),
                 "titles": {title: vectors[key] for title, key in title_keys.items()},
                 "matn": {identifier: vectors[key] for identifier, key in matn_keys.items()}}
        INDEX["publish_local"](output, index, manifest, collection_prefix=name)
    shared.update(vectors)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--model-path", required=True, type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    queue = args.output / "queue.json"
    with FileLock(args.output / "index.lock", timeout=0):
        paths = snapshot_sources(args.output)
        finished = []
        active = None
        try:
            INDEX["save_json"](queue, {"stage": "loading_model", "order": COLLECTIONS})
            model, snapshot = TOOLS["load_model"](args.model_path)
            pilot = read_bukhari_pilot(snapshot)
            shared = {}
            for active in COLLECTIONS:
                INDEX["save_json"](queue, {"stage": "indexing", "active": active, "completed": finished,
                                           "order": COLLECTIONS})
                build_one(args.output, active, paths[active], model, snapshot, shared, pilot)
                finished.append(active)
            INDEX["save_json"](queue, {"stage": "ready", "completed": finished, "order": COLLECTIONS})
        except Exception as error:
            INDEX["save_json"](queue, {"stage": "failed", "active": active, "completed": finished,
                                       "order": COLLECTIONS, "error": str(error)})
            raise


if __name__ == "__main__":
    main()
