"""Compare E5 passages and full Russian matn on the same Tirmidhi records."""

import argparse
import hashlib
import os
import re
import runpy
from pathlib import Path
from time import perf_counter

import numpy as np


SUPPLEMENTAL = runpy.run_path(str(Path(__file__).with_name("benchmark-tirmidhi-supplemental.py")))
PILOT = SUPPLEMENTAL["PILOT"]
TOOLS = PILOT["TOOLS"]
FULL_LIMIT = 512


def matn_for(record):
    russian = record["russian"]
    parts = [part["text"].strip() for part in russian.get("parts", []) if part["kind"] == "matn" and part["text"].strip()]
    if parts:
        return " ".join(" ".join(parts).split()), "structured"
    # The preceding score check already verified this one legacy translation against its matn.
    if 91 in record["hadith_numbers"]:
        match = re.search(r"^«(Если сосуд оближет собака[^\n]+)»\.", russian["full_text"], re.M)
        if not match or "его следует вымыть семь раз" not in match[1]:
            raise ValueError("Expected verified matn in Tirmidhi 91")
        return match[0], "verified_excerpt"
    return None


def make_representations(records, points, vectors, tokenizer):
    metadata = {record["id"]: record for record in records}
    full, chunks = [], []
    source = TOOLS["read_json"](PILOT["SOURCE"])
    for record in source["records"]:
        if record["id"] not in metadata:
            continue
        matn = matn_for(record)
        if matn is None:
            continue
        text, provenance = matn
        info = {"id": record["id"], "href": metadata[record["id"]]["href"], "language": "ru", "provenance": provenance}
        full.append({**info, "field": "matn", "text": text})
        chunks.extend({**info, "field": "matn", "text": part} for _, _, part in TOOLS["split_passage"](text, tokenizer))
    common = {point["id"] for point in full}
    selected = [index for index, point in enumerate(points) if point["id"] in common]
    current = [points[index] for index in selected]
    assert common == {point["id"] for point in current} == {point["id"] for point in chunks}
    return current, vectors[selected], chunks, full


def encode_matn(model, snapshot, output, chunks, full, *, cache_only=False):
    # On this corpus each full matn fits, so the two representations can share exact texts.
    chunk_lengths = [len(ids) for ids in model.tokenizer([point["text"] for point in chunks], verbose=False)["input_ids"]]
    full_lengths = [len(ids) for ids in model.tokenizer([point["text"] for point in full], verbose=False)["input_ids"]]
    if max(chunk_lengths) > TOOLS["MAX_SEQUENCE"] or max(full_lengths) > FULL_LIMIT:
        raise ValueError("Matn would be truncated by the tested window")
    stats = {"limit": FULL_LIMIT, "longest_matn": max(full_lengths),
             "matn_over_128_tokens": sum(length > TOOLS["MAX_SEQUENCE"] for length in full_lengths)}
    texts = list(dict.fromkeys(point["text"] for point in (*chunks, *full)))
    signature = f"{Path(snapshot).name}:{FULL_LIMIT}:" + "\0".join(texts)
    fingerprint = hashlib.sha256(signature.encode()).hexdigest()
    cache = output / "matn-embeddings.npz"
    matrix = None
    if cache.exists():
        with np.load(cache, allow_pickle=False) as saved:
            if saved["fingerprint"].item() == fingerprint:
                matrix = saved["vectors"]
    if matrix is None:
        if cache_only:
            raise ValueError(f"No matn embeddings matching the current corpus and model in {cache}")
        print(f"Encoding {len(texts)} distinct matn texts for {len(full)} hadiths", flush=True)
        model.max_seq_length = FULL_LIMIT
        start = perf_counter()
        matrix = model.encode(texts, normalize_embeddings=True, batch_size=12, show_progress_bar=True)
        stats["encoding_seconds"] = round(perf_counter() - start, 1)
        temporary = cache.with_suffix(".partial.npz")
        np.savez(temporary, fingerprint=fingerprint, vectors=matrix)
        os.replace(temporary, cache)
    assert matrix.shape == (len(texts), 1024)
    assert np.isfinite(matrix).all() and np.allclose(np.linalg.norm(matrix, axis=1), 1.0, atol=1e-5)
    positions = {text: index for index, text in enumerate(texts)}
    model.max_seq_length = TOOLS["MAX_SEQUENCE"]
    return matrix[[positions[point["text"]] for point in chunks]], matrix[[positions[point["text"]] for point in full]], stats


def rank(rows, points, vectors, queries):
    scores = queries @ vectors.T
    results = []
    for row, similarity in zip(rows, scores, strict=True):
        ranking = ((int(index), float(similarity[index])) for index in np.argsort(-similarity, kind="stable"))
        candidates = [{"href": points[index]["href"], "field": points[index]["field"],
                       "excerpt": points[index]["text"], "cosine": score}
                      for index, score in PILOT["unique_records"](points, ranking, PILOT["LIMIT"])]
        results.append({**row, "candidates": candidates})
    return results


def evaluate(rows, points, vectors, queries):
    ranked = rank(rows, points, vectors, queries)
    calibration = [row for row in ranked if row["split"] == "calibration"]
    holdout = [row for row in ranked if row["split"] == "holdout"]
    threshold = SUPPLEMENTAL["calibrate"](calibration, False, "cosine")
    summary = {"threshold_strictly_above": threshold}
    for split, group in (("calibration", calibration), ("holdout", holdout)):
        summary[split] = {"no_threshold": SUPPLEMENTAL["measure"](group, 0.0),
                          "with_threshold": SUPPLEMENTAL["measure"](group, threshold)}
    for row in ranked:
        row["with_threshold"] = SUPPLEMENTAL["visible_hits"](row, threshold)
    return {"summary": summary, "cases": ranked}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pilot", required=True, type=Path)
    parser.add_argument("--model-path", required=True, type=Path)
    args = parser.parse_args()

    model, snapshot = TOOLS["load_model"](args.model_path)
    records, points, _, vectors = PILOT["encode_corpus"](args.pilot, model, snapshot, cache_only=True)
    current, current_vectors, chunks, full = make_representations(records, points, vectors, model.tokenizer)
    chunk_vectors, full_vectors, stats = encode_matn(model, snapshot, args.pilot, chunks, full)

    included = {point["href"] for point in full}
    rows, excluded = [], []
    for case in TOOLS["read_json"](args.pilot / "supplemental.json")["cases"]:
        expected = [href for href in case["expected_hrefs"] if href in included]
        if case["expected_hrefs"] and not expected:
            excluded.append({key: case[key] for key in ("query", "split", "expected_hrefs")})
            continue
        rows.append({key: case[key] for key in ("query", "split", "outside", "current")} | {"expected_hrefs": expected})
    assert all(row["current"]["eligible"] for row in rows)
    queries = model.encode([TOOLS["QUERY_PREFIX"] + row["query"] for row in rows], normalize_embeddings=True, batch_size=12)
    results = {name: evaluate(rows, source_points, matrix, queries)
               for name, source_points, matrix in (("current_fragments", current, current_vectors),
                                                    ("matn_chunks", chunks, chunk_vectors), ("full_matn", full, full_vectors))}
    corpus = {**stats, "model_revision": Path(snapshot).name, "common_records": len(full),
              "current_fragments": len(current), "matn_chunks": len(chunks),
              "verified_legacy_matn": [point["href"] for point in full if point["provenance"] == "verified_excerpt"]}
    TOOLS["save_json"](args.pilot / "matn-comparison.json", {"corpus": corpus, "excluded": excluded, "methods": results})
    print(corpus)
    for name, result in results.items():
        print(name, result["summary"])


if __name__ == "__main__":
    main()
