"""Test a fixed full-matn bonus after document-level BM25/E5 RRF."""

import argparse
import runpy
from pathlib import Path
from time import perf_counter

import numpy as np
from qdrant_client import models
from qdrant_client.hybrid.fusion import reciprocal_rank_fusion


MATN = runpy.run_path(str(Path(__file__).with_name("benchmark-tirmidhi-matn.py")))
PILOT = MATN["PILOT"]
TOOLS = PILOT["TOOLS"]
WEIGHTS = (0.0, 0.03, 0.06, 0.10, 0.15)

# Expected and explicitly different conditions, verified in the local records.
HOLDOUT = (
    ("Для рта и для носа при омовении набирал одну горсть воды или две? Как делал Пророк?", (28,), ()),
    ("О каком окроплении водой после малого омовения Джибриль сказал Мухаммаду?", (50,), ()),
    ("Жена уже омылась. Где говорится об использовании мужчиной оставшейся после неё воды?", (63, 64), (62,)),
    ("В колодец Буда‘а попадали отходы. Как Пророк ответил на вопрос об омовении его водой?", (66,), (67, 69)),
    ("К воде в пустынной местности подходят звери. Какой объём воды назван в хадисе?", (67,), (66,)),
    ("Что сказано об испускании мочи в воду, которая не течёт, если потом этой водой хотят омыться?", (68,), (69,)),
    ("В каком хадисе Билялю велели повторять фразы азана дважды, а икамы по одному разу?", (193,), (194,)),
    ("Где передан вариант, что слова произносили попарно как при первом призыве, так и при икаме?", (194,), (193,)),
    ("Ждал ли муэдзин выхода имама, прежде чем объявлять начало молитвы?", (202,), (199,)),
    ("Что сказал Пророк о плате человеку, которого назначают звать людей на молитву?", (209,), (207,)),
    ("Что передано о мольбе в промежутке от азана до объявления начала молитвы?", (212,), (211,)),
    ("Какая награда обещана за совпадение нашего «амин» со словами ангелов?", (250,), ()),
    ("При опускании в суджуд что касалось земли раньше: ладони или колени?", (268,), ()),
    ("Пришёл в мечеть и ещё не успел сесть. Сколько ракаатов велено сделать перед тем, как сесть?", (316,), (314, 315)),
    ("Намаз уже начался. Почему не надо бежать и что делать с пропущенными ракаатами?", (327,), ()),
    ("Где сказано о четырёх ракаатах до зухра и двух после него?", (414, 424), (429, 430)),
    ("Пророк проспал добровольную ночную молитву. Сколько ракаатов он совершал вместо неё днём?", (445,), (177, 178)),
    ("Кто пришёл с признанием о близости с женой в Рамадан и получил корзину фиников?", (724,), (723,)),
    ("Где сказано, что решение поститься нужно принять ещё до появления зари?", (730,), ()),
    ("В каком хадисе соблюдающему добровольную уразу дали выбор продолжать её или прервать?", (732,), (730,)),
    ("За пост в какой день обещано прощение грехов и предыдущего, и следующего года?", (749,), (752,)),
    ("Что передано о прощении грехов только предыдущего года за пост в день Ашура?", (752,), (749,)),
    ("Почему в хадисе запрещают соединять дни поста без ночного разговения, хотя Пророк так делал?", (778,), (767, 768)),
    ("Анас приготовился к поездке в Рамадан. Поел ли он до того, как сел верхом?", (799,), (710,)),
)

OUTSIDE = (
    ("В Мина, когда было много людей и не было опасности, сколько ракаатов совершил Пророк?", 882),
    ("Почему Зайд ибн Аркам однажды произнёс пять такбиров над умершим?", 1023),
    ("Сколько раз окликнуть хозяина стада, прежде чем доить животное, если никто не отвечает?", 1296),
    ("С какой ноги начинать обуваться, а с какой снимать сандалии?", 1779),
    ("Что Фатиме велели произносить перед сном, когда она просила слугу из-за мозолей?", 3408),
    ("Какие три варианта искупления предложены Ка‘бу, который побрил голову во время ихрама?", 953),
)


def make_cases(path, included):
    def href(number):
        return f"/library/tirmidhi/{number}"

    saved = TOOLS["read_json"](path / "matn-comparison.json")["methods"]["full_matn"]["cases"]
    previous = {query: [href(number) for number in distractors] for query, _, _, distractors in PILOT["CASES"]}
    calibration = [{"query": row["query"], "expected": row["expected_hrefs"],
                    "distractors": previous.get(row["query"], [])} for row in saved if row["expected_hrefs"]]
    holdout = [{"query": query, "expected": [href(n) for n in expected], "distractors": [href(n) for n in distractors]}
               for query, expected, distractors in HOLDOUT]
    neighbors = [{"query": query, "expected": [], "distractors": [], "outside_source": href(number)}
                 for query, number in OUTSIDE]
    assert all(set(case["expected"]) <= included for case in calibration + holdout)
    assert all(case["outside_source"] not in included for case in neighbors)
    assert not {row["query"] for row in saved} & {row["query"] for row in holdout + neighbors}
    return {"calibration": calibration, "holdout": holdout, "outside": neighbors}


def document_candidates(points, rankings, document_ids, matn_scores):
    source, channels = {}, []
    for method in ("e5_book_chapter", "bm25_book_chapter"):
        channel = []
        for index, score in PILOT["unique_records"](points, rankings[method], PILOT["LIMIT"]):
            document = document_ids[points[index]["id"]]
            source.setdefault(document, index)
            channel.append(models.ScoredPoint(id=document, version=0, score=score))
        channels.append(channel)
    fused = reciprocal_rank_fusion(channels, limit=2 * PILOT["LIMIT"], ranking_constant_k=TOOLS["RRF_K"])
    scores = matn_scores[[int(hit.id) for hit in fused]]
    available = np.isfinite(scores)
    scaled = np.zeros(len(scores))
    if available.any():
        scaled[available] = TOOLS["unit_range"](scores[available])
    candidates = []
    for hit, scaled_score in zip(fused, scaled, strict=True):
        point = points[source[int(hit.id)]]
        cosine = float(matn_scores[int(hit.id)])
        candidates.append({"href": point["href"], "field": point["field"], "excerpt": point["text"], "point_index": source[int(hit.id)],
                           "rrf": hit.score, "matn_cosine": cosine if np.isfinite(cosine) else None, "matn_scaled": float(scaled_score)})
    return candidates


def rank(case, weight):
    base = case["candidates"][0]["rrf"]
    return sorted(case["candidates"], key=lambda hit: -(hit["rrf"] + weight * base * hit["matn_scaled"]))


def position(case, ranked):
    return next((index for index, hit in enumerate(ranked, 1) if hit["href"] in case["expected"]), 0)


def evaluate(cases, weight):
    top1 = top5 = top10 = in_candidates = gained = lost = near_first = near_five = introduced_near = promoted_near = 0
    reciprocal = 0.0
    for case in cases:
        ranked = rank(case, weight)
        first = position(case, ranked)
        previous = position(case, case["candidates"])
        top1 += first == 1
        top5 += 0 < first <= 5
        top10 += 0 < first <= 10
        in_candidates += first > 0
        gained += 0 < first <= 5 and (previous == 0 or previous > 5)
        lost += 0 < previous <= 5 and (first == 0 or first > 5)
        distractors = set(case["distractors"])
        baseline_distractors = {hit["href"] for hit in case["candidates"][:5]} & distractors
        ranked_distractors = {hit["href"] for hit in ranked[:5]} & distractors
        near_first += ranked[0]["href"] in distractors
        near_five += bool(ranked_distractors)
        introduced_near += bool(ranked_distractors - baseline_distractors)
        promoted_near += ranked[0]["href"] in distractors and case["candidates"][0]["href"] not in distractors
        reciprocal += 1 / first if 0 < first <= 10 else 0.0
    return {"cases": len(cases), "in_candidates": in_candidates, "hit_at_1": top1, "hit_at_5": top5, "hit_at_10": top10,
            "gained_at_5": gained, "lost_at_5": lost, "distractor_at_1": near_first, "distractor_at_5": near_five,
            "new_distractor_at_5": introduced_near, "new_distractor_at_1": promoted_near,
            "mrr_at_10": round(reciprocal / len(cases), 6)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pilot", required=True, type=Path)
    parser.add_argument("--model-path", required=True, type=Path)
    args = parser.parse_args()

    model, snapshot = TOOLS["load_model"](args.model_path)
    records, points, titles, vectors = PILOT["encode_corpus"](args.pilot, model, snapshot, cache_only=True)
    fragments, fragment_vectors, chunks, full = MATN["make_representations"](records, points, vectors, model.tokenizer)
    _, matn_vectors, _ = MATN["encode_matn"](model, snapshot, args.pilot, chunks, full, cache_only=True)
    cases = make_cases(args.pilot, {point["href"] for point in full})
    selected = cases["calibration"] + cases["holdout"] + cases["outside"]
    tokenize = TOOLS["russian_tokens"]()
    sparse, vocabulary = TOOLS["make_sparse"](fragments, tokenize)
    title_vectors = dict(zip(titles, vectors[len(points):], strict=True))
    title_index = PILOT["build_title_indexes"](fragments, title_vectors, tokenize)
    document_ids = {point["id"]: index for index, point in enumerate(full)}
    start = perf_counter()
    queries = model.encode([TOOLS["QUERY_PREFIX"] + case["query"] for case in selected], normalize_embeddings=True, batch_size=12)
    embedding_seconds = perf_counter() - start
    start = perf_counter()
    for case, query_vector in zip(selected, queries, strict=True):
        tokens = tokenize(case["query"])
        lexical = TOOLS["sparse_scores"](sparse, vocabulary, tokens)
        ranks = PILOT["compare_titles"](lexical, fragment_vectors @ query_vector, title_index, tokens, query_vector)
        case["candidates"] = document_candidates(fragments, ranks, document_ids, matn_vectors @ query_vector)
    ranking_seconds = perf_counter() - start

    calibration = {weight: evaluate(cases["calibration"], weight) for weight in WEIGHTS}
    allowed = [weight for weight, scores in calibration.items()
               if not (scores["lost_at_5"] or scores["new_distractor_at_5"] or scores["new_distractor_at_1"])]
    best = max(allowed, key=lambda weight: (calibration[weight]["hit_at_1"], calibration[weight]["mrr_at_10"], -weight))
    holdout = {weight: evaluate(cases["holdout"], weight) for weight in WEIGHTS}
    for case in selected:
        case["rankings"] = {weight: [hit["href"] for hit in rank(case, weight)] for weight in WEIGHTS}
        assert all(set(order) == {hit["href"] for hit in case["candidates"]} for order in case["rankings"].values())

    report = {"records": len(full), "fragments": len(fragments), "model_revision": Path(snapshot).name,
              "chosen_weight": best, "calibration": calibration, "holdout": holdout, "cases": cases,
              "timings": {"embedding_seconds": round(embedding_seconds, 3), "ranking_seconds": round(ranking_seconds, 3)}}
    TOOLS["save_json"](args.pilot / "matn-rerank.json", report)
    print("Chosen weight:", best)
    print("Calibration:", calibration)
    print("Holdout:", holdout)


if __name__ == "__main__":
    main()
