"""Evaluate Russian search on the complete Tirmidhi books 1, 2 and 8."""

import argparse
import hashlib
import json
import os
import runpy
import subprocess
from pathlib import Path
from statistics import median
from time import perf_counter

import numpy as np


ROOT = Path(__file__).resolve().parents[1]
BOOKS = (1, 2, 8)
SOURCE = ROOT / "src/data/hadis/tirmidhi_hutba.json"
TOOLS = runpy.run_path(str(ROOT / "scripts/benchmark-hadith-two-vectors.py"))
LIMIT = TOOLS["TOP_CHUNKS"]
RERANK_LIMIT = 12

# Labels describe verified matches in the selected books. Other hits can be relevant.
CASES = (
    ("Проснулся ночью. Можно ли сразу опустить руку в посуду с водой?", "new", [24], []),
    ("Умм Саляма заплетала волосы. Надо ли развязывать косы перед купанием после близости?", "new", [105], []),
    ("Пёс лизнул миску. Сколько раз её промыть?", "new", [91], []),
    ("Сколько суток в поездке можно протирать кожаные носки?", "new", [95, 96], []),
    ("Чем очиститься перед молитвой, если воду долго не удаётся найти?", "new", [124], []),
    ("Продолжать ли молиться, если кровотечение не связано с месячными?", "new", [125], [130]),
    ("Надо ли восполнять намазы, пропущенные из-за месячных?", "new", [130, 787], [125]),
    ("Аиша отказалась принести циновку из мечети из-за месячных", "new", [134], []),
    ("Если в поездке нас двое, кто должен встать впереди и вести молитву?", "new", [205], []),
    ("Имам встал после двух ракаатов и забыл сесть. Как он исправил ошибку?", "new", [364, 365], []),
    ("Женщина заметила ошибку имама. Как подать ему знак?", "new", [369], []),
    ("Есть ли другая добровольная молитва после рассвета, кроме двух ракаатов?", "new", [419], []),
    ("Перед Рамаданом не уверены, начался ли месяц. Что передал Аммар?", "new", [686], []),
    ("Услышал ранний азан Биляля. Можно ли ещё поесть до рассвета?", "new", [706], [703, 704]),
    ("Сколько времени между трапезой перед рассветом и молитвой?", "new", [703, 704], [706]),
    ("Пост тяжело давался в дороге, и Пророк выпил воду у всех на виду", "new", [710], []),
    ("В Рамадан путник чувствует себя хорошо. Говорится ли о дозволении продолжать пост?", "new", [711, 712, 713], [710]),
    ("Вызвал рвоту сам. Нужно ли наверстать этот день поста?", "new", [720], [719]),
    ("Утро наступило до купания после близости. Можно ли продолжать пост?", "new", [779], []),
    ("Взялся поститься только в пятницу и не держит пост в соседние дни", "new", [743], [742]),
    ("омовение без воды", "regression", [124], []),
    ("что делать если проспал намаз", "regression", [177, 178], [445]),
    ("три пригоршни воды", "regression", [105], []),
    ("азан Биляля", "regression", [706], []),
    ("чтение пятидесяти аятов", "regression", [703, 704], []),
    ("милостыня с украденных трофеев", "regression", [1], []),
    ("какие слова читать после утреннего азана", "neighbor", [], [703, 704, 705, 706]),
    ("В какое время лучше выплачивать закят аль-фитр?", "neighbor", [], [771, 772, 802]),
)

NODE_CORPUS = """
const { collections, indexes, recordPath } = load('src/lib/hadith/collections.ts');
const source = collections.find(item => item.collection === 'tirmidhi');
const books = new Map(source.books.map(book => [book.id, book.title_ru]));
const chapters = new Map(source.chapters.map(chapter => [chapter.id, chapter.title_ru]));
const selected = new Set(input);
return indexes.get('tirmidhi').search.filter(({record}) => selected.has(record.book_id)).map(({record, fragments}) => ({
  id: record.id, number: String(record.hadith_numbers[0]), href: benchmarkHref(recordPath(source, record)),
  book_id: record.book_id, book: books.get(record.book_id), chapter_id: record.chapter_id,
  chapter: chapters.get(record.chapter_id) ?? '',
  fragments: fragments.filter(fragment => fragment.language === 'ru').map(({field, body}) => ({field, body})),
}));
"""
NODE_BASELINE = """
const { searchLibrary } = load('src/lib/hadith/reader.ts');
const allowed = new Set(input.ids);
return input.queries.map(query => {
  const hits = [];
  for (let page = 1; ; page++) {
    const result = searchLibrary(query, 'tirmidhi', page, '', 'hadith');
    hits.push(...result.hits.filter(hit => allowed.has(hit.id)));
    if (hits.length >= 10 || page * 30 >= result.total) break;
  }
  return hits.slice(0, 10).map(hit => ({number: hit.numbers.split(',')[0], href: benchmarkHref(hit.href),
    field: hit.matched_field, excerpt: hit.snippet}));
});
"""


def node(body, value):
    script = f"""import {{ load }} from './scripts/load-project-module.mjs';
const input = {json.dumps(value)};
// Archived control cases identify narrations by collection and numbered variant.
function benchmarkHref(href) {{
  const [path, anchor] = href.split('#hadith-');
  return anchor ? path.split('/').slice(0, 3).join('/') + '/' + anchor : href;
}}
const main = () => {{
{body}
}};
console.log(JSON.stringify(main()));
"""
    run = subprocess.run(["node", "--input-type=module"], input=script, cwd=ROOT,
                         capture_output=True, encoding="utf-8", check=False)
    if run.returncode:
        raise RuntimeError(run.stderr)
    return json.loads(run.stdout)


def make_points(records, tokenizer, *, full_matn_tokens=None):
    full_matn_tokens = full_matn_tokens or {}
    points = []
    for record in records:
        metadata = {key: value for key, value in record.items() if key != "fragments"}
        for fragment_id, fragment in enumerate(record["fragments"]):
            body = " ".join(fragment["body"].split())
            if fragment["field"] == "text" and record["id"] in full_matn_tokens:
                passages = [(0, full_matn_tokens[record["id"]], body)]
            else:
                passages = TOOLS["split_passage"](body, tokenizer)
            for start, stop, text in passages:
                points.append({**metadata, "fragment_id": fragment_id, "field": fragment["field"],
                               "token_range": [start, stop], "text": text})
    return points


def encode_corpus(output, model, snapshot, *, cache_only=False):
    records = node(NODE_CORPUS, BOOKS)
    points = make_points(records, model.tokenizer)
    titles = sorted({point[key] for point in points for key in ("book", "chapter")} - {""})
    texts = [point["text"] for point in points] + titles
    metadata = {
        "source_sha256": hashlib.sha256(SOURCE.read_bytes()).hexdigest(),
        "text_sha256": hashlib.sha256(json.dumps(texts, ensure_ascii=False).encode()).hexdigest(),
        "model_revision": Path(snapshot).name, "max_sequence": model.max_seq_length,
        "books": BOOKS, "records": len(records), "points": len(points), "titles": len(titles),
        "window": TOOLS["WINDOW"], "overlap": TOOLS["OVERLAP"],
    }
    cache = output / "embeddings.npz"
    fingerprint = json.dumps(metadata, sort_keys=True)
    if cache.exists():
        with np.load(cache, allow_pickle=False) as saved:
            if saved["fingerprint"].item() == fingerprint:
                print(f"Reusing {len(texts)} embeddings", flush=True)
                return records, points, titles, saved["vectors"]
    if cache_only:
        raise ValueError(f"No embeddings matching the current corpus and model in {cache}")
    print(f"Encoding {len(points)} points and {len(titles)} titles from {len(records)} records", flush=True)
    start = perf_counter()
    vectors = model.encode(texts, normalize_embeddings=True, batch_size=16, show_progress_bar=True)
    temporary = output / "embeddings.partial.npz"
    np.savez(temporary, fingerprint=fingerprint, vectors=vectors)
    os.replace(temporary, cache)
    TOOLS["save_json"](output / "corpus.json", {**metadata, "encoding_seconds": round(perf_counter() - start, 1)})
    return records, points, titles, vectors


def open_index(output, points, sparse, dense, *, collection_prefix="tirmidhi"):
    from qdrant_client import QdrantClient, models

    corpus = TOOLS["read_json"](output / "corpus.json")
    fingerprint = hashlib.sha256(json.dumps(corpus, sort_keys=True).encode()).hexdigest()[:12]
    name = f"{collection_prefix}_{fingerprint}"
    client = QdrantClient(path=str(output / "qdrant"))
    if not client.collection_exists(name):
        client.create_collection(name, vectors_config={
            "e5": models.VectorParams(size=dense.shape[1], distance=models.Distance.COSINE),
        }, sparse_vectors_config={"bm25": models.SparseVectorParams()})
    if client.count(name, exact=True).count != len(points):
        for start in range(0, len(points), 96):
            batch = []
            for index in range(start, min(start + 96, len(points))):
                row = sparse.getrow(index)
                vector = models.SparseVector(indices=row.indices.tolist(), values=row.data.tolist())
                batch.append(models.PointStruct(id=index, vector={"e5": dense[index].tolist(), "bm25": vector},
                                               payload=points[index]))
            client.upsert(name, batch, wait=True)
    if client.count(name, exact=True).count != len(points):
        raise ValueError("Qdrant point count does not match the corpus")
    return client, name


def qdrant_rankings(client, collection, vector, token_ids, field=None):
    from qdrant_client import models

    filter_ = models.Filter(must=[models.FieldCondition(key="field", match=models.MatchValue(value=field))]) if field else None
    dense = models.Prefetch(query=vector.tolist(), using="e5", limit=LIMIT, filter=filter_)
    sparse = models.Prefetch(query=models.SparseVector(indices=token_ids, values=[1.0] * len(token_ids)),
                            using="bm25", limit=LIMIT, score_threshold=0.0, filter=filter_) if token_ids else None

    def retrieve(**options):
        response = client.query_points(collection, with_payload=False, **options)
        return [(int(point.id), point.score) for point in response.points]

    rankings = {"e5": retrieve(query=dense.query, using="e5", limit=LIMIT, query_filter=filter_), "bm25": []}
    if sparse:
        rankings["bm25"] = retrieve(query=sparse.query, using="bm25", score_threshold=0.0,
                                    limit=LIMIT, query_filter=filter_)
    prefetch = [dense, sparse] if sparse else [dense]
    rankings["rrf"] = retrieve(prefetch=prefetch, query=models.RrfQuery(rrf=models.Rrf(k=TOOLS["RRF_K"])), limit=2 * LIMIT)
    rankings["dbsf"] = retrieve(prefetch=prefetch, query=models.FusionQuery(fusion=models.Fusion.DBSF), limit=2 * LIMIT)
    return rankings


def build_title_indexes(points, title_vectors, tokenize):
    indexes = {}
    for field in ("book", "chapter"):
        titles = sorted({point[field] for point in points} - {""})
        positions = {title: position for position, title in enumerate(titles, start=1)}
        projection = np.array([positions.get(point[field], 0) for point in points])
        sparse, vocabulary = TOOLS["make_sparse"]([{"text": title} for title in titles], tokenize)
        dense = np.stack([title_vectors[title] for title in titles])
        indexes[field] = (sparse, vocabulary, dense, projection)
    return indexes


def rank_title_signals(body_bm25, body_e5, title_indexes, tokens, query_vector, fields):
    normalize = TOOLS["unit_range"]
    adjustment = {}
    for field, (matrix, vocabulary, vectors, projection) in title_indexes.items():
        weight = TOOLS["HEADING_WEIGHTS"][field]
        lexical = TOOLS["sparse_scores"](matrix, vocabulary, tokens)
        adjustment[field] = (weight * np.r_[0.0, normalize(lexical)][projection],
                             weight * np.r_[0.0, normalize(vectors @ query_vector)][projection])
    base_bm25, base_e5 = normalize(body_bm25), normalize(body_e5)
    for name, selected in fields.items():
        sparse = base_bm25 + sum(adjustment[field][0] for field in selected)
        dense = base_e5 + sum(adjustment[field][1] for field in selected)
        yield name, TOOLS["top_chunks"](sparse, positive_only=True), TOOLS["top_chunks"](dense)


def compare_titles(body_bm25, body_e5, title_indexes, tokens, query_vector):
    from qdrant_client import models
    from qdrant_client.hybrid.fusion import distribution_based_score_fusion, reciprocal_rank_fusion

    results = {}
    variants = {"body": (), "book": ("book",), "chapter": ("chapter",), "book_chapter": ("book", "chapter")}
    for name, bm25, e5 in rank_title_signals(body_bm25, body_e5, title_indexes, tokens, query_vector, variants):
        # Fusion updates scores in place, so each method gets its own lists.
        def channels():
            return [[models.ScoredPoint(id=index, score=score, version=0) for index, score in ranking]
                    for ranking in (e5, bm25)]

        rrf = reciprocal_rank_fusion(channels(), limit=2 * LIMIT, ranking_constant_k=TOOLS["RRF_K"])
        dbsf = distribution_based_score_fusion(channels(), limit=2 * LIMIT)
        for method, ranking in {"bm25": bm25, "e5": e5, "rrf": [(p.id, p.score) for p in rrf],
                               "dbsf": [(p.id, p.score) for p in dbsf]}.items():
            results[f"{method}_{name}"] = ranking
    return results


def unique_records(points, ranking, limit):
    seen, results = set(), []
    for point_id, score in ranking:
        point = points[point_id]
        if point["id"] not in seen:
            seen.add(point["id"])
            results.append((point_id, score))
            if len(results) == limit:
                break
    return results


def excerpts(points, ranking, limit=10):
    return [{**{key: points[index][key] for key in ("number", "href", "field", "book", "chapter")},
             "point": index, "score": score, "excerpt": points[index]["text"]}
            for index, score in unique_records(points, ranking, limit)]


def rerank(query, points, rankings, scorer):
    methods = ("rrf", "dbsf", "rrf_book_chapter", "dbsf_book_chapter")
    heads = {method: unique_records(points, rankings[method], RERANK_LIMIT) for method in methods}
    indexes = sorted({index for head in heads.values() for index, _ in head})
    scores = dict(zip(indexes, scorer(query, [points[index]["text"] for index in indexes]), strict=True))
    return {f"{method}_minilm": sorted(((index, scores[index]) for index, _ in head), key=lambda hit: -hit[1])
            for method, head in heads.items()}


def summarize(rows):
    methods = rows[0]["rankings"].keys()
    summary = {}
    def reaches(ranking, labels, limit):
        return bool({int(hit["number"]) for hit in ranking[:limit]} & set(labels))

    for kind in ("new", "regression", "neighbor"):
        cases = [case for case in rows if case["kind"] == kind]
        summary[kind] = {"cases": len(cases), "methods": {method: {
            **{f"hit_at_{k}": sum(reaches(case["rankings"][method], case["expected"], k) for case in cases) for k in (1, 5, 10)},
            "marked_distractor_at_5": sum(reaches(case["rankings"][method], case["distractors"], 5) for case in cases),
            "empty": sum(not case["rankings"][method] for case in cases),
        } for method in methods}}
    return summary


def evaluate(args, model, records, points, titles, vectors):
    tokenize = TOOLS["russian_tokens"]()
    sparse, vocabulary = TOOLS["make_sparse"](points, tokenize)
    dense = vectors[:len(points)]
    assert np.isfinite(dense).all() and np.allclose(np.linalg.norm(dense, axis=1), 1.0, atol=1e-5)
    assert (sparse.getnnz(axis=1) > 0).all()
    titles_index = build_title_indexes(points, dict(zip(titles, vectors[len(points):], strict=True)), tokenize)
    client, name = open_index(args.output, points, sparse, dense)
    ids = [record["id"] for record in records]
    queries = [case[0] for case in CASES]
    number_queries = ["1", "124", "706"]
    baseline = node(NODE_BASELINE, {"ids": ids, "queries": queries + number_queries})
    for number, hits in zip(number_queries, baseline[len(CASES):], strict=True):
        if not hits or hits[0]["number"] != number or hits[0]["field"] != "number":
            raise ValueError(f"Unexpected number result: {number}")
    start = perf_counter()
    queries_e5 = model.encode([TOOLS["QUERY_PREFIX"] + query for query in queries], normalize_embeddings=True, batch_size=12)
    query_encoding_seconds = perf_counter() - start
    scorer = runpy.run_path(str(ROOT / "scripts/benchmark-library-semantic.py"))["cross_encoder"](args.reranker_path) if args.reranker_path else None
    rows, retrieval_ms, rerank_ms = [], [], []
    for (query, kind, expected, distractors), current, vector in zip(CASES, baseline[:len(CASES)], queries_e5, strict=True):
        tokens = tokenize(query)
        token_ids = sorted({vocabulary[token] for token in tokens if token in vocabulary})
        start = perf_counter()
        native = qdrant_rankings(client, name, vector, token_ids)
        retrieval_ms.append((perf_counter() - start) * 1000)
        ranking = {**native, **compare_titles(TOOLS["sparse_scores"](sparse, vocabulary, tokens), dense @ vector, titles_index, tokens, vector)}
        if scorer:
            start = perf_counter()
            ranking.update(rerank(query, points, ranking, scorer))
            rerank_ms.append((perf_counter() - start) * 1000)
        rows.append({"query": query, "kind": kind, "expected": expected, "distractors": distractors,
                     "expected_in_candidates": {method: sorted({int(points[i]["number"]) for i, _ in order} & set(expected))
                                                for method, order in native.items()},
                     "rankings": {"current": current, **{method: excerpts(points, order) for method, order in ranking.items()}}})
    # Exercise field filters on the same indexed points rather than indexing a second corpus.
    query_number = queries.index("омовение без воды")
    conditions = sorted({vocabulary[token] for token in tokenize(queries[query_number]) if token in vocabulary})
    field_results = {}
    for field in ("text", "explanation"):
        ranked = qdrant_rankings(client, name, queries_e5[query_number], conditions, field)
        assert all(points[index]["field"] == field for hits in ranked.values() for index, _ in hits)
        field_results[field] = excerpts(points, ranked["rrf"], 3)
    client.close()
    TOOLS["save_json"](args.output / "results.json", {
        "summary": summarize(rows), "cases": rows, "collection": name,
        "exact_number_controls": dict(zip(number_queries, baseline[len(CASES):], strict=True)),
        "field_controls": {"query": queries[query_number], "results": field_results},
        "parameters": {"bm25_k1": TOOLS["K1"], "bm25_b": TOOLS["B"], "top_chunks": LIMIT,
                       "rrf_k": TOOLS["RRF_K"], "heading_weights": TOOLS["HEADING_WEIGHTS"],
                       "rerank_limit": RERANK_LIMIT if scorer else None, "reranker": str(args.reranker_path) if scorer else None},
        "timings": {"e5_query_encoding_seconds": round(query_encoding_seconds, 3),
                    "four_qdrant_queries_median_ms": round(median(retrieval_ms), 2),
                    "four_reranks_median_ms": round(median(rerank_ms), 2) if rerank_ms else None},
    })
    print(f"Evaluated {len(rows)} queries. See {args.output / 'results.json'}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--model-path", type=Path, required=True)
    parser.add_argument("--reranker-path", type=Path)
    parser.add_argument("--encode-only", action="store_true")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    model, snapshot = TOOLS["load_model"](args.model_path)
    corpus = encode_corpus(args.output, model, snapshot)
    if not args.encode_only:
        evaluate(args, model, *corpus)


if __name__ == "__main__":
    main()
