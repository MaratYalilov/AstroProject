"""Serve the prepared hadith search indices on the local development machine."""

import argparse
import hashlib
import json
import runpy
import sys
from collections import deque
from contextlib import ExitStack, closing
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import numpy as np
from qdrant_client import QdrantClient, models

from hadith_topic_search import HadithTopicSearch, read_topic_manifest
from fasting_catalog_search import FastingCatalogSearch


RERANK = runpy.run_path(str(Path(__file__).with_name("benchmark-tirmidhi-matn-rerank.py")))
PILOT, TOOLS = RERANK["PILOT"], RERANK["TOOLS"]
MATN_WEIGHT = 0.03
FIELDS = ("all", "text", "explanation")
EXTRA_COLLECTIONS = ("abudawud", "muslim", "bukhari")
# Calibrated on the full Tirmidhi collection by benchmark-tirmidhi-relevance.py.
MIN_COSINE = 0.865
# The MiniLM cutoff was measured on Tirmidhi only.
TIRMIDHI_CROSS_FLOOR = -1.3002766370773315
MAX_MATCHES = 60


def relevant(hit, min_cosine, require_agreement):
    return hit["cosine"] >= min_cosine and (not require_agreement or hit["agreement"])


def rerank_matches(matches, query, rerank, floor=None):
    if not matches or not rerank:
        return matches
    limit = PILOT["RERANK_LIMIT"]
    head = matches[:limit]
    scores = rerank(query, [hit["excerpt"] for hit in head])
    ordered = [hit for score, hit in sorted(zip(scores, head, strict=True), key=lambda item: -item[0])
               if floor is None or score >= floor]
    return ordered + matches[limit:] if floor is None else ordered


def read_manifest(directory, model_path, scope="tirmidhi"):
    manifest = TOOLS["read_json"](directory / "progress.json")
    source = PILOT["SOURCE"].with_name(f"{scope}_hutba.json")
    source_hash = hashlib.sha256(source.read_bytes()).hexdigest()
    if (manifest.get("stage") != "ready" or not manifest["collection"].startswith(f"{scope}_")
            or manifest["source_sha256"] != source_hash or manifest["model_revision"] != model_path.name):
        raise ValueError(f"{scope}: index does not match the source or E5 model")
    return manifest


def query_encoder(model):
    @lru_cache(maxsize=128)
    def encode(query):
        vector = model.encode(TOOLS["QUERY_PREFIX"] + query, normalize_embeddings=True, show_progress_bar=False)
        if vector.dtype == np.float32:
            return vector
        vector = vector.astype(np.float32)
        return vector / np.linalg.norm(vector)
    return encode


class HadithSearch:
    def __init__(self, client, manifest, directory, encode):
        self.client = client
        self.name = manifest["collection"]
        self.encode = encode
        self.tokenize = TOOLS["russian_tokens"]()
        self.vocab = TOOLS["read_json"](directory / "bm25-vocabulary.json")
        self.fields = {field: models.Filter(must=[models.FieldCondition(key="field", match=models.MatchValue(value=field))])
                       for field in FIELDS[1:]}
        points, offset = [], None
        while True:
            batch, offset = client.scroll(self.name, offset=offset, limit=512, with_vectors=False)
            points.extend({**point.payload, "point_id": point.id} for point in batch)
            if offset is None:
                break
        self.record_ids = {record_id: index for index, record_id in enumerate(dict.fromkeys(point["id"] for point in points))}
        if len(points) != manifest["points"] or len(self.record_ids) != manifest["records"]:
            raise ValueError("Qdrant collection is incomplete")
        with np.load(directory / "ranking-signals.npz", allow_pickle=False) as signals:
            titles = dict(zip(signals["title_names"], signals["title_vectors"], strict=True))
            self.matns = np.full((len(self.record_ids), 1024), np.nan, dtype=np.float32)
            for record_id, vector in zip(signals["matn_ids"], signals["matn_vectors"], strict=True):
                self.matns[self.record_ids[record_id]] = vector
        self.views = {}
        for field in FIELDS:
            fragments = points if field == "all" else [point for point in points if point["field"] == field]
            positions = {point["point_id"]: index for index, point in enumerate(fragments)}
            self.views[field] = (fragments, positions, PILOT["build_title_indexes"](fragments, titles, self.tokenize))

    @lru_cache(maxsize=128)
    def rank(self, query, field):
        points, positions, titles = self.views[field]
        if not points:
            return []
        vector = self.encode(query)
        words = self.tokenize(query)
        token_ids = sorted({self.vocab[word] for word in words if word in self.vocab})

        def scores(channel, search_vector, **options):
            response = self.client.query_points(self.name, query=search_vector, using=channel,
                                                query_filter=self.fields.get(field), limit=len(points),
                                                with_payload=False, **options)
            values = np.zeros(len(points), dtype=np.float32)
            for point in response.points:
                values[positions[point.id]] = point.score
            return values

        e5 = scores("e5", vector.tolist())
        bm25 = (scores("bm25", models.SparseVector(indices=token_ids, values=[1.0] * len(token_ids)), score_threshold=0.0)
                if token_ids else np.zeros(len(points), dtype=np.float32))
        _, bm25_rank, e5_rank = next(PILOT["rank_title_signals"](bm25, e5, titles, words, vector, {"both": ("book", "chapter")}))
        rankings = {"e5_book_chapter": e5_rank, "bm25_book_chapter": bm25_rank}
        candidates = RERANK["document_candidates"](points, rankings, self.record_ids, self.matns @ vector)
        ranked = RERANK["rank"]({"candidates": candidates}, MATN_WEIGHT)
        agreement = {points[i]["id"] for i, _ in bm25_rank} & {points[i]["id"] for i, _ in e5_rank}
        results = []
        for hit in ranked:
            position = hit["point_index"]
            point = points[position]
            results.append({"id": point["id"], "href": hit["href"], "field": hit["field"], "excerpt": hit["excerpt"],
                            "cosine": float(e5[position]), "agreement": point["id"] in agreement})
        return results

    def candidates(self, query, field):
        return [hit for hit in self.rank(query, field) if relevant(hit, MIN_COSINE, require_agreement=True)]

    def search(self, query, field, rerank=None, floor=None):
        matches = rerank_matches(self.candidates(query, field), query, rerank, floor)
        return [{key: hit[key] for key in ("id", "field", "excerpt")} for hit in matches]


class TirmidhiSearch(HadithSearch):
    """Preserve the constructor used by the Tirmidhi benchmark."""

    def __init__(self, client, manifest, directory, model):
        super().__init__(client, manifest, directory, query_encoder(model))


def search_all(searches, query, field, rerank):
    queues = {scope: deque(search.candidates(query, field)) for scope, search in searches.items()}
    pending = {scope: queue for scope, queue in queues.items() if queue}
    matches = []
    # Compare E5 scores at the head of each collection's independently ranked list.
    while pending and len(matches) < MAX_MATCHES:
        scope = max(pending, key=lambda name: pending[name][0]["cosine"])
        matches.append({**pending[scope].popleft(), "collection": scope})
        if not pending[scope]:
            del pending[scope]
    return [{key: hit[key] for key in ("id", "collection", "field", "excerpt")}
            for hit in rerank_matches(matches, query, rerank)]


def open_topic_search(resources, directory, model_path, encode):
    project = Path(__file__).resolve().parents[1]
    prepared = project / "search-data/topics"
    legacy = project / "tmp/library-search/hadith-topics-v1"
    if directory:
        directories = [directory]
    else:
        manifests = sorted(legacy.glob("*/progress.json"), key=lambda file: file.stat().st_mtime, reverse=True)
        directories = [folder for folder in [prepared, *(path.parent for path in manifests)]
                       if (folder / "progress.json").is_file()]
    for path in directories:
        try:
            manifest = read_topic_manifest(path, model_path)
            with ExitStack() as pending:
                client = pending.enter_context(closing(QdrantClient(path=str(path / "qdrant"))))
                search = HadithTopicSearch(client, path, manifest, encode)
                resources.enter_context(pending.pop_all())
            return search
        except Exception as error:
            print(f"Hadith topic index unavailable at {path}: {error}", file=sys.stderr, flush=True)


def serve(searches, reranker, topics=None, catalog=None, *, port=8766):
    health = {scope: {"collection": search.name, "records": len(search.record_ids)}
              for scope, search in searches.items()}
    topic_health = {"collection": topics.name, "points": topics.count} if topics else None

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            target = urlsplit(self.path)
            if target.path == "/health":
                self.reply(200, {**health["tirmidhi"], "collections": health, "minilm": reranker is not None,
                                 "topics": topic_health, "fastingCatalog": catalog.version if catalog else None})
                return
            if target.path == "/search/intents":
                params = parse_qs(target.query)
                query = params.get("q", [""])[0].strip()
                if not query or len(query) > 200:
                    self.reply(400, {"error": "Invalid catalog query"})
                elif not catalog:
                    self.reply(503, {"error": "Catalog index unavailable"})
                else:
                    try:
                        rankings = catalog.rank_candidates(query, params.get("source") == ["1"])
                        self.reply(200, {"version": catalog.version, **rankings})
                    except (OSError, RuntimeError) as error:
                        print(f"Catalog lookup unavailable: {error}", file=sys.stderr, flush=True)
                        self.reply(503, {"error": "Catalog lookup unavailable"})
                return
            if target.path == "/search/topics":
                query = parse_qs(target.query).get("q", [""])[0].strip()
                if not query or len(query) > 200:
                    self.reply(400, {"error": "Invalid topic query"})
                elif topics is None:
                    self.reply(503, {"error": "Hadith topic index is unavailable"})
                else:
                    self.reply(200, topics.search(query))
                return
            if target.path != "/search":
                self.reply(404, {"error": "Unknown endpoint"})
                return
            params = parse_qs(target.query)
            query = params.get("q", [""])[0].strip()
            field = params.get("field", ["all"])[0]
            scope = params.get("scope", ["tirmidhi"])[0]
            rerank = params.get("rerank", ["0"])[0]
            if (not query or len(query) > 200 or field not in FIELDS
                    or (scope != "all" and scope not in searches) or rerank not in ("0", "1")):
                self.reply(400, {"error": "Invalid query, field, scope or rerank option"})
                return
            if rerank == "1" and not reranker:
                self.reply(503, {"error": "MiniLM was not loaded"})
                return
            scorer = reranker if rerank == "1" else None
            if scope == "all":
                self.reply(200, search_all(searches, query, field, scorer))
            else:
                floor = TIRMIDHI_CROSS_FLOOR if scope == "tirmidhi" else None
                self.reply(200, searches[scope].search(query, field, scorer, floor))

        def reply(self, status, payload):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            try:
                self.send_response(status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except ConnectionError:
                pass

    with HTTPServer(("127.0.0.1", port), Handler) as server:
        print(f"Hadith search at http://127.0.0.1:{port} ({', '.join(searches)})", flush=True)
        server.serve_forever()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", required=True, type=Path, help="Tirmidhi index directory")
    parser.add_argument("--collections", type=Path, help="Root directory of the Abu Dawud, Muslim and Bukhari indices")
    parser.add_argument("--topics-index", type=Path, help="Override the automatically selected local hadith topic index")
    parser.add_argument("--catalog-index-root", type=Path, help="Root containing the versioned library intent indices")
    parser.add_argument("--model-path", required=True, type=Path)
    parser.add_argument("--model-dtype", choices=("float32", "float16"),
                        help="E5 inference precision. float16 reduces model memory on CPU")
    parser.add_argument("--port", type=int, default=8766, help="Loopback HTTP port (default: 8766)")
    parser.add_argument("--reranker-path", type=Path)
    parser.add_argument("--onnxruntime-path", type=Path)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")
    directories = {"tirmidhi": args.index}
    if args.collections:
        directories.update({scope: args.collections / scope for scope in EXTRA_COLLECTIONS})
    try:
        manifests = {scope: read_manifest(directory, args.model_path, scope) for scope, directory in directories.items()}
    except ValueError as error:
        parser.error(str(error))
    model, _ = TOOLS["load_model"](args.model_path, dtype=args.model_dtype)
    encode = query_encoder(model)
    reranker = None
    if args.reranker_path:
        if args.onnxruntime_path:
            sys.path.insert(0, str(args.onnxruntime_path.resolve(strict=True)))
        library = runpy.run_path(str(Path(__file__).with_name("benchmark-library-semantic.py")))
        reranker = library["cross_encoder"](args.reranker_path)
    with ExitStack() as resources:
        searches = {}
        for scope, directory in directories.items():
            client = resources.enter_context(closing(QdrantClient(path=str(directory / "qdrant"))))
            searches[scope] = HadithSearch(client, manifests[scope], directory, encode)
        topics = open_topic_search(resources, args.topics_index, args.model_path, encode)
        try:
            catalog = FastingCatalogSearch(Path(__file__).resolve().parents[1], args.model_path, encode, TOOLS,
                                           index_root=args.catalog_index_root)
        except Exception as error:
            print(f"Library intent catalog unavailable: {error}", file=sys.stderr, flush=True)
            catalog = None
        serve(searches, reranker, topics, catalog, port=args.port)


if __name__ == "__main__":
    main()
