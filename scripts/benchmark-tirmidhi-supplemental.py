"""Calibrate and test a fallback to the cached Tirmidhi hybrid index."""

import argparse
import runpy
from pathlib import Path
from time import perf_counter


PILOT = runpy.run_path(str(Path(__file__).with_name("benchmark-tirmidhi-hybrid.py")))
TOOLS = PILOT["TOOLS"]
RESULT_LIMIT = 5

# These questions require a source outside the three books indexed by the pilot.
CALIBRATION_OUTSIDE = (
    ("Каким словам кунута в витре Пророк научил аль-Хасана ибн Али?", 464),
    ("Какую молитву совершают, когда нужно попросить Аллаха о важном деле?", 479),
    ("Когда перед праздничной молитвой надо выдать закят аль-фитр?", 677),
    ("Как омывали умершую дочь Пророка и что добавляли в воду в последний раз?", 990),
    ("Как Пророк помолился за ан-Наджаши, когда узнал о его смерти?", 1039),
    ("Какие кожаные носки можно надеть в ихраме, если сандалий нет?", 834),
    ("По сколько ракаатов читали в пути в полдень и после полудня и молились ли до или после них?", 544),
    ("Что возвращает покупатель вместе с животным, если его намеренно не доили перед продажей?", 1251),
)

HOLDOUT_POSITIVE = (
    ("Взяли в море мало питьевой воды. Подойдёт ли солёная для очищения перед намазом?", (69,)),
    ("Откроются ли восемь дверей Рая за свидетельство, произнесённое после малого омовения?", (55,)),
    ("Из одной ёмкости купались супруги после близости. Где об этом рассказано?", (62,)),
    ("Как велели очистить место в мечети, куда помочился бедуин?", (147,)),
    ("Женщины расходились после ранней молитвы и их нельзя было узнать в темноте", (153,)),
    ("Зной усилился к полудню. Следует ли подождать прохлады перед намазом?", (157, 158)),
    ("Какая мольба после призыва к молитве связана с обещанием заступничества?", (211,)),
    ("Что просил Пророк у входа в мечеть в отличие от выхода из неё?", (314, 315)),
    ("Что сказано Али о том, чтобы опираться на пятки между двумя суджудами?", (282,)),
    ("Зачем вставать и есть перед рассветом, если можно поститься без этого?", (708, 709)),
    ("Забыл про уразу и сделал глоток. Нужно ли теперь прекратить держать пост?", (721, 722)),
    ("Передано ли послабление в Рамадан ожидающей ребёнка и кормящей матери?", (715,)),
    ("Разрешено ли держать пост в Ураза-байрам и Курбан-байрам?", (771, 772)),
    ("Дома муж. Нужно ли получить его разрешение на необязательный пост?", (782,)),
)

HOLDOUT_OUTSIDE = (
    ("Какую мольбу истихары читать после двух ракаатов, когда нужно принять решение?", 480),
    ("Опоздал на пятничную проповедь. Что сказал Пророк пришедшему, который ещё не молился?", 510),
    ("Сколько дополнительных такбиров в каждом из двух ракаатов праздничной молитвы?", 536),
    ("Какова норма закята с отары овец от сорока до ста двадцати голов?", 621),
    ("Что должен дать нуждающимся паломник, которому пришлось обрить голову из-за вшей?", 953),
    ("Какое омовение нужно тому, кто обмыл умершего, и тому, кто его нёс?", 993),
    ("Можно ли молиться после обхода Каабы, если уже совершил аср?", 868),
    ("Сколько такбиров произносят при молитве джаназа?", 1022),
)

GUARDS = (
    ("омовение без воды", ("/library/tirmidhi/124",)),
    ("азан Биляля", ("/library/bukhari/7247",)),
    ("милостыня с украденных трофеев", ("/library/tirmidhi/1",)),
    ("2788a", ("/library/muslim/2788a",)),
    ("номер 706", ()),
    ("2:255", ()),
    ("13:94", ()),
)

NODE_CURRENT = """
const { searchLibrary } = load('src/lib/hadith/reader.ts');
const { verseAddressKey } = load('src/lib/hadith/searchText.ts');
const { collections, recordPath } = load('src/lib/hadith/collections.ts');
const tirmidhi = collections.find(item => item.collection === 'tirmidhi');
const sources = input.referenceNumbers.map(number => {
  const record = tirmidhi.records.find(item => item.hadith_numbers.includes(number));
  if (!record) throw new Error(`Missing control number ${number}`);
  return [number, { book: record.book_id, href: benchmarkHref(recordPath(tirmidhi, record)) }];
});
const queries = input.queries.map(query => {
  const result = searchLibrary(query, '', 1, '', 'hadith');
  const exact = verseAddressKey(query) !== undefined || /^\\s*(?:(?:номер|№|#)\\s*)?\\d+[a-z]*\\s*$/iu.test(query);
  return { total: result.total, eligible: !exact && /\\p{Script=Cyrillic}/u.test(query) && result.total === 0,
    hits: result.hits.slice(0, 5).map(hit => ({ href: benchmarkHref(hit.href), field: hit.matched_field, excerpt: hit.snippet })) };
});
return { sources: Object.fromEntries(sources), queries };
"""


def collect_cases():
    calibration = [{"query": query, "expected": numbers, "outside": None, "split": "calibration"}
                   for query, kind, numbers, _ in PILOT["CASES"] if kind == "new"]
    holdout = [{"query": query, "expected": numbers, "outside": None, "split": "holdout"}
               for query, numbers in HOLDOUT_POSITIVE]
    for split, items in (("calibration", CALIBRATION_OUTSIDE), ("holdout", HOLDOUT_OUTSIDE)):
        rows = calibration if split == "calibration" else holdout
        rows.extend({"query": query, "expected": (), "outside": number, "split": split} for query, number in items)
    return calibration + holdout


def candidate_lists(model, rows, points, titles, vectors, scorer):
    dense = vectors[:len(points)]
    tokenize = TOOLS["russian_tokens"]()
    sparse, vocabulary = TOOLS["make_sparse"](points, tokenize)
    title_index = PILOT["build_title_indexes"](points, dict(zip(titles, vectors[len(points):], strict=True)), tokenize)
    eligible = [row for row in rows if row["current"]["eligible"]]
    queries = [TOOLS["QUERY_PREFIX"] + row["query"] for row in eligible]
    start = perf_counter()
    query_vectors = model.encode(queries, normalize_embeddings=True, batch_size=12)
    encoding_seconds = perf_counter() - start
    start = perf_counter()
    filter_seconds = 0.0
    for row, vector in zip(eligible, query_vectors, strict=True):
        tokens = tokenize(row["query"])
        similarities = dense @ vector
        lexical = TOOLS["sparse_scores"](sparse, vocabulary, tokens)
        ranks = PILOT["compare_titles"](lexical, similarities, title_index, tokens, vector)
        bm25 = {points[index]["id"] for index, _ in ranks["bm25_book_chapter"]}
        e5 = {points[index]["id"] for index, _ in ranks["e5_book_chapter"]}
        row["candidates"] = [
            {"href": points[index]["href"], "field": points[index]["field"], "point": index,
             "excerpt": points[index]["text"], "cosine": float(similarities[index]), "rrf": score,
             "agreement": points[index]["id"] in bm25 and points[index]["id"] in e5}
            for index, score in PILOT["unique_records"](points, ranks["rrf_book_chapter"], 2 * PILOT["LIMIT"])
        ]
        if scorer:
            head = row["candidates"][:PILOT["RERANK_LIMIT"]]
            filter_start = perf_counter()
            scores = scorer(row["query"], [hit["excerpt"] for hit in head])
            filter_seconds += perf_counter() - filter_start
            for hit, score in zip(head, scores, strict=True):
                hit["minilm"] = score
    return {"encoded_queries": len(eligible), "query_encoding_seconds": round(encoding_seconds, 3),
            "ranking_seconds": round(perf_counter() - start - filter_seconds, 3),
            "minilm_seconds": round(filter_seconds, 3) if scorer else None}


def visible_hits(row, threshold=None, agreement=False, score="cosine"):
    if threshold is None or not row["current"]["eligible"]:
        return row["current"]["hits"]
    eligible = (hit for hit in row["candidates"] if score in hit and hit[score] > threshold
                and (not agreement or hit["agreement"]))
    results = []
    for hit in eligible:
        results.append(hit)
        if len(results) == RESULT_LIMIT:
            break
    return results


def measure(rows, threshold=None, agreement=False, score="cosine"):
    positive, outside = [row for row in rows if row["expected_hrefs"]], [row for row in rows if row["outside"]]
    eligible_positive = [row for row in positive if row["current"]["eligible"]]
    eligible_outside = [row for row in outside if row["current"]["eligible"]]
    def hit_found(row, limit):
        return any(hit["href"] in row["expected_hrefs"] for hit in visible_hits(row, threshold, agreement, score)[:limit])

    return {"positive": len(positive), "eligible_positive": len(eligible_positive),
            "hit_at_1": sum(hit_found(row, 1) for row in positive),
            "hit_at_5": sum(hit_found(row, RESULT_LIMIT) for row in positive),
            "rescued_at_5": sum(hit_found(row, RESULT_LIMIT) for row in eligible_positive),
            "eligible_without_target": sum(bool(visible_hits(row, threshold, agreement, score)) and not hit_found(row, RESULT_LIMIT)
                                            for row in eligible_positive),
            "outside": len(outside), "eligible_outside": len(eligible_outside),
            "outside_shown": sum(bool(visible_hits(row, threshold, agreement, score)) for row in eligible_outside)}


def calibrate(rows, agreement, score):
    # Strict comparison permits a cutoff at the highest observed out-of-scope score.
    minimum = max((hit[score] for row in rows if row["outside"]
                   for hit in row["candidates"] if score in hit and (not agreement or hit["agreement"])), default=0.0)
    cutoffs = {minimum} | {hit[score] for row in rows for hit in row["candidates"] if score in hit and hit[score] >= minimum}
    return max(cutoffs, key=lambda cut: (measure(rows, cut, agreement, score)["rescued_at_5"], -cut))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pilot", required=True, type=Path)
    parser.add_argument("--model-path", required=True, type=Path)
    parser.add_argument("--reranker-path", type=Path)
    args = parser.parse_args()

    rows = collect_cases()
    queries = [row["query"] for row in rows] + [query for query, _ in GUARDS]
    assert len(set(queries)) == len(queries)
    numbers = sorted({number for row in rows for number in (*row["expected"], row["outside"]) if number})
    current = PILOT["node"](NODE_CURRENT, {"queries": queries, "referenceNumbers": numbers})
    sources = current["sources"]
    for row, result in zip(rows, current["queries"][:len(rows)], strict=True):
        row["current"] = result
        row["candidates"] = []
        row["expected_hrefs"] = [sources[str(number)]["href"] for number in row["expected"]]
        if row["outside"]:
            row["outside_source"] = sources[str(row["outside"])]
            assert row["outside_source"]["book"] not in PILOT["BOOKS"]
        assert all(sources[str(number)]["book"] in PILOT["BOOKS"] for number in row["expected"])
    guards = {}
    for (query, expected), result in zip(GUARDS, current["queries"][len(rows):], strict=True):
        assert not result["eligible"], query
        assert set(expected) <= {hit["href"] for hit in result["hits"]}, query
        guards[query] = result

    model, snapshot = TOOLS["load_model"](args.model_path)
    _, points, titles, vectors = PILOT["encode_corpus"](args.pilot, model, snapshot, cache_only=True)
    scorer = None
    if args.reranker_path:
        reranker = runpy.run_path(str(PILOT["ROOT"] / "scripts/benchmark-library-semantic.py"))
        scorer = reranker["cross_encoder"](args.reranker_path)
    timings = candidate_lists(model, rows, points, titles, vectors, scorer)
    calibration = [row for row in rows if row["split"] == "calibration"]
    holdout = [row for row in rows if row["split"] == "holdout"]
    strategies = {"current": (None, False, "cosine"), "empty_only": (0.0, False, "cosine"),
                  "agreement_only": (0.0, True, "cosine"),
                  "calibrated_cosine": (calibrate(calibration, False, "cosine"), False, "cosine"),
                  "calibrated_agreement": (calibrate(calibration, True, "cosine"), True, "cosine")}
    if scorer:
        strategies["calibrated_minilm"] = (calibrate(calibration, False, "minilm"), False, "minilm")
    summary = {name: {"threshold_strictly_above": rule[0], "agreement": rule[1], "score": rule[2],
                     "calibration": measure(calibration, *rule), "holdout": measure(holdout, *rule)}
               for name, rule in strategies.items()}
    for row in rows:
        row["shown"] = {name: visible_hits(row, *rule) for name, rule in strategies.items()}
        if not row["current"]["eligible"]:
            assert all(hits == row["current"]["hits"] for hits in row["shown"].values())
    TOOLS["save_json"](args.pilot / "supplemental.json", {"summary": summary, "cases": rows, "guards": guards, "timings": timings})
    for name, metrics in summary.items():
        print(name, metrics, flush=True)


if __name__ == "__main__":
    main()
