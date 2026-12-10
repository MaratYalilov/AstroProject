"""Search the pilot's existing Qdrant index using the shared query encoder."""
from contextlib import closing, contextmanager
from collections import Counter
from functools import lru_cache
import hashlib
import json

from filelock import FileLock
from qdrant_client import QdrantClient, models


class FastingCatalogSearch:
    name = "fasting_intents"

    def __init__(self, project, model_path, encode, tools, *, index_root=None):
        catalog = json.loads((project / "src/data/library-search/fasting-catalog.json").read_bytes())
        self.version = catalog["index"]
        root = index_root or project / "search-data/catalog"
        self.directory = root / self.version
        if index_root is None and not (self.directory / "qdrant/meta.json").is_file():
            self.directory = project / "tmp/library-search/fasting-intents" / self.version
        if model_path.name != catalog["modelRevision"] or not (self.directory / "qdrant/meta.json").is_file():
            raise ValueError("Catalog index or matching E5 model unavailable")
        self.encode = encode
        self.tokenize = tools["russian_tokens"]()
        self.stop = set(self.tokenize(
            'как какой когда сколько можно надо если только уже еще после перед про при без для что чтобы или который '
            'где найти искать хочу подскажите покажите расскажите привести есть именно говорится сказано упоминается '
            'рассказ передача хадис глава рубрика текст аят урок сборник книге книга бухари муслим тирмизи абу дауд'
        ))
        self.words = {e["id"]: set(self.tokenize(' '.join([e["title"], *e["aliases"]]))) for e in catalog["entries"]}
        self.detail_df = Counter(stem for vocab in self.words.values() for stem in vocab)
        self.roles = {}
        own = {e["id"]: {e["title"], *e["aliases"]} for e in catalog["entries"]}
        points = {}
        with self.database() as db:
            offset = None
            while True:
                batch, offset = db.scroll(self.name, offset=offset, limit=256, with_vectors=False)
                for p in batch:
                    phrase = p.payload["text"]
                    ids = p.payload["intents"]
                    points[p.id] = {"text": phrase, "intents": ids}
                    self.roles[p.id] = [(i, phrase in own[i]) for i in ids]
                if offset is None:
                    break
        ordered = [points[i] for i in range(len(points))]
        if hashlib.sha256(json.dumps(ordered, ensure_ascii=False).encode()).hexdigest() != catalog["pointsHash"]:
            raise ValueError("Catalog phrases differ from Qdrant payloads")
        _, self.vocabulary = tools["make_sparse"](ordered, self.tokenize)

    @contextmanager
    def database(self):
        # The benchmark also uses this lock. Release the local database between queries.
        with FileLock(self.directory / "bench.lock", timeout=1), closing(QdrantClient(path=str(self.directory / "qdrant"))) as db:
            yield db

    def ranking(self, hits, explicit):
        best = {}
        for hit in hits:
            for intent, own in self.roles[hit.id]:
                scores = best.setdefault(intent, [0.0, 0.0])
                slot = 0 if own else 1
                scores[slot] = max(scores[slot], hit.score)
        weight = 1 if explicit else 0.5
        ranked = [(i, own + weight * max(0, heading - own)) for i, (own, heading) in best.items()]
        return sorted(ranked, key=lambda pair: (-pair[1], pair[0]))

    def _detail_terms(self, query):
        return {t for t in self.tokenize(query)
                if (len(t) >= 3 or t.isdecimal()) and t not in self.stop
                and 0 < self.detail_df[t] <= len(self.words) // 10}

    @lru_cache(maxsize=128)
    def rank_candidates(self, query, explicit):
        words = sorted({self.vocabulary[w] for w in self.tokenize(query) if w in self.vocabulary})
        if not words:
            return {"e5": [], "bm25": []}
        vector = self.encode(query).tolist()
        with self.database() as db:
            def rank(channel, value):
                hits = db.query_points(self.name, using=channel, query=value, limit=len(self.roles),
                                       with_payload=False).points
                return self.ranking(hits, explicit)
            sparse = rank("bm25", models.SparseVector(indices=words, values=[1.0] * len(words)))
            dense = rank("e5", vector)
        terms = self._detail_terms(query)
        return {
            "e5": [{"id": intent, "score": score, "terms": sorted(terms & self.words[intent])}
                   for intent, score in dense[:3]],
            "bm25": [{"id": intent, "score": score} for intent, score in sparse[:3]],
        }
