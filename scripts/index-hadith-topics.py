"""Write a bilingual hadith topic index to a separate local Qdrant database."""

import argparse
import hashlib
import json
import re
import runpy
from contextlib import closing
from pathlib import Path
from urllib.parse import urlencode

import numpy as np
from filelock import FileLock


ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "src/data/hadith-index/hadith-index.json"
INDEX = runpy.run_path(str(Path(__file__).with_name("index-tirmidhi.py")))
TOOLS, PILOT = INDEX["TOOLS"], INDEX["PILOT"]
COLLECTION = "hadith-topics"
SCHEMA = 1
ARABIC = re.compile(r"[\u0600-\u06ff]")
ARABIC_MARKS = re.compile(r"[\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06ed]")
ARABIC_LETTERS = str.maketrans("أإآٱى", "ااااي")
DASHES = str.maketrans({"\u2013": "-", "\u2014": "-"})


def clean(text):
    return " ".join(text.translate(DASHES).split())


def topic_tokens():
    tokenize = TOOLS["russian_tokens"]()

    def tokens(text):
        return tokenize(ARABIC_MARKS.sub("", text).translate(ARABIC_LETTERS))

    return tokens


def make_points(index):
    sections = {section["id"]: section for section in index["sections"]}
    if len(sections) != len(index["sections"]):
        raise ValueError("The source has duplicate topic IDs")
    points = []
    for topic_id, section in sections.items():
        parents = []
        seen = {topic_id}
        parent_id = section["parent_id"]
        while parent_id is not None:
            if parent_id in seen:
                raise ValueError(f"Cycle in the topic hierarchy: {topic_id}")
            seen.add(parent_id)
            parent = sections[parent_id]
            parents.append(parent)
            parent_id = parent["parent_id"]
        parents.reverse()

        titles = {language: clean(section[f"title_{language}"]) for language in ("ru", "ar")}
        paths = {language: [clean(parent[f"title_{language}"]) for parent in parents] for language in titles}
        aliases = [clean(alias) for alias in section.get("aliases", []) if alias.strip()]
        metadata = {
            "id": topic_id,
            "parent_id": section["parent_id"],
            "kind": section.get("kind", "rubric"),
            "collection": COLLECTION,
            "field": "topic",
            "href": "/library/topics?" + urlencode({"topic": topic_id}),
            "title_ru": titles["ru"],
            "title_ar": titles["ar"],
            "ancestors_ru": paths["ru"],
            "ancestors_ar": paths["ar"],
            "aliases": aliases,
            "first_number": section["first_number"],
            "last_number": section["last_number"],
            "draft_translation": section.get("draft_translation", False),
        }
        for language, title in titles.items():
            if not title:
                raise ValueError(f"Missing {language} title: {topic_id}")
            same_language_aliases = [alias for alias in aliases if bool(ARABIC.search(alias)) == (language == "ar")]
            lines = dict.fromkeys([title, *same_language_aliases, " / ".join(paths[language])])
            points.append({**metadata, "language": language, "text": "\n".join(line for line in lines if line)})
    return points


def build(output, snapshot, identity, points):
    save = INDEX["save_json"]
    manifest_file = output / "progress.json"
    index = {"records": [{"id": point["id"]} for point in points if point["language"] == "ru"], "points": points}
    if manifest_file.exists():
        saved = TOOLS["read_json"](manifest_file)
        if saved.get("stage") == "ready" and all(saved.get(key) == value for key, value in identity.items()):
            from qdrant_client import QdrantClient

            with closing(QdrantClient(path=str(output / "qdrant"))) as client:
                INDEX["verify_collection"](client, saved["collection"], index)
            print(f"Qdrant {saved['collection']}: {saved['points']} stored points verified", flush=True)
            return

    texts = sorted({point["text"] for point in points}, key=lambda text: (len(text), text))
    jobs = [(TOOLS["MAX_SEQUENCE"], text) for text in texts]
    job_sha = hashlib.sha256(json.dumps(jobs, ensure_ascii=False).encode("utf-8")).hexdigest()
    manifest = {**identity, "records": len(index["records"]), "points": len(points),
                "new_texts": len(jobs), "job_sha256": job_sha}
    save(output / "corpus.json", manifest)
    model, _ = TOOLS["load_model"](snapshot)
    vectors = INDEX["encode_pending"](output, model, {"jobs": jobs, "reused": {}}, manifest, None)
    dense = np.stack([vectors[TOOLS["MAX_SEQUENCE"], point["text"]] for point in points])
    sparse, vocabulary = TOOLS["make_sparse"](points, topic_tokens())
    save(output / "bm25-vocabulary.json", vocabulary)
    save(manifest_file, {**manifest, "stage": "writing_qdrant"})
    client, name = PILOT["open_index"](output, points, sparse, dense, collection_prefix="hadith_topics")
    try:
        INDEX["verify_collection"](client, name, index)
    finally:
        client.close()
    save(manifest_file, {**manifest, "stage": "ready", "collection": name,
                         "texts_done": len(jobs), "texts_total": len(jobs)})
    print(f"Qdrant {name}: verified {len(index['records'])} topics and {len(points)} points", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-path", type=Path, required=True, help="Existing local E5 snapshot")
    parser.add_argument("--output", type=Path, default=ROOT / "tmp/library-search/hadith-topics-v1")
    args = parser.parse_args()
    snapshot = args.model_path.resolve(strict=True)
    raw = SOURCE.read_bytes()
    identity = {"schema_version": SCHEMA, "source": SOURCE.relative_to(ROOT).as_posix(),
                "source_sha256": hashlib.sha256(raw).hexdigest(), "model_revision": snapshot.name,
                "max_sequence": TOOLS["MAX_SEQUENCE"], "bm25": {"k1": TOOLS["K1"], "b": TOOLS["B"]}}
    points = make_points(json.loads(raw))
    revision = hashlib.sha256(json.dumps(identity, sort_keys=True).encode("utf-8")).hexdigest()[:12]
    output = args.output.resolve() / revision
    output.mkdir(parents=True, exist_ok=True)
    print(f"Indexing {len(points)} points in {output}", flush=True)
    with FileLock(output / "index.lock", timeout=0):
        build(output, snapshot, identity, points)


if __name__ == "__main__":
    main()
