"""Shared candidate retrieval for the live hadith topic index and its benchmark."""

import hashlib
import runpy
from pathlib import Path

from qdrant_client import models


TOPICS = runpy.run_path(str(Path(__file__).with_name("index-hadith-topics.py")))
TOOLS, SOURCE = TOPICS["TOOLS"], TOPICS["SOURCE"]
MIN_COSINE = 0.865
RESULT_LIMIT = 10


def read_topic_manifest(directory, model_path):
    manifest = TOOLS["read_json"](directory / "progress.json")
    if (manifest["stage"] != "ready" or manifest["source_sha256"] != hashlib.sha256(SOURCE.read_bytes()).hexdigest()
            or manifest["model_revision"] != model_path.name
            or not manifest["collection"].startswith("hadith_topics_")):
        raise ValueError("The topic collection, source and E5 revision must match")
    return manifest


def retrieve(client, name, vocabulary, tokenize, query, vector, language):
    field = models.Filter(must=[models.FieldCondition(key="language", match=models.MatchValue(value=language))])
    limit = TOOLS["TOP_CHUNKS"]
    dense = models.Prefetch(query=vector.tolist(), using="e5", filter=field, limit=limit)
    dense_hits = client.query_points(name, query=dense.query, using="e5", query_filter=field, limit=limit).points
    cosine = {hit.id: hit.score for hit in dense_hits}
    ids = sorted({vocabulary[word] for word in tokenize(query) if word in vocabulary})
    sparse_hits = []
    prefetch = [dense]
    if ids:
        sparse = models.Prefetch(query=models.SparseVector(indices=ids, values=[1.] * len(ids)), using="bm25",
                                 filter=field, score_threshold=0, limit=limit)
        sparse_hits = client.query_points(name, query=sparse.query, using="bm25", query_filter=field,
                                          score_threshold=0, limit=limit).points
        prefetch.append(sparse)
    sparse_ids = {hit.id for hit in sparse_hits}
    hits = client.query_points(name, prefetch=prefetch, limit=RESULT_LIMIT,
                              query=models.RrfQuery(rrf=models.Rrf(k=TOOLS["RRF_K"]))).points
    return [{**hit.payload, "rrf": hit.score, "cosine": cosine.get(hit.id),
             "agreed": hit.id in cosine and hit.id in sparse_ids} for hit in hits]


def confident_topic(hit):
    return hit["agreed"] and hit["cosine"] >= MIN_COSINE and not hit["draft_translation"]


class HadithTopicSearch:
    def __init__(self, client, directory, manifest, encode):
        self.client = client
        self.name = manifest["collection"]
        self.count = client.count(self.name, exact=True).count
        if self.count != manifest["points"]:
            raise ValueError("Qdrant topic collection is incomplete")
        self.encode = encode
        self.vocabulary = TOOLS["read_json"](directory / "bm25-vocabulary.json")
        self.tokenize = TOPICS["topic_tokens"]()

    def search(self, query):
        language = "ar" if TOPICS["ARABIC"].search(query) else "ru"
        hits = retrieve(self.client, self.name, self.vocabulary, self.tokenize, query, self.encode(query), language)
        eligible = [hit for hit in hits if confident_topic(hit)]
        eligible.sort(key=lambda hit: -hit["cosine"])
        return [hit["id"] for hit in eligible]
