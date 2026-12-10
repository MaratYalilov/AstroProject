"""Export the library's editorial intents and build the matching local Qdrant index."""
import argparse
import hashlib
import json
import re
import runpy
from collections import defaultdict
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit


def read_editorial_catalog(bench, markdown):
    markdown = markdown.replace("http://localhost:4321/hadith-sbornik/", "http://localhost:4321/library/")
    return bench["read_catalog"](markdown)


def apply_paraphrases(intents, additions):
    choices = defaultdict(list)
    for item in additions:
        number = item["id"]
        if number not in intents:
            resources = {url: link for intent in intents.values() for url, link in intent["links"].items()}
            title = item["title"]
            links = {url: resources[url] for url in item["resources"]}
            intents[number] = dict(title=title, phrases=[title], aliases=[], links=links, notes=[])
        intent = intents[number]
        intent["aliases"].extend(item.get("aliases", []))
        intent["phrases"].extend(item.get("aliases", []))
    for item in additions:
        for choice in item.get("choices", []):
            target = intents[choice["id"]]
            label = choice.get("label", target["title"])
            if label != target["title"]:
                target["aliases"].append(label)
                target["phrases"].append(label)
            choices[item["id"]].append(label)
    return choices


def add_traveler_prayer(intents, choices, reviewed, bench, markdown, verified):
    chapter = read_editorial_catalog(bench, markdown)
    # Replace the former hidden control without renumbering any other intent.
    if set(chapter) & set(intents) != {124}:
        raise ValueError("Only the former control 124 may overlap with the fasting catalog")
    if set(verified) - {str(number) for number in chapter}:
        raise ValueError("Reviewed traveler links refer to an unknown intent")
    intents.update(chapter)
    reviewed.pop("124", None)
    reviewed.update(verified)
    for entry in chapter.values():
        entry["topic"] = "traveler-prayer"
    add_choices(chapter, choices, markdown)


def add_choices(chapter, choices, markdown):
    for section in re.split(r"(?m)^### (?=\d+\.)", markdown)[1:]:
        number = int(section.split(".", 1)[0])
        match = re.search(r"(?m)^\*\*Уточнения\*\* · ([\d, ]+)\r?$", section)
        if match:
            children = [int(value) for value in match[1].split(",")]
            if number in children or len(set(children)) != len(children) or any(child not in chapter for child in children):
                raise ValueError(f"Invalid choices for intent {number}")
            choices[number] = list(dict.fromkeys([*choices[number], *(chapter[child]["title"] for child in children)]))


def add_editorial_chapters(intents, choices, reviewed, labels, bench, root):
    chapters = sorted(root.glob("Каталог*/**/* - редакция для проверки.md"),
                      key=lambda path: (path.stem != "Намаз путника - редакция для проверки", path))
    if not chapters:
        raise ValueError(f"No editorial chapters in {root}")
    sources = {}
    manuscripts = []
    for path in chapters:
        name = path.stem.removesuffix(" - редакция для проверки")
        markdown = path.read_text(encoding="utf-8-sig")
        chapter = read_editorial_catalog(bench, markdown)
        verified_path = path.with_name("Проверенные хадисы.json")
        verified = json.loads(verified_path.read_bytes())
        if set(verified) - {str(number) for number in chapter}:
            raise ValueError(f"{verified_path}: references to unknown intents")
        topic = "traveler-prayer" if name == "Намаз путника" else f"chapter-{min(chapter)}"
        labels[topic] = name
        manuscripts.append(markdown)
        for number, entry in chapter.items():
            if earlier := intents.get(number):
                if bench["norm"](earlier["title"]) != bench["norm"](entry["title"]):
                    raise ValueError(f"{path.name}: intent {number} has two titles: {earlier['title']} / {entry['title']}")
                for key in ("aliases", "phrases", "notes"):
                    earlier[key] = list(dict.fromkeys([*earlier[key], *entry[key]]))
                earlier["links"] = {**earlier["links"], **entry["links"]}
            else:
                intents[number] = {**entry, "topic": topic}
        for number, links in verified.items():
            reviewed[number] = list(dict.fromkeys([*reviewed.get(number, []), *links]))
        sources[topic] = hashlib.sha256(path.read_bytes() + b"\x00" + verified_path.read_bytes()).hexdigest()
        print(f"{name}: {len(chapter)} intents", flush=True)
    for markdown in manuscripts:
        add_choices(intents, choices, markdown)
    return sources


def prepare_index(bench, tools, points, identity, directory, previous, previous_root=None):
    from qdrant_client import models

    name = "fasting_intents"
    old = {}
    if previous and previous["modelRevision"] == identity["model_revision"]:
        old_path = (previous_root or directory.parent) / previous["index"]
        if (old_path / "qdrant/meta.json").is_file():
            saved = {}
            with bench["open_database"](old_path) as db:
                offset = None
                while True:
                    batch, offset = db.scroll(name, offset=offset, limit=256, with_vectors=["e5"])
                    old.update({point.payload["text"]: point.vector["e5"] for point in batch})
                    saved.update({point.id: point.payload for point in batch})
                    if offset is None:
                        break
            signature = hashlib.sha256(json.dumps([saved[i] for i in range(len(saved))], ensure_ascii=False).encode()).hexdigest()
            if signature != previous["pointsHash"]:
                raise ValueError("Cached E5 vectors do not match the previous catalog")
    sparse, _ = tools["make_sparse"](points, tools["russian_tokens"]())
    missing = [point["text"] for point in points if point["text"] not in old]
    if missing:
        model, _ = tools["load_model"](bench["MODEL"])
        vectors = model.encode(missing, batch_size=12, normalize_embeddings=True, show_progress_bar=True)
        old.update(zip(missing, vectors.tolist(), strict=True))
    directory.mkdir(parents=True, exist_ok=True)
    with bench["open_database"](directory) as db:
        if not db.collection_exists(name):
            db.create_collection(name, vectors_config={"e5": models.VectorParams(
                size=len(old[points[0]["text"]]), distance=models.Distance.COSINE)},
                sparse_vectors_config={"bm25": models.SparseVectorParams()})
        for start in range(0, len(points), 128):
            batch = []
            for i, payload in enumerate(points[start:start + 128], start):
                row = sparse.getrow(i)
                batch.append(models.PointStruct(id=i, payload=payload, vector={
                    "e5": old[payload["text"]],
                    "bm25": models.SparseVector(indices=row.indices.tolist(), values=row.data.tolist()),
                }))
            db.upsert(name, batch, wait=True)
        if db.count(name, exact=True).count != len(points):
            raise ValueError("Incomplete fasting catalog index")
    print(f"E5: {len(points) - len(missing)} vectors reused, {len(missing)} encoded")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", type=Path)
    parser.add_argument("stand", type=Path)
    parser.add_argument("reviewed_links", type=Path)
    parser.add_argument("--traveler-prayer", type=Path)
    parser.add_argument("--traveler-reviewed-links", type=Path)
    parser.add_argument("--editorial-root", type=Path, help="Search-work directory containing reviewed chapter folders")
    parser.add_argument("--index-root", type=Path, help="Directory containing versioned catalog indices")
    parser.add_argument("--output", type=Path, help="Write the candidate manifest here instead of updating the site")
    parser.add_argument("--manifest-only", action="store_true", help="Write a candidate manifest for source verification")
    parser.add_argument("--prepare-index", action="store_true", help="Prepare Qdrant before publishing changed phrases")
    args = parser.parse_args()
    if args.manifest_only and (not args.output or args.prepare_index):
        parser.error("--manifest-only needs an explicit --output and cannot prepare an index")
    project = Path(__file__).resolve().parents[1]
    bench = runpy.run_path(str(args.stand / "bench.py"))
    catalog = read_editorial_catalog(bench, args.catalog.read_text(encoding="utf-8-sig"))
    target = project / "src/data/library-search/fasting-catalog.json"
    if args.manifest_only and args.output.resolve() == target:
        parser.error("A manifest without an index must not replace the site catalog")
    previous = json.loads(target.read_bytes()) if target.exists() else None
    if bool(args.traveler_prayer) != bool(args.traveler_reviewed_links):
        parser.error("Pass both the traveler prayer chapter and reviewed links")
    if not args.traveler_prayer and previous and "traveler-prayer" in previous.get("topics", {}):
        parser.error("The published catalog includes traveler prayer. Pass its chapter and reviewed links.")
    if not args.editorial_root and previous and any(key.startswith("chapter-") for key in previous.get("topics", {})):
        parser.error("The published catalog includes editorial chapters. Pass --editorial-root.")
    additions = json.loads(target.with_name("fasting-paraphrases.json").read_bytes())
    choices = apply_paraphrases(catalog, additions)
    reviewed = json.loads(args.reviewed_links.read_bytes())
    labels = {"fasting": "Пост"}
    if args.traveler_prayer:
        prayer_bytes = args.traveler_prayer.read_bytes()
        verified = json.loads(args.traveler_reviewed_links.read_bytes())
        add_traveler_prayer(catalog, choices, reviewed, bench, prayer_bytes.decode("utf-8-sig"), verified)
        labels["traveler-prayer"] = "Намаз путника"
    sources = add_editorial_chapters(catalog, choices, reviewed, labels, bench, args.editorial_root) if args.editorial_root else {}
    points = bench["make_points"](catalog)
    tools = bench["load_tools"](project)
    index = json.loads((project / "src/data/hadith-index/hadith-index.json").read_bytes())
    topics = {r["number"]: r["topic_id"] for r in index["source_records"]}
    entries = []
    for number, entry in catalog.items():
        links = []
        for resource in entry["links"].values():
            url = urlsplit(resource["href"])
            if url.netloc != "localhost:4321" or not url.path.startswith("/") or url.path.startswith("//"):
                raise ValueError(resource["href"])
            if resource["type"] == "lesson":
                params = parse_qsl(url.query)
                if any(key == "slug" and value != value.lower() for key, value in params):
                    url = url._replace(query=urlencode([(key, value.lower() if key == "slug" else value)
                                                       for key, value in params]))
            path = url._replace(scheme="", netloc="").geturl()
            if resource["type"] == "hadith" and path.removeprefix("/library/") not in reviewed.get(str(number), []):
                continue
            links.append(dict(href=path, title=resource["title"], kind=resource["type"], source=resource["source"]))
        checked = {"/library/" + key for key in reviewed.get(str(number), [])}
        if checked - {link["href"] for link in links}:
            raise ValueError(f"Missing reviewed link in intent {number}")
        if not links:
            for note in entry["notes"]:
                citation = note.removeprefix("Источник у Ибн аль-Асира · ").split(").", 1)[0] + ")"
                reference = re.search(r"«Джами’ аль-Усуль», № ([\d, ]+)\)$", citation)
                if not reference:
                    raise ValueError(f"Unknown citation in intent {number}")
                topic_ids = {topics[int(n)] for n in reference[1].split(",")}
                if len(topic_ids) != 1:
                    raise ValueError(f"Citation spans several topics in intent {number}")
                links.append(dict(href="/library/topics?topic=" + topic_ids.pop(), title=citation,
                                  kind="bibliography", source="Библиографическая запись"))
        entries.append(dict(id=number, topic=entry.get("topic", "fasting"), title=entry["title"],
                            aliases=entry["aliases"], links=links, choices=choices[number]))
    signature = hashlib.sha256(json.dumps(points, ensure_ascii=False).encode()).hexdigest()
    # Use the same identity as the benchmark; never pair new headings with old vectors.
    identity = dict(schema=bench["SCHEMA"], catalog_sha256=hashlib.sha256(args.catalog.read_bytes()).hexdigest(),
                    model_revision=bench["MODEL"].name, points_sha256=signature, query_prefix=tools["QUERY_PREFIX"],
                    k1=tools["K1"], b=tools["B"], max_length=tools["MAX_SEQUENCE"],
                    tools_sha256=hashlib.sha256((project / "scripts/benchmark-hadith-two-vectors.py").read_bytes()).hexdigest())
    if args.traveler_prayer:
        identity["traveler_sha256"] = hashlib.sha256(prayer_bytes).hexdigest()
    if sources:
        identity["editorial_chapters"] = sources
    directory = bench["fingerprint"](json.dumps(identity, sort_keys=True).encode())[:16]
    data = dict(index=directory, modelRevision=identity["model_revision"], pointsHash=signature, topics=labels, entries=entries)
    index_root = args.index_root or project / "search-data/catalog"
    index_path = index_root / directory
    if not (index_path / "qdrant/meta.json").is_file() and not (args.prepare_index or args.manifest_only):
        parser.error("Catalog phrases changed. Use --prepare-index to prepare the matching Qdrant index.")
    if args.prepare_index:
        previous_root = index_root
        if previous and not (previous_root / previous["index"] / "qdrant/meta.json").is_file():
            previous_root = project / "tmp/library-search/fasting-intents"
        prepare_index(bench, tools, points, identity, index_path, previous, previous_root)
    target = args.output or target
    target.parent.mkdir(parents=True, exist_ok=True)
    pending = target.with_suffix(".json.tmp")
    pending.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    pending.replace(target)
    print(f"{len(entries)} intents, {len(points)} search phrases, {directory}")


if __name__ == "__main__":
    main()
