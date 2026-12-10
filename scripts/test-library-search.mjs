import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { load } from './load-project-module.mjs';

const require = createRequire(import.meta.url);
const started = performance.now();
const { searchTopics, relatedTopics, resolveTopicIds } = load('src/lib/library-search/topics.ts');
const { searchQuran } = load('src/lib/hadith/quranReader.ts');
const { searchLibrary, readerCatalog, readView } = load('src/lib/hadith/reader.ts');
const { hadithsForTopic, hadithTopicOutline, searchHadithTopics } = load('src/lib/library-search/hadithTopics.ts');
const { compareSearchPassages, createPassageFinder, hadithQuestionVariant, normalizeSearch, searchRanges, searchSnippet, matchesHadithNumber, matchesSearchTerms, searchTermGroups, simplifiedQuestion } = load('src/lib/hadith/searchText.ts');
const { descriptionAliases, nameVariants } = load('src/lib/library-search/synonyms.ts');
const { indexes } = load('src/lib/hadith/collections.ts');
const { saadiAyahPath } = load('src/lib/hadith/paths.ts');
function hadithHref(collection, number) {
  const index = indexes.get(collection);
  return index.paths.get(index.numbers.get(String(number)).id);
}
const { GET } = load('src/pages/api/hadith-reader.json.ts');
const { exactCatalogCard, semanticCatalogCard } = load('src/lib/library-search/fastingCatalog.ts');
const { index: catalogVersion } = load('src/data/library-search/fasting-catalog.json');
const { canShowCatalog } = load('src/lib/hadith/hybridSearch.ts');
const travelCard = exactCatalogCard('Пост в пути');
assert.equal(travelCard.id, 30);
assert.equal(travelCard.topic, 'fasting');
assert.equal(travelCard.topicLabel, 'Пост');
assert.deepEqual(travelCard.choices.map(choice => exactCatalogCard(choice)?.id), [31, 35, 33, 34]);
assert.equal(exactCatalogCard(travelCard.choices[3]).links[0].href, '/library/topics/soblyudenie-posta-v-den-vozvrashcheniya-iz-poezdki');
for (const query of ['как держать уразу в пути', 'Как соблюдать пост в дороге?', 'как поститься в поездке',
  'как в дороге держать уразу', 'как путнику поститься', 'как правильно держать пост во время поездки',
  'как в поездке соблюдать пост', 'как поститься в дороге']) {
  const params = new URLSearchParams({ action: 'search', group: 'all', q: query });
  const request = new Request('http://localhost:4321/api/hadith-reader.json?' + params);
  const response = await GET({ url: new URL(request.url), request });
  const results = await response.json();
  assert.equal(results.query, query);
  assert.equal(results.catalogCard?.id, travelCard.id, query);
  assert.deepEqual(results.catalogCard.choices, travelCard.choices, query);
  assert.ok(['2:184', '2:185'].every(verse =>
    results.catalogCard.links.some(link => link.kind === 'verse' && link.title === verse)), query);
}
for (const query of ['как держать уразу в пути в день выезда', 'как держать уразу не в дороге',
  'как поститься в день возвращения', 'как поститься в дороге свыше 80 километров']) {
  assert.notEqual(exactCatalogCard(query)?.id, travelCard.id, query);
}
assert.deepEqual(exactCatalogCard('забыл что держу уразу и выпил воды').links.slice(0, 2).map(link => link.href),
  ['/library/bukhari/1933', '/library/muslim/1155']);
const prayerCard = exactCatalogCard('Намаз путника');
assert.equal(prayerCard?.id, 124);
assert.equal(prayerCard.topic, 'traveler-prayer');
assert.equal(prayerCard.topicLabel, 'Намаз путника');
assert.deepEqual(prayerCard.choices.map(choice => exactCatalogCard(choice)?.id),
  [126, 127, 128, 129, 130, 131, 134, 138, 139, 145, 148, 150]);
const qisasCard = exactCatalogCard('что такое кисас');
assert.equal(qisasCard?.id, 832);
assert.equal(qisasCard.topicLabel, 'Воздаяние за вред (кисас)');
assert.equal(qisasCard.choices.length, 9);
assert.equal(qisasCard.links.filter(link => link.kind === 'lesson').length, 2);
const ishraq = exactCatalogCard('что такое намаз ишрак');
assert.equal(ishraq?.id, 226);
assert.equal(ishraq.topicLabel, 'Духа');
assert.ok(ishraq.links.some(link => link.href === '/library/muslim/670b'));
const rakatsCard = exactCatalogCard('число ракаатов в намазе путника');
assert.equal(rakatsCard?.id, 126);
assert.equal(rakatsCard.links[0]?.href, '/library/muslim/687a');
for (const [phrase, kind] of [['аят о посте путника', 'verse'], ['урок о кормлении бедняков в Рамадан', 'lesson']]) {
  const card = exactCatalogCard(phrase);
  assert.ok(card?.links.length && card.links.every(link => link.kind === kind));
}
for (const query of ['2:255', '2788a', 'Муслим 1155', 'аль-Бухари № 1933']) {
  assert.equal(canShowCatalog('', 'all', 1, '', 'all', query), false);
}
for (const query of ['когда начинается ураза', 'Когда начнётся пост?', 'когда начинают держать уразу', 'начало уразы']) {
  const card = exactCatalogCard(query);
  assert.equal(card?.id, 125, query);
  assert.deepEqual(card.choices.map(choice => exactCatalogCard(choice)?.id), [12, 22], query);
  assert.deepEqual(card.links.map(link => link.href).sort(), [
    '/library/topics/nachalo-posta-po-nablyudeniyu-novoy-luny', '/quran/read/surah/2-al-bakara#quran-ayah-2-187',
  ], query);
  assert.ok(!searchLibrary(query).hits.some(hit => hit.id === 'saadi-12:111'), query);
}
for (const [query, id] of [
  ['когда начинается Рамадан', 12], ['с какого дня начинается ураза', 12],
  ['во сколько начинается ураза', 22], ['когда начинается пост утром', 22],
  ['с какого времени держат уразу', 22], ['когда начинается пост в течение дня', 22],
]) {
  assert.equal(exactCatalogCard(query)?.id, id, query);
}
for (const query of ['когда начинается молитва', 'когда начинается пост в пути', 'когда нельзя начинать пост']) {
  assert.equal(exactCatalogCard(query), undefined, query);
}
const ranked = (id, score, terms = []) => ({ id, score, terms });
const catalogFetch = globalThis.fetch;
try {
  async function renderCatalog(query, explicit, e5, bm25, version = catalogVersion) {
    let requested;
    globalThis.fetch = async (url, { signal }) => {
      requested = { url, signal };
      return Response.json({ version, e5, bm25 });
    };
    const card = await semanticCatalogCard(new URL('http://127.0.0.1:8766'), query, new AbortController().signal);
    assert.equal(requested.url.pathname, '/search/intents');
    assert.equal(requested.url.searchParams.get('q'), query);
    assert.equal(requested.url.searchParams.has('source'), explicit);
    assert.ok(requested.signal instanceof AbortSignal);
    return card;
  }

  const travel = await renderCatalog('Какие главы о посте в пути у Абу Дауда?', true,
    [ranked(34, 0.94), ranked(33, 0.91)], [ranked(34, 9), ranked(33, 4)]);
  assert.equal(travel?.id, 33, 'Skip the leader without links to the requested collection');
  assert.ok(travel.links.every(link => link.kind === 'chapter' && link.href.startsWith('/library/abudawud/')));
  assert.equal(await renderCatalog('Какие главы о посте по возвращении у Абу Дауда?', true,
    [ranked(34, 0.94, ['вернул']), ranked(33, 0.91, ['выеха'])], [ranked(34, 9), ranked(33, 4)]),
  undefined, 'A lower-scoring substitute should preserve the unavailable leader’s matched details');
  const post = 'Что передано о времени начала поста?';
  const resume = [ranked(19, 0.92, ['намерен']), ranked(20, 0.89, ['намерен', 'утр', 'добровольн'])];
  assert.equal((await renderCatalog(post, false, resume, [ranked(19, 4)]))?.id, 19, 'Keep a confirmed leader');
  assert.equal((await renderCatalog(post, false, resume, [ranked(19, 0)]))?.id, 20, 'Promote a sole supported alternative');
  assert.equal(await renderCatalog(post, false, [...resume, ranked(21, 0.88, ['намерен', 'ед', 'трапез'])], []),
    undefined, 'Two alternatives with distinct evidence leave the card empty');
  assert.equal(await renderCatalog(post, false, [resume[0], ranked(20, 0.86, resume[1].terms)], []),
    undefined, 'Promotion uses the same E5 floor');
  assert.equal((await renderCatalog('Сколько ракаатов в молитве путника?', false,
    [ranked(126, 0.88), ranked(30, 0.87)], [ranked(126, 5), ranked(30, 4)]))?.id, 126,
    'Prayer has its own relevance floor and competes with the fasting topic');
  assert.equal((await renderCatalog('Когда путник прерывает уразу?', false,
    [ranked(127, 0.93), ranked(33, 0.88)], [ranked(127, 5), ranked(33, 4)]))?.id, 33,
    'An explicitly fasting question can use the next fasting candidate');
  assert.equal(await renderCatalog('Как объединяли зухр и аср в Медине вне поездки?', false,
    [ranked(132, 0.93)], [ranked(132, 4)]), undefined, 'Outside-travel prayers do not get a traveler-prayer card');
  assert.equal(await renderCatalog('Какие правила в дороге?', false, [ranked(30, 0.90)], [ranked(30, 4)]), undefined,
    'Use the higher floor without fasting vocabulary');
  assert.equal((await renderCatalog('Где объясняют кисас?', false, [ranked(832, 0.92)], [ranked(832, 4)]))?.topicLabel,
    'Воздаяние за вред (кисас)');
  assert.equal(await renderCatalog('Где объясняют кисас?', false, [ranked(832, 0.90)], [ranked(832, 4)]), undefined,
    'New topics use the existing general floor');
  assert.equal(await renderCatalog(post, false, resume, [], 'stale-index'), undefined);
} finally {
  globalThis.fetch = catalogFetch;
}
for (const query of ['когда начинается пост', 'во сколько начинается ураза']) {
  assert.equal(searchLibrary(query, 'saadi', 1, '', 'tafsir').counts.tafsir, 0, query);
}
assert.equal(searchLibrary('12:111', 'saadi', 1, '', 'tafsir').hits[0]?.id, 'saadi-12:111');
const source = JSON.parse(fs.readFileSync('src/data/quran-index/index.json', 'utf8'));
const cases = JSON.parse(fs.readFileSync('docs/library-search-queries.json', 'utf8')).cases;
const topicIds = result => result.topics.map(topic => topic.id);
const verseIds = query => searchQuran(query).map(hit => hit.numbers);
const timings = [];
const earlyIftar = hadithsForTopic('hasten-iftar');
assert.deepEqual([...new Set(earlyIftar.map(hit => hit.collection))].sort(), ['abudawud', 'bukhari', 'muslim', 'tirmidhi']);
assert.ok(earlyIftar.some(hit => hit.href === hadithHref('bukhari', 1957) && hit.preliminarySourceNumbers.includes(4553)));
assert.ok(hadithsForTopic('suhoor-time').some(hit => hit.href === hadithHref('bukhari', 1918) && hit.reviewedSourceNumbers.includes(4543)));
assert.ok(hadithsForTopic('iftar-dua').some(hit => hit.href === hadithHref('abudawud', 2358)), 'A sole collection note retains its local link');
assert.equal(searchHadithTopics('закят')[0]?.id, 'jau-2655-book');
assert.equal(searchHadithTopics('الزَّكَاة')[0]?.id, 'jau-2655-book');
for (const [query, id] of [
  ['тафсир аль-бакара', 'jau-472-entry'],
  ['достоинства суры аль-кахф', 'jau-6253-entry'],
  ['земной поклон сура сад', 'jau-3791-entry'],
  ['как возместить пост', 'make-up'],
  ['наследство дедушки', 'jau-7383-branch'],
  ['сухое омовение', 'jau-5287-chapter'],
]) {
  assert.equal(searchHadithTopics(query)[0]?.id, id, query);
}
assert.ok(hadithsForTopic('jau-1-section').some(hit => hit.href === hadithHref('bukhari', 8) && hit.preliminarySourceNumbers.includes(1)));
const safiyaLinks = hadithsForTopic('jau-8950-entry').filter(hit => hit.collection === 'muslim');
assert.deepEqual(safiyaLinks.map(hit => hit.href), [hadithHref('muslim', '1365e'), hadithHref('muslim', '1365f')]);
assert.ok(safiyaLinks.every(hit => hit.reviewedSourceNumbers.includes(8950) && /Сафийя/u.test(hit.record.russian.full_text)));
const jaunLinks = hadithsForTopic('jau-8952-entry');
assert.ok(jaunLinks.some(hit => hit.href === hadithHref('bukhari', 5254) && hit.reviewedSourceNumbers.includes(8952)));
assert.ok(jaunLinks.some(hit => hit.href === hadithHref('bukhari', 5255) && hit.reviewedSourceNumbers.includes(8953)));
const unnamedJaunVersion = jaunLinks.find(hit => hit.href === hadithHref('muslim', 2007));
assert.deepEqual(unnamedJaunVersion?.reviewedSourceNumbers, [8954]);
assert.ok(unnamedJaunVersion?.notes?.some(note => note.includes('женщиной из арабов')));
const fridayBukhari = hadithsForTopic('jau-7102-branch').filter(hit => hit.collection === 'bukhari');
assert.deepEqual(fridayBukhari.map(hit => [hit.number, hit.reviewedSourceNumbers]), [
  ['881', [7102]], ['929', [7102]], ['3211', [7102]], ['883', [7103]], ['910', [7103]], ['907', [7109]],
]);
assert.ok(fridayBukhari.every(hit => /пятни/iu.test(hit.record.russian.full_text)));
assert.ok(hadithsForTopic('jau-7188-subject').some(hit => hit.href === hadithHref('bukhari', 2811)));
const hiddenDeeds = hadithsForTopic('jau-7333-subject');
assert.deepEqual(hiddenDeeds.map(hit => [hit.href, hit.reviewedSourceNumbers]), [
  [hadithHref('tirmidhi', 2384), [7333]], [hadithHref('muslim', '2642a'), [7334]],
]);
assert.match(hiddenDeeds[1].record.russian.full_text, /благая весть для верующего/u);
const earLinks = hadithsForTopic('jau-7797-entry');
assert.deepEqual(earLinks.map(hit => hit.href), [hadithHref('abudawud', 4594)]);
assert.deepEqual(earLinks[0].reviewedSourceNumbers, [7797]);
assert.ok(earLinks[0].record.russian.full_text.includes('отрезал ухо'));
const sunriseLinks = hadithsForTopic('jau-7897-section');
const sunriseBukhari = sunriseLinks.filter(hit => hit.collection === 'bukhari');
assert.deepEqual(sunriseBukhari.map(hit => hit.href), [hadithHref('bukhari', 6506), hadithHref('bukhari', 7424)]);
assert.deepEqual(sunriseBukhari.map(hit => hit.reviewedSourceNumbers), [[7897], [7898]]);
assert.ok(sunriseBukhari.every(hit => /взойд[её]т[^.!?]*запад/iu.test(hit.record.russian.full_text)));
const paradiseRivers = hadithsForTopic('jau-8046-subject');
assert.deepEqual(paradiseRivers.map(hit => hit.href), [hadithHref('tirmidhi', 2571), hadithHref('bukhari', 5610)]);
assert.deepEqual(paradiseRivers.map(hit => hit.reviewedSourceNumbers), [[8046], [8047]]);
for (const [topic, expected] of [
  ['jau-8048-subject', [['2544', [8048]], ['2543', [8049]]]],
  ['jau-8050-subject', [['2564', [8050]]]],
  ['jau-8062-subject', [['2585', [8062]], ['2584', [8063]]]],
  ['jau-8065-subject', [['2574', [8065]]]],
]) {
  assert.deepEqual(hadithsForTopic(topic).map(hit => [hit.href, hit.reviewedSourceNumbers]),
    expected.map(([number, sourceNumbers]) => [hadithHref('tirmidhi', number), sourceNumbers]));
}
const guarantee = readView('/library/topics?topic=jau-5026-book').hadithIndex.topic;
assert.deepEqual(guarantee.sourceReferences, []);
const guaranteeHadith = guarantee.collections.find(collection => collection.id === 'abudawud').rows[0];
assert.equal(guaranteeHadith.href, hadithHref('abudawud', 3328));
assert.deepEqual(guaranteeHadith.reviewedSourceNumbers, [5026]);
assert.match(guaranteeHadith.russianText, /десять динаров/u);
assert.ok(hadithsForTopic('jau-19-section').some(hit => hit.number === '4680' && hit.reviewedSourceNumbers.includes(24)));
const sharidVersions = hadithsForTopic('jau-1-section').filter(hit => hit.collection === 'abudawud'
  && [...hit.reviewedSourceNumbers, ...hit.preliminarySourceNumbers].includes(11));
assert.deepEqual(sharidVersions.map(hit => hit.href), [hadithHref('abudawud', 3277)]);
assert.ok(sharidVersions[0].reviewedSourceNumbers.includes(11));
assert.match(sharidVersions[0].notes.join(' '), /3283/u);
const mahdiTopic = readView('/library/topics?topic=jau-8874-section').hadithIndex.topic;
assert.ok(mahdiTopic.collections.length > 0);
assert.match(mahdiTopic.sourceReferences.find(reference => reference.number === 8891)?.sources[0]?.note, /4290/u);
assert.ok(hadithsForTopic('jau-8874-section').every(hit => hit.collection !== 'abudawud'
  || ![...hit.reviewedSourceNumbers, ...hit.preliminarySourceNumbers].includes(8891)));
assert.ok(hadithsForTopic('jau-8177-entry').some(hit => hit.number === '3328' && hit.preliminarySourceNumbers.includes(8177)));
assert.equal(hadithTopicOutline.find(topic => topic.id === 'jau-3806-chapter')?.parent_id, 'jau-3236-part');
const hadithIndexCatalog = readerCatalog.find(book => book.id === 'hadith-topics');
const russianCollator = new Intl.Collator('ru', { ignorePunctuation: true });
const indexChapters = hadithTopicOutline.filter(topic => topic.kind === 'book').sort((a, b) => russianCollator.compare(a.title_ru, b.title_ru));
assert.deepEqual(hadithIndexCatalog.books.map(chapter => chapter.href), indexChapters.map(chapter => chapter.href));
assert.equal(readView(hadithIndexCatalog.href)?.collection, hadithIndexCatalog.id);
const greed = readView('/library/topics/alchnost');
assert.equal(greed.title, 'Алчность');
assert.equal(greed.chapter, 'jau-1966-book');
assert.equal(greed.canonicalPath, '/library/topics/alchnost');
assert.equal(readView('/library/topics?topic=jau-1966-book').chapter, 'jau-1966-book');
const ummSalama = readView(`${hadithIndexCatalog.href}?topic=jau-8947-entry`).hadithIndex.topic;
assert.deepEqual(ummSalama.collections, []);
assert.deepEqual(ummSalama.sourceReferences, [{ number: 8947, sources: [{ title: 'Сунан ан-Насаи', locator: 'т. 6, с. 81' }] }]);
const { source_records: indexRecords } = load('src/data/hadith-index/hadith-index.json');
for (const { topic_id, number, annotations } of indexRecords) {
  if (!annotations?.some(annotation => annotation.chapter_id)) continue;
  const topic = readView(`${hadithIndexCatalog.href}?topic=${topic_id}`).hadithIndex.topic;
  const reference = topic.sourceReferences.find(reference => reference.number === number);
  assert.ok(reference?.sources.some(source => source.href), `${topic_id}: chapter reference for ${number}`);
}
const previouslyEmptyFatiha = hadithsForTopic('jau-471-entry');
assert.deepEqual(previouslyEmptyFatiha.map(hit => [hit.href, hit.reviewedSourceNumbers]), [[hadithHref('tirmidhi', 2954), [471]]]);
assert.ok(hadithsForTopic('jau-8120-subject').some(hit => hit.href === hadithHref('muslim', 192) && hit.reviewedSourceNumbers.includes(8120)));
const ihramTopic = readView(`${hadithIndexCatalog.href}?topic=jau-1275-branch`).hadithIndex.topic;
const ihramChapter = ihramTopic.sourceReferences.find(reference => reference.number === 1278)?.sources[0]?.href;
assert.ok(ihramChapter?.startsWith('/library/bukhari/kniga-khadzha/c1054-'));
assert.match(readView(ihramChapter).chapterIntro[0].ar, /يَوْمَ التَّرْوِيَةِ/u);
assert.deepEqual(readView(`${hadithIndexCatalog.href}?topic=jau-8950-entry`).hadithIndex.topic.sourceReferences, [
  { number: 8950, sources: [{ title: 'Сунан ан-Насаи', locator: 'т. 6, с. 131-134' }] },
]);
assert.equal(hadithIndexCatalog.books.find(chapter => chapter.id === 1)?.hasSubtopics, true);
assert.equal(hadithIndexCatalog.books.find(chapter => chapter.id === 1960)?.hasSubtopics, false);
const nestedTopic = readView(`${hadithIndexCatalog.href}?topic=jau-19-section`);
assert.deepEqual(nestedTopic.hadithIndex.openTopicIds, ['jau-1-chapter', 'jau-19-section']);
assert.ok(nestedTopic.hadithIndex.outline.find(topic => topic.id === 'jau-1-chapter')?.children.some(topic => topic.id === nestedTopic.chapter));
const adornment = readView(`${hadithIndexCatalog.href}?topic=jau-2928-chapter`);
const adornmentChildren = adornment.hadithIndex.outline.find(topic => topic.id === adornment.chapter).children;
assert.equal(adornmentChildren[0]?.id, 'jau-2928-subject');
assert.equal(adornment.hadithIndex.topic.hasOwnReferences, false);
const hygiene = readView(adornmentChildren[0].href).hadithIndex.topic;
assert.deepEqual([hygiene.firstNumber, hygiene.lastNumber], [2928, 2932]);
assert.ok(hygiene.collections.some(collection => collection.rows.some(row => row.href === hadithHref('muslim', '257a'))));
assert.equal(searchHadithTopics('гигиена по сунне')[0]?.id, 'jau-2928-subject');
for (const id of ['jau-3236-part', 'jau-3236-chapter', 'jau-3236-section', 'jau-3757-branch']) {
  const topic = readView(`${hadithIndexCatalog.href}?topic=${id}`).hadithIndex.topic;
  assert.equal(topic.hasSubtopics, true, id);
  assert.equal(topic.hasOwnReferences, false, id);
  assert.deepEqual(topic.collections, [], id);
  assert.deepEqual(topic.sourceReferences, [], id);
}
const prayerConditions = readView(`${hadithIndexCatalog.href}?topic=jau-3749-branch`).hadithIndex.topic;
const prayerRows = prayerConditions.collections.flatMap(collection => collection.rows);
assert.deepEqual(new Set(prayerRows.flatMap(row => [...row.reviewedSourceNumbers, ...row.preliminarySourceNumbers])), new Set([3749]));
assert.ok(prayerConditions.sourceReferences.every(reference => reference.number === 3749));
const prayerDrowsiness = readView(`${hadithIndexCatalog.href}?topic=jau-3750-entry`).hadithIndex.topic;
assert.ok(prayerDrowsiness.collections.some(collection => collection.rows.some(row => row.href === hadithHref('bukhari', 212))));
const indexedHadiths = readView(`${hadithIndexCatalog.href}?topic=hasten-iftar`);
assert.equal(indexedHadiths.chapter, 'hasten-iftar');
assert.equal(indexedHadiths.book, 4377);
const iftarPreview = indexedHadiths.hadithIndex.topic.collections.flatMap(collection => collection.rows).find(row => row.href === hadithHref('bukhari', 1957));
assert.ok(iftarPreview);
const iftarRecord = readView(iftarPreview.href).records.find(record => record.href === iftarPreview.href);
assert.equal(iftarPreview.russianText, iftarRecord.russian.full_text.replace(/[\u2013\u2014]/g, '-').trim());
assert.equal(iftarPreview.arabicText, iftarRecord.arabic.parts.map(part => part.text).join(' ').trim());
const bookSearch = searchLibrary('الزكاة', 'hadith-topics');
assert.equal(bookSearch.topics[0]?.id, 'jau-2655-book');
assert.equal(bookSearch.total, bookSearch.counts.topic);
assert.deepEqual(bookSearch.hits, []);
for (const test of cases) {
  const start = performance.now(), result = searchTopics(test.query);
  if (test.item) assert.ok(result.topics.some(topic => topic.item_id === test.item), `${test.query}: expected description`);
  if (test.topic) assert.ok(result.topics.some(topic => topic.topic_id === test.topic), `${test.query}: expected topic`);
  if (test.via) assert.ok(result.topics.some(topic => topic.via_topic_ids.includes(test.via)), `${test.query}: cross reference`);
  if (test.equivalent) assert.deepEqual(topicIds(result), topicIds(searchTopics(test.equivalent)), `${test.query}: equivalent names`);
  if (test.equivalentVerses) {
    assert.ok(verseIds(test.query).length, `${test.query}: nonempty Arabic result`);
    assert.deepEqual(verseIds(test.query), verseIds(test.equivalentVerses));
  }
  if (test.verse) assert.deepEqual(verseIds(test.query), [test.verse]);
  if (test.emptyVerses) assert.deepEqual(verseIds(test.query), []);
  if (test.onlyVerses) assert.deepEqual([...result.verses.keys()].sort(), [...test.onlyVerses].sort(), `${test.query}: no broad-topic flooding`);
  if (test.emptyTopics) assert.equal(result.topics.length, 0);
  if (test.noAlias) assert.ok(!result.topics.some(topic => topic.matched_field === 'alias'), 'Negation must not activate an intent alias');
  if (test.hadith) {
    const hit = searchLibrary(test.query, test.scope).hits.find(hit => hit.id === test.hadith);
    assert.equal(hit?.href, test.href, 'Letter suffix and record identity');
  }
  timings.push(performance.now() - start);
}
const lordship = searchTopics('Признание Аллаха господом');
assert.deepEqual(topicIds(lordship), ['topic-0026-item-015'], 'A complete inflected description takes priority over incidental matches in notes');
assert.deepEqual([...lordship.verses.keys()], [...searchTopics('о признании Аллаха как Господа').verses.keys()]);
assert.ok(lordship.verses.has('2:139'), 'The matched description retains its reviewed links');
assert.ok(topicIds(searchTopics('40:28')).includes('topic-0537-item-003'), 'Address search keeps all reviewed associations');
assert.deepEqual(topicIds(searchTopics('примирения при супружеском разладе')), ['topic-0414-item-002']);
assert.ok(searchTopics('скрывавший веру').topics.some(hit => hit.item_id === 'topic-0537-item-003' && hit.matched_field === 'explanation'));
assert.ok(!topicIds(searchTopics('не признание Аллаха Господом')).includes('topic-0026-item-015'));
const itemsById = new Map(source.topics.flatMap(topic => topic.items.map(item => [item.id, item])));
for (const { itemId, queries } of descriptionAliases) {
  const item = itemsById.get(itemId);
  assert.ok(item?.verse_keys.length, `Alias target must have verified verses: ${itemId}`);
  for (const query of queries) {
    const result = searchTopics(query);
    assert.deepEqual(result.topics.filter(hit => hit.matched_field === 'alias').map(hit => hit.item_id), [itemId], query);
    const linkedVerses = [...result.verses].filter(([, reasons]) => reasons.some(reason => reason.item_id === itemId)).map(([key]) => key);
    assert.deepEqual(linkedVerses.sort(), [...item.verse_keys].sort(), `${query}: exact verse links of its target description`);
  }
}
for (const query of ['как не делать вуду без воды', 'можно ли не записывать долг', 'как не отвечать на салам']) {
  assert.ok(!searchTopics(query).topics.some(hit => hit.matched_field === 'alias'), `${query}: a changed condition cannot activate the alias`);
}
// Check every returned association against its authoritative note, including caveats.
let associations = 0;
for (const topic of source.topics) {
  const result = searchTopics(topic.title);
  for (const [key, reasons] of result.verses) for (const reason of reasons) {
    const originalTopic = source.topics.find(topic => topic.id === reason.topic_id);
    const original = originalTopic.items.find(item => item.id === reason.item_id).verse_notes[key];
    assert.ok(original, 'Association must exist in the reviewed index');
    for (const field of ['basis', 'source_ids', 'context_verse_keys', 'key_phrase']) assert.deepEqual(reason[field], original[field]);
    for (const field of ['qualification', 'usage_note', 'explanation']) assert.equal(reason[field], original[field]?.replace(/[\u2013\u2014]/g, '-'));
    associations++;
  }
  const resolved = resolveTopicIds(topic.id);
  assert.equal(new Set(resolved).size, resolved.length, 'Cycle-safe cross references');
}
const family = searchLibrary('сохранение семьи', 'quran');
assert.deepEqual(searchLibrary('2788', 'muslim').hits.slice(0, 3).map(hit => hit.numbers), ['2788a', '2788b', '2788c'], 'Bare number finds all lettered variants first');
assert.deepEqual(searchLibrary('2788a', 'muslim').hits.map(hit => hit.numbers), ['2788a'], 'Lettered number stays exact');
for (const number of [2788, '2788a', '2788b', '2788c']) assert.ok(matchesHadithNumber(number, '2788'));
assert.ok(matchesHadithNumber('2788a', '2788A'));
for (const [number, query] of [['27880a', '2788'], ['2788a', '278'], ['2788b', '2788a']]) assert.ok(!matchesHadithNumber(number, query), 'No prefix or sibling-number match');
assert.equal(family.counts.topic, 1);
assert.equal(family.total, 2);
assert.equal(new Set(family.hits.map(hit => hit.id)).size, family.hits.length);
assert.ok(family.hits.every(hit => hit.matched_field === 'topic' && hit.reasons.length));
assert.equal(searchLibrary('сохранение семьи', 'muslim').counts.topic, 0, 'Hadith scope does not acquire Quran themes');
const filtered = searchLibrary('2:255', '', 1, 'sahih');
assert.equal(filtered.hits[0]?.numbers, '2:255', 'Hadith grade preserves ayahs');
const tirmidhiMixed = searchLibrary('2', 'tirmidhi', 1, 'sahih');
const abuDawudGrade = searchLibrary('2', 'abudawud', 1, 'sahih').hits.find(hit => hit.href === hadithHref('abudawud', 2));
assert.equal(abuDawudGrade?.grade, 'sahih');
assert.ok(readView(abuDawudGrade.href).records.find(record => record.href === abuDawudGrade.href)?.grades.some(grade => !grade.author && grade.ar === 'صحيح' && grade.category === 'sahih'));
assert.ok(readView(hadithHref('tirmidhi', 2)).records.find(record => record.href === hadithHref('tirmidhi', 2))?.grades.some(grade => grade.author === 'аль-Албани' && grade.ar === 'صحيح' && grade.category === 'sahih'));
assert.equal(tirmidhiMixed.hits.find(hit => hit.numbers === '2')?.grade, 'mixed');
assert.ok(tirmidhiMixed.gradeCounts['hasan-sahih'] > 0);
assert.ok(searchLibrary('2', 'tirmidhi', 1, 'hasan-sahih').hits.some(hit => hit.numbers === '2'));
assert.ok(!searchLibrary('2', 'tirmidhi', 1, 'daif').hits.some(hit => hit.numbers === '2'));
assert.equal(searchLibrary('2037', 'tirmidhi', 1, 'hasan').hits.find(hit => hit.numbers === '2037')?.grade, 'hasan');
const charityQuery = 'милостыня с украденных трофеев';
const tirmidhiFirst = hadithHref('tirmidhi', 1);
const charityHit = searchLibrary(charityQuery, 'tirmidhi', 1, '', 'hadith', 'text').hits.find(hit => hit.href === tirmidhiFirst);
assert.equal(charityHit?.matched_field, 'text');
assert.match(charityHit.snippet, /милостыня с украденных трофеев/i);
const arabicNoteQuery = 'زيد بن أسامة بن عمير الهذلي';
const arabicNote = searchLibrary(arabicNoteQuery, 'tirmidhi', 1, '', 'hadith', 'explanation').hits.find(hit => hit.href === tirmidhiFirst);
assert.equal(arabicNote?.matched_field, 'explanation');
assert.equal(arabicNote.language, 'ar');
assert.ok(searchRanges(arabicNote.snippet, arabicNoteQuery).length, 'Arabic explanation contains a highlightable match');
assert.ok(!searchLibrary(arabicNoteQuery, 'tirmidhi', 1, '', 'hadith', 'text').hits.some(hit => hit.href === tirmidhiFirst));

const noteQuery = 'знак перехода к другой цепочке передачи';
const bukhariNoteHref = hadithHref('bukhari', 1188);
const noteHit = searchLibrary(noteQuery, 'bukhari').hits.find(hit => hit.href === bukhariNoteHref);
assert.equal(noteHit?.matched_field, 'explanation');
assert.match(noteHit.snippet, /знак перехода к другой цепочке передачи/);
assert.ok(!searchLibrary(noteQuery, 'bukhari', 1, '', 'hadith', 'text').hits.some(hit => hit.href === bukhariNoteHref));
assert.ok(!searchLibrary(`хафс ${noteQuery}`, 'bukhari').hits.some(hit => hit.href === bukhariNoteHref), 'Terms must match within the same fragment');

const bukhariWithInlineNote = hadithHref('bukhari', 1481);
assert.ok(searchLibrary('принимали участие в походе на табук', 'bukhari', 1, '', 'hadith', 'text').hits.some(hit => hit.href === bukhariWithInlineNote));
const inlineNoteQuery = 'умары ибн газийи';
assert.ok(searchLibrary(inlineNoteQuery, 'bukhari', 1, '', 'hadith', 'explanation').hits.some(hit => hit.href === bukhariWithInlineNote));
assert.ok(!searchLibrary(inlineNoteQuery, 'bukhari', 1, '', 'hadith', 'text').hits.some(hit => hit.href === bukhariWithInlineNote));

const noteParams = new URLSearchParams({ action: 'search', q: noteQuery, scope: 'bukhari', hadithField: 'explanation' });
const noteResponse = GET({ url: new URL(`http://localhost/api/hadith-reader.json?${noteParams}`) });
assert.equal(noteResponse.status, 200);
assert.ok((await noteResponse.json()).hits.some(hit => hit.href === bukhariNoteHref && hit.matched_field === 'explanation'));
assert.equal(GET({ url: new URL('http://localhost/api/hadith-reader.json?action=search&hadithField=wrong') }).status, 400);
const highlightText = 'Сказал: милостыня с украденных трофеев';
assert.deepEqual(searchRanges(highlightText, charityQuery).map(([from, to]) => highlightText.slice(from, to)), ['милостыня', 'с', 'украденных', 'трофеев']);
const earthQuery = 'чистая земля';
const earthPassage = createPassageFinder(searchTermGroups(earthQuery));
const separated = 'Земля. ' + 'Вступление. '.repeat(30);
const nearText = separated + 'Земля оказалась чистая.';
const exactText = nearText + ' ' + 'Пояснение. '.repeat(30) + 'Чистая земля.';
const nearPassage = earthPassage(normalizeSearch(nearText));
const exactPassage = earthPassage(normalizeSearch(exactText));
assert.equal(nearPassage?.exact, false);
assert.equal(exactPassage?.exact, true);
assert.ok(compareSearchPassages(exactPassage, nearPassage) < 0);
assert.match(searchSnippet(nearText, earthQuery, nearPassage), /Земля оказалась чистая/);
assert.match(searchSnippet(exactText, earthQuery, exactPassage), /Чистая земля/);
const actQuery = 'половой акт';
const falseAct = 'Тот факт известен. Половой контакт имеет последствия.';
assert.ok(!matchesSearchTerms(normalizeSearch(falseAct), searchTermGroups(actQuery)));
assert.deepEqual(searchRanges('факт актуальный контракт', 'акт'), []);
const declinedAct = 'перед актом';
assert.deepEqual(searchRanges(declinedAct, 'акт').map(([from, to]) => declinedAct.slice(from, to)), ['актом']);
const withAct = 'Факт. Половой акт.';
assert.deepEqual(searchRanges(withAct, actQuery).map(([from, to]) => withAct.slice(from, to)), ['Половой', 'акт']);
const actHits = searchLibrary(actQuery).hits;
assert.match(actHits[0]?.snippet, /половой акт(?!\p{L})/iu);
assert.ok(!actHits.some(hit => hit.href === saadiAyahPath(58, 3) || hit.href === saadiAyahPath(4, 43)));
const saadiRussian = searchLibrary('громовые раскаты', 'saadi', 1, '', 'tafsir');
const sharedComment = saadiRussian.hits.find(hit => hit.numbers === '2:20');
assert.equal(sharedComment?.href, saadiAyahPath(2, 20));
assert.match(sharedComment.snippet, /громовые раскаты/);
assert.ok(!saadiRussian.hits.some(hit => hit.numbers === '2:19'), 'Shared comment points to the ayah that holds its text');
assert.equal(readView(sharedComment.href)?.target, '2-20');
assert.ok(searchLibrary('громовые раскаты', '', 1, '', 'tafsir').hits.some(hit => hit.href === sharedComment.href));
assert.equal(searchLibrary('громовые раскаты', 'quran').counts.tafsir, 0);
const saadiArabic = searchLibrary('لفظ اسم مفرد مضاف', 'saadi', 1, '', 'tafsir');
assert.ok(saadiArabic.hits.some(hit => hit.numbers === '1:1' && hit.language === 'ar' && hit.href === saadiAyahPath(1, 1)));
const dryAblution = searchLibrary('как сделать вуду без воды');
assert.equal(dryAblution.topics[0]?.item_id, 'topic-0452-item-001');
assert.ok(!dryAblution.topics.some(hit => hit.item_id === 'topic-0296-item-007'));
assert.ok(!dryAblution.hits.some(hit => hit.kind === 'tafsir' && ['12:111', '38:40'].includes(hit.numbers)));
const earthHadiths = searchLibrary('омовение без воды', '', 1, '', 'hadith').hits;
const earthHadith = earthHadiths.slice(0, 3).find(hit => hit.href === hadithHref('tirmidhi', 124));
assert.equal(earthHadith?.matched_field, 'text');
assert.match(earthHadith.snippet, /чистая земля/);
assert.match(earthHadith.snippet, /не найдёт воды/);
assert.ok(!earthHadiths.some(hit => hit.href === hadithHref('tirmidhi', 2097)));
assert.deepEqual(searchLibrary('как сделать вуду без воды?', '', 1, '', 'hadith').hits.slice(0, 3).map(hit => hit.href),
  earthHadiths.slice(0, 3).map(hit => hit.href));
const earthSaadi = searchLibrary('омовение без воды', '', 1, '', 'tafsir').hits[0];
assert.equal(earthSaadi?.numbers, '4:43');
assert.match(earthSaadi.snippet, /не нашел воды/);
for (const query of ['بِسْمِ اللَّهِ', 'بسم الله']) {
  const results = verseIds(query);
  assert.equal(results[0], '1:1');
  assert.ok(!results.includes('2:20'), 'بسم must not match inside بسمعهم');
}
for (const [query, unrelated, matching] of [['вуду', 'Давуду', 'омовение (вуду)'], ['بسم', 'بِسَمۡعِهِمۡ', 'بِسْمِ ٱللَّهِ']]) {
  assert.ok(!matchesSearchTerms(normalizeSearch(unrelated), searchTermGroups(query)));
  assert.deepEqual(searchRanges(unrelated, query), []);
  assert.ok(matchesSearchTerms(normalizeSearch(matching), searchTermGroups(query)));
  assert.ok(searchRanges(matching, query).length);
}
for (const group of ['topic', 'ayah', 'tafsir', 'hadith']) {
  const reference = searchLibrary('йусуф', '', 1, '', group);
  assert.ok(reference.total > 0);
  for (const query of ['юсуф', 'иосиф']) {
    const variant = searchLibrary(query, '', 1, '', group);
    assert.deepEqual(variant.counts, reference.counts, `${query}: equivalent counts across all groups`);
    assert.deepEqual(variant.hits, reference.hits, `${query}: equivalent hits in ${group}`);
    assert.deepEqual(variant.topics, reference.topics, `${query}: equivalent topics in ${group}`);
  }
}
const yusufHit = searchLibrary('иосиф', 'saadi', 1, '', 'tafsir').hits[0];
assert.ok(searchRanges(yusufHit.snippet, 'иосиф').some(([from, to]) => /йусуф/i.test(yusufHit.snippet.slice(from, to))));
assert.ok(searchLibrary('иосиф', '', 1, '', 'ayah').hits[0].href.startsWith('/quran/read/surah/12-'));
const yahyaTafsir = searchLibrary('яхья', '', 1, '', 'tafsir');
for (const [address, spelling] of [['3:39', /Йахье/i], ['19:12', /Йахья/i]]) {
  const hit = yahyaTafsir.hits.find(row => row.numbers === address);
  assert.ok(hit, `Яхья: missing Saadi ${address}`);
  assert.ok(searchRanges(hit.snippet, 'яхья').some(([from, to]) => spelling.test(hit.snippet.slice(from, to))));
}
for (const query of ['йахйа', 'йахья', 'яхье']) {
  assert.deepEqual(searchLibrary(query, '', 1, '', 'tafsir').hits, yahyaTafsir.hits);
}
const missedPrayerQuery = 'Что делать, если проспал намаз?';
const missedPrayer = searchLibrary(missedPrayerQuery, '', 1, '', 'hadith');
assert.equal(missedPrayer.query, missedPrayerQuery);
assert.equal(missedPrayer.expandedQuery, 'проспал намаз');
const muslimPrayer = missedPrayer.hits.slice(0, 5).find(hit => hit.href === hadithHref('muslim', '684d'));
assert.match(muslimPrayer?.snippet ?? '', /проспит молитву/u);
for (const href of [hadithHref('bukhari', 595), hadithHref('tirmidhi', 177)]) {
  assert.ok(missedPrayer.hits.slice(0, 10).some(hit => hit.href === href));
}
assert.deepEqual(searchRanges('проспит молитву', missedPrayer.expandedQuery, true), [[0, 7], [8, 15]]);
const travelPrayer = searchLibrary('что делать если проспал намаз в пути', '', 1, '', 'hadith');
assert.equal(travelPrayer.expandedQuery, 'проспал намаз в пути');
assert.equal(travelPrayer.hits[0]?.href, hadithHref('abudawud', 443));
assert.ok(travelPrayer.total < missedPrayer.total);
assert.ok(!matchesSearchTerms(normalizeSearch('проспал молитву в конце пути'), searchTermGroups(travelPrayer.expandedQuery, true), true));
const missedFast = searchLibrary('как восполнить уразу');
assert.equal(missedFast.expandedQuery, 'восполнить уразу');
assert.ok(missedFast.hits.some(hit => hit.kind === 'tafsir'));
assert.ok(missedFast.hits.some(hit => hit.href === hadithHref('abudawud', 507)));
assert.ok(!matchesSearchTerms(normalizeSearch('восполнить и построить'), searchTermGroups('восполнить уразу', true), true));
for (const query of ['что делать если не проспал намаз', 'как сделать омовение без воды', '2:255']) {
  assert.equal(simplifiedQuestion(query), undefined);
  assert.equal(searchLibrary(query).expandedQuery, undefined);
}
assert.equal(searchLibrary('как восполнить пропущенный пост').expandedQuery, undefined, 'Existing question results take precedence');
const prophetYahya = searchLibrary('пророк яхья', '', 1, '', 'hadith');
const directYahyaHit = prophetYahya.hits.slice(0, 10).find(hit => hit.href === hadithHref('bukhari', 3207));
assert.match(directYahyaHit?.snippet ?? '', /Яхье.{0,70}пророку/u);
assert.deepEqual(searchLibrary('пророк яхье', '', 1, '', 'hadith').hits, prophetYahya.hits);
const nameGroupsByForm = new Map();
for (const [canonical, ...variants] of nameVariants) {
  for (const form of [canonical, ...variants]) {
    const key = normalizeSearch(form).match(/\p{L}+(?:'\p{L}+)*/gu).join(' ');
    assert.ok(!nameGroupsByForm.has(key) || nameGroupsByForm.get(key) === canonical, `Name belongs to multiple groups: ${form}`);
    nameGroupsByForm.set(key, canonical);
  }
}
for (const [name, variant, address] of [
  ['муса', 'моисей', '2:54'], ['иса', 'иисус', '3:45'], ['йахйа', 'иоанн', '19:7'],
  ['дауд', 'давид', '2:251'], ['джибрил', 'гавриил', '66:4'], ['талут', 'саул', '2:249'],
  ['джалут', 'голиаф', '2:251'], ['альяса', 'елисей', '6:86'],
]) {
  const hits = searchQuran(name);
  assert.ok(hits.some(hit => hit.numbers === address), `Missing known passage for ${name}`);
  assert.deepEqual(searchQuran(variant), hits, `${name} / ${variant}`);
}
for (const query of ['Иса', 'Иисус']) {
  const unrelated = 'Писание, крысы и Исаак';
  assert.equal(matchesSearchTerms(normalizeSearch(unrelated), searchTermGroups(query)), false);
  assert.deepEqual(searchRanges(unrelated, query), []);
}
assert.deepEqual(topicIds(searchTopics('Зуль-Карнайн')), topicIds(searchTopics('Зу-ль-Карнайн')));
for (const [canonical, variant, id] of [
  ['мечеть Куба', 'мечеть Къубаъ', 'jau-6964-branch'],
  ['гора Ухуд', 'гора Ухуде', 'jau-6967-branch'],
  ['Акик и Зуль-Хулейфа', '‘Акык и Зу ль Хулайфа', 'jau-6971-branch-2'],
  ['Саад бин Аби Ваккас', 'Са‘д ибн Аби Ваккас', 'jau-6529-entry'],
  ['Салман аль-Фариси', 'Сальман аль-Фарси', 'jau-6618-entry'],
]) {
  const hits = searchHadithTopics(canonical).map(hit => hit.id);
  assert.ok(hits.includes(id), canonical);
  assert.deepEqual(searchHadithTopics(variant).map(hit => hit.id), hits, variant);
}
for (const query of ['Аль Имран', 'Алю Имран']) {
  assert.equal(searchLibrary(query, 'saadi', 1, '', 'ayah').hits[0]?.id, 'surah-3');
}
const saad = 'Са‘д ибн Аби Ваккас';
assert.equal(searchTermGroups('Саад бин Аби Ваккас').length, 1);
assert.deepEqual(searchRanges(saad, 'Саад бин Аби Ваккас'), [[0, saad.length]]);
assert.equal(matchesSearchTerms(normalizeSearch(saad), searchTermGroups('сад')), false);
assert.equal(matchesSearchTerms(normalizeSearch('акыка'), searchTermGroups('Акик')), false);
assert.ok(searchLibrary('Саад бин Аби Ваккас', 'bukhari', 1, '', 'hadith').hits.some(hit => hit.href === hadithHref('bukhari', 27)));
const topicsPage = searchLibrary('Муса', 'quran', 2, '', 'topic');
assert.equal(topicsPage.hits.length, 0);
assert.ok(topicsPage.topics.length > 0 && topicsPage.topics.length <= 30);
assert.ok(!topicsPage.topics.some(hit => searchLibrary('Муса', 'quran', 1, '', 'topic').topics.some(first => first.id === hit.id)));
const ayah = readView('/quran/read/ayah/4-35').ayahs.find(ayah => ayah.id === '4-35');
assert.ok(ayah.relatedTopics.total > 0 && ayah.relatedTopics.items.length <= 3);
assert.deepEqual(ayah.relatedTopics, relatedTopics('4:35'));
assert.equal(normalizeSearch('всё'), normalizeSearch('все'));
const arabic = 'بِسْمِ اللَّهِ';
assert.ok(searchRanges(arabic, 'بسم الله').length);
assert.equal(arabic, 'بِسْمِ اللَّهِ', 'Original marks retained');
const response = GET({ url: new URL('http://localhost/api/hadith-reader.json?action=search&q=2:255&group=ayah') });
assert.equal(response.status, 200);
assert.equal((await response.json()).hits[0].numbers, '2:255');
const exactAyahResponse = GET({ url: new URL('http://localhost/api/hadith-reader.json?action=search&q=2%3A2') });
assert.equal(exactAyahResponse.status, 200);
const exactAyahResults = await exactAyahResponse.json();
assert.deepEqual(exactAyahResults.hits.filter(hit => hit.kind !== 'tafsir').map(hit => [hit.kind, hit.numbers]), [['ayah', '2:2']], 'An ayah address does not match a substring of 32:21 in a hadith');
assert.equal(exactAyahResults.counts.hadith, 0);
for (const q of ['"2:255"', ',2:255', '2:255,', '2;255', '2 255', '2-255', '2 / 255', '2.255', '2,255', '«2–255»']) {
  const result = searchLibrary(q);
  assert.deepEqual(result.hits.map(hit => [hit.kind, hit.numbers]), [['ayah', '2:255'], ['tafsir', '2:255']], q);
  assert.equal(result.hits[0].matched_field, 'address', q);
  assert.equal(result.counts.hadith, 0, q);
}
const tafsirAddress = searchLibrary('2:255', '', 1, '', 'tafsir');
assert.equal(tafsirAddress.total, 1);
assert.equal(tafsirAddress.counts.tafsir, 1);
assert.equal(tafsirAddress.hits[0].href, saadiAyahPath(2, 255));
assert.equal(searchLibrary('2:19', 'saadi', 1, '', 'tafsir').hits[0]?.href, saadiAyahPath(2, 20));
assert.deepEqual(searchLibrary('13-94').hits, [], 'An invalid verse address does not fall back to text search');
for (const q of ['бакара', '"бакара"', 'аль-Бакара', 'сура аль Бакара', 'البقرة', 'корова', 'сура «Корова»']) {
  const { hits, counts, total } = searchLibrary(q, '', 1, '', 'ayah');
  assert.equal(counts.ayah, total, q);
  const [first] = hits;
  assert.deepEqual([first.kind, first.snippet, first.href], ['surah', '2. аль-Бакара - Корова', '/quran/read/surah/2-al-bakara'], q);
}
const baqara = searchLibrary('бакара');
assert.equal(baqara.hits[0].kind, 'surah');
assert.equal(baqara.counts.ayah, 1);
const linkedTopics = searchLibrary('2 : 2', '', 1, '', 'topic');
const expectedLinkedItems = source.topics.flatMap(topic => topic.items.filter(item => item.verse_keys.includes('2:2')).map(item => item.id));
assert.ok(expectedLinkedItems.length > 0);
assert.equal(linkedTopics.total, expectedLinkedItems.length);
assert.deepEqual(linkedTopics.topics.map(hit => hit.item_id).sort(), expectedLinkedItems.sort());
assert.deepEqual(searchLibrary('«2;2»', '', 1, '', 'topic').topics, linkedTopics.topics);
assert.equal(GET({ url: new URL('http://localhost/api/hadith-reader.json?action=search&group=wrong') }).status, 400);
assert.equal(GET({ url: new URL('http://localhost/api/hadith-reader.json?action=search&grade=wrong') }).status, 400);
assert.equal(GET({ url: new URL('http://localhost/api/hadith-reader.json?action=search&q=x&page=NaN') }).status, 200);
const ablutionQuestion = 'Показалось, что нарушил чистоту. Нужно ли прервать молитву?';
for (const query of [ablutionQuestion, 'Сомневаюсь, нарушилось ли омовение во время молитвы', 'Сомнение в нарушении омовения', 'Мне показалось, что омовение уже нарушилось']) {
  const libraryResults = searchLibrary(query, '', 1, '', 'hadith');
  const paths = new Set(libraryResults.hits.map(hit => hit.href));
  for (const href of [hadithHref('bukhari', 137), hadithHref('muslim', 361), hadithHref('abudawud', 176), hadithHref('tirmidhi', 75)]) {
    assert.ok(paths.has(href), `${query}: ${href}`);
  }
  const tirmidhi = searchLibrary(query, 'tirmidhi', 1, '', 'hadith');
  assert.equal(tirmidhi.hits[0]?.href, hadithHref('tirmidhi', 75), query);
  assert.match(tirmidhi.hits[0].snippet, /услышит звук.*почувствует запах/u);
  assert.ok(!tirmidhi.hits.some(hit => ['337', '160'].includes(hit.numbers)), query);
}
for (const query of ['Я не сомневаюсь, что нарушил омовение', 'Нарушил омовение и хочу повторить намаз', 'Сомневаюсь, все ли части тела омыл', 'Сомневаюсь, нужно ли делать омовение, если нарушил пост']) {
  assert.equal(hadithQuestionVariant(query), undefined, query);
}
const hybridQuery = 'омовение без воды';
const lexical = searchLibrary(hybridQuery, 'tirmidhi', 1, '', 'hadith');
const duplicate = lexical.hits.find(hit => hit.numbers === '124');
const extra = searchLibrary('145', 'tirmidhi', 1, '', 'hadith').hits[0];
assert.ok(duplicate && extra && !lexical.hits.some(hit => hit.id === extra.id));
const nightQuery = 'молиться ночью';
const nightHadith = searchLibrary('438', 'tirmidhi', 1, '', 'hadith').hits[0];
assert.ok(nightHadith);
const nightSemantic = [{ id: nightHadith.id, collection: 'tirmidhi', field: 'text', excerpt: 'Лучшая молитва после обязательной - ночная молитва.' }];
const nightPage = searchLibrary(nightQuery, '', 1, '', 'all', 'all', nightSemantic);
const nightHits = [...nightPage.hits];
for (let page = 2; (page - 1) * 30 < nightPage.total; page++) {
  nightHits.push(...searchLibrary(nightQuery, '', page, '', 'all', 'all', nightSemantic).hits);
}
const nightSemanticPosition = nightHits.findIndex(hit => hit.id === nightHadith.id && hit.semantic);
const wideTafsirPosition = nightHits.findIndex(hit => hit.href === saadiAyahPath(73, 20));
assert.match(nightHits[0]?.snippet, /молиться ночью/iu);
assert.ok(nightSemanticPosition > 0 && wideTafsirPosition > nightSemanticPosition, 'Rank the exact phrase above semantic matches and the scattered match below them');
assert.equal(new Set(nightHits.map(hit => hit.href)).size, nightPage.total, 'Combined ranking is applied before pagination');
const originalFetch = globalThis.fetch;
const originalEnvironment = process.env.NODE_ENV;
const originalSearchUrl = process.env.HADITH_SEARCH_URL;
const hybridRequest = async (query, scope = 'tirmidhi', field = 'all', grade = '', rerank = undefined, group = 'hadith') => {
  const params = new URLSearchParams({ action: 'search', q: query, scope, group, hybrid: '1', hadithField: field, grade });
  if (rerank !== undefined) params.set('rerank', rerank ? '1' : '0');
  const request = new Request(`http://localhost/api/hadith-reader.json?${params}`);
  const response = await GET({ url: new URL(request.url), request });
  assert.equal(response.status, 200);
  return response.json();
};
try {
  delete process.env.HADITH_SEARCH_URL;
  const fixtures = [duplicate, extra].map(hit => ({ id: hit.id, field: 'text', excerpt: hit.snippet }));
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json(fixtures); };
  process.env.NODE_ENV = 'development';
  const combined = await hybridRequest(hybridQuery);
  assert.deepEqual(combined.hits.filter(hit => !hit.semantic), JSON.parse(JSON.stringify(lexical.hits)));
  assert.equal(combined.hits.filter(hit => hit.id === duplicate.id).length, 1);
  const semanticPosition = combined.hits.findIndex(hit => hit.id === extra.id && hit.semantic);
  assert.ok(semanticPosition > 0 && semanticPosition < combined.hits.findIndex(hit => hit.numbers === '144'));
  assert.equal(combined.hits[semanticPosition].highlightQuery, '');
  assert.ok(!(await hybridRequest(hybridQuery, 'tirmidhi', 'explanation')).hits.some(hit => hit.semantic));
  assert.ok(!(await hybridRequest(hybridQuery, 'tirmidhi', 'all', 'two-sahihs')).hits.length);
  assert.equal((await hybridRequest('1774')).hits[0]?.matched_field, 'number');
  assert.equal((await hybridRequest('2788', 'muslim')).hits[0]?.href, hadithHref('muslim', '2788a'));
  assert.equal((await hybridRequest('2:255')).hits.length, 0);
  assert.equal((await hybridRequest(ablutionQuestion)).hits[0]?.href, hadithHref('tirmidhi', 75));
  assert.equal(calls, 2, 'Number and checked question searches and incompatible filters bypass the hybrid service');

  const sample = [['abudawud', '3328'], ['muslim', '3004'], ['bukhari', '5228']].map(([scope, number]) => {
    const href = hadithHref(scope, number);
    const hit = searchLibrary(number, scope, 1, '', 'hadith').hits.find(item => item.href === href);
    assert.ok(hit, href);
    return { scope, href, id: hit.id, field: 'text', excerpt: hit.snippet };
  });
  for (const row of sample) {
    globalThis.fetch = async input => {
      const params = new URL(input).searchParams;
      assert.equal(params.get('scope'), row.scope);
      assert.equal(params.get('rerank'), '1');
      return Response.json(sample);
    };
    const query = 'контрольная формулировка без дословного совпадения';
    const grade = row.scope === 'abudawud' ? '' : 'two-sahihs';
    const scoped = await hybridRequest(query, row.scope, 'text', grade, true);
    assert.equal(scoped.hits.find(hit => hit.semantic)?.href, row.href);
    assert.ok(scoped.hits.every(hit => hit.collection === row.scope));
    assert.ok(!(await hybridRequest(query, row.scope, 'explanation', grade, true)).hits.some(hit => hit.semantic));
  }

  const acrossCollections = [
    ...sample.slice().reverse().map(row => ({ ...row, collection: row.scope })),
    ...fixtures.map(row => ({ ...row, collection: 'tirmidhi' })),
  ];
  let globalRequests = 0;
  globalThis.fetch = async input => {
    const url = new URL(input);
    if (url.pathname === '/search/topics') return Response.json([]);
    const params = url.searchParams;
    assert.equal(params.get('scope'), 'all');
    assert.equal(params.get('rerank'), '1', 'Whole-library search uses MiniLM by default');
    globalRequests++;
    return Response.json([...acrossCollections, acrossCollections[0]]);
  };
  const globalText = searchLibrary(hybridQuery, '', 1, '', 'all');
  const globalHybrid = await hybridRequest(hybridQuery, '', 'all', '', undefined, 'all');
  assert.deepEqual(globalHybrid.hits.filter(hit => !hit.semantic), JSON.parse(JSON.stringify(globalText.hits)));
  assert.deepEqual(globalHybrid.hits.filter(hit => hit.semantic).map(hit => hit.href),
    [...sample.slice().reverse().map(row => row.href), extra.href], 'Keep cross-collection ranking and deduplicate semantic hits');
  const twoSahihs = await hybridRequest(hybridQuery, '', 'text', 'two-sahihs');
  assert.deepEqual(twoSahihs.hits.filter(hit => hit.semantic).map(hit => hit.collection), ['bukhari', 'muslim']);
  await hybridRequest('2:255', '');
  await hybridRequest(hybridQuery, 'quran');
  await hybridRequest(hybridQuery, '', 'all', '', false, 'tafsir');
  assert.equal(globalRequests, 2, 'Verse addresses and non-hadith scopes and tabs use text search');

  const rerankCalls = [];
  globalThis.fetch = async input => {
    const rerank = new URL(input).searchParams.get('rerank');
    rerankCalls.push(rerank);
    return rerank ? Response.json({ error: 'MiniLM was not loaded' }, { status: 503 }) : Response.json(acrossCollections);
  };
  const baseAfterUnavailable = await hybridRequest(hybridQuery, '');
  assert.deepEqual(rerankCalls, ['1', null]);
  assert.ok(!baseAfterUnavailable.hybridUnavailable && baseAfterUnavailable.hits.some(hit => hit.semantic));
  rerankCalls.length = 0;
  assert.deepEqual(await hybridRequest(hybridQuery, '', 'all', '', false), baseAfterUnavailable);
  assert.deepEqual(rerankCalls, [null], 'Explicit baseline comparison skips MiniLM');

  const textUrl = new URL('http://localhost/api/hadith-reader.json');
  textUrl.search = new URLSearchParams({ action: 'search', q: hybridQuery, scope: 'tirmidhi', group: 'hadith' });
  const hybridUrl = new URL(textUrl);
  hybridUrl.searchParams.set('hybrid', '1');
  const refiningRequest = new Request(hybridUrl);
  let finishRefinement;
  const serviceResponse = new Promise(resolve => { finishRefinement = resolve; });
  globalThis.fetch = async (_, { signal }) => {
    assert.equal(signal, refiningRequest.signal, 'The hybrid service follows the request signal without a fixed deadline');
    return serviceResponse;
  };
  const refinement = GET({ url: hybridUrl, request: refiningRequest });
  const textResponse = GET({ url: textUrl, request: new Request(textUrl) });
  assert.ok(textResponse instanceof Response, 'Text search is available while refinement is pending');
  assert.deepEqual(await textResponse.json(), JSON.parse(JSON.stringify(lexical)));
  finishRefinement(Response.json(fixtures));
  assert.ok((await (await refinement).json()).hits.some(hit => hit.semantic));

  globalThis.fetch = async () => { throw new Error('Service unavailable'); };
  const { hybridUnavailable, ...fallback } = await hybridRequest(hybridQuery);
  assert.equal(hybridUnavailable, true);
  assert.deepEqual(fallback, JSON.parse(JSON.stringify(lexical)));
  process.env.NODE_ENV = 'production';
  assert.deepEqual(await hybridRequest(hybridQuery), fallback);
  process.env.HADITH_SEARCH_URL = 'http://127.0.0.1:8766';
  globalThis.fetch = async () => Response.json(acrossCollections);
  assert.ok((await hybridRequest(hybridQuery, '')).hits.some(hit => hit.semantic));

  const topicQuery = 'сухое омовение';
  const textTopics = searchLibrary(topicQuery, '', 1, '', 'topic');
  const exactTopic = textTopics.topics[0];
  const draftTopic = hadithTopicOutline.find(topic => topic.draftTranslation);
  assert.equal(exactTopic.id, 'jau-5287-chapter');
  const sentQueries = [];
  globalThis.fetch = async input => {
    const url = new URL(input);
    assert.equal(url.pathname, '/search/topics');
    sentQueries.push(url.searchParams.get('q'));
    return Response.json([exactTopic.id, 'unknown-topic', ...(draftTopic ? [draftTopic.id] : []),
      'jau-1495-entry', 'jau-1495-entry', 'moon-sighting', 'hasten-iftar']);
  };
  const combinedTopics = await hybridRequest(topicQuery, '', 'all', '', undefined, 'topic');
  assert.deepEqual(combinedTopics.topics.slice(0, textTopics.topics.length), textTopics.topics);
  assert.deepEqual(combinedTopics.topics.filter(topic => topic.semantic).map(topic => topic.id), ['jau-1495-entry', 'moon-sighting']);
  assert.equal(combinedTopics.total, textTopics.total + 2);
  assert.equal(combinedTopics.counts.topic, combinedTopics.total);
  assert.deepEqual(combinedTopics.hits, []);
  const arabicTopics = await hybridRequest('طَوَاف الوَدَاع', '', 'all', '', undefined, 'topic');
  assert.ok(arabicTopics.topics.some(topic => topic.semantic));
  await hybridRequest('2:255', '', 'all', '', undefined, 'topic');
  await hybridRequest('хадис 2788', '', 'all', '', undefined, 'topic');
  await hybridRequest(topicQuery, 'quran-topics', 'all', '', undefined, 'topic');
  assert.deepEqual(sentQueries, [topicQuery, 'طَوَاف الوَدَاع']);
  globalThis.fetch = async () => Response.json({ error: 'Topic index unavailable' }, { status: 503 });
  assert.deepEqual(await hybridRequest(topicQuery, '', 'all', '', undefined, 'topic'), { ...textTopics, hybridUnavailable: true });

  const topicOnlyAfterRefinement = 'преступление и наказание';
  const expectedTopics = ['jau-1932-section', 'jau-1833-section'];
  const textResults = searchLibrary(topicOnlyAfterRefinement);
  assert.equal(textResults.counts.topic, 0);
  globalThis.fetch = async input => {
    switch (new URL(input).pathname) {
      case '/search/topics': return Response.json(expectedTopics);
      case '/search': return Response.json([]);
      case '/search/intents': return Response.json({ version: catalogVersion, e5: [], bm25: [] });
      default: throw new Error('Unexpected search endpoint');
    }
  };
  const refinedAll = await hybridRequest(topicOnlyAfterRefinement, '', 'all', '', undefined, 'all');
  const refinedTopics = await hybridRequest(topicOnlyAfterRefinement, '', 'all', '', undefined, 'topic');
  assert.deepEqual(refinedAll.topics.map(topic => topic.id), expectedTopics);
  assert.deepEqual(refinedAll.topics, refinedTopics.topics);
  assert.equal(refinedAll.counts.topic, refinedTopics.total);
  assert.deepEqual(refinedAll.hits, JSON.parse(JSON.stringify(textResults.hits)));
  assert.equal(refinedAll.hybridUnavailable, undefined);

  const topicIds = ['jau-1495-entry', 'moon-sighting'];
  const firstTopicPage = searchLibrary('закят', '', 1, '', 'topic', 'all', [], topicIds);
  const lastPage = Math.ceil(firstTopicPage.total / 30);
  assert.ok(lastPage > 1);
  const lastTopicPage = searchLibrary('закят', '', lastPage, '', 'topic', 'all', [], topicIds);
  assert.deepEqual(lastTopicPage.topics.slice(-2).map(topic => topic.id), topicIds);
  assert.equal(lastTopicPage.total, firstTopicPage.total);
} finally {
  globalThis.fetch = originalFetch;
  if (originalEnvironment === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalEnvironment;
  if (originalSearchUrl === undefined) delete process.env.HADITH_SEARCH_URL;
  else process.env.HADITH_SEARCH_URL = originalSearchUrl;
}
const { renderToStaticMarkup } = require('react-dom/server');
const { createElement } = require('react');
const QuranAyah = load('src/components/hadith/QuranAyah.tsx').default;
const markup = renderToStaticMarkup(createElement(QuranAyah, { ayah, showArabic: false, alwaysTafsir: false, audio: { active: '', playing: false, loading: false, error: '', toggle() {} } }));
assert.ok(markup.includes('Связанные темы') && markup.includes('/quran/topics/') && !markup.includes('/quran/topics/chapter/'), 'Related topics use named topic paths');
assert.ok(markup.includes('/quran/topics?q=4:35'), 'All verse associations open in the topics reader');
const exactTopics = searchTopics('4:35');
const expectedItems = source.topics.flatMap(topic => topic.items.filter(item => item.verse_keys.includes('4:35')).map(item => item.id));
assert.deepEqual(exactTopics.topics.map(topic => topic.item_id).sort(), expectedItems.sort(), 'Exact verse finds every retained association');
assert.deepEqual([...exactTopics.verses.keys()], ['4:35'], 'Exact verse does not include neighbouring addresses');
assert.equal(searchTopics('13:94').topics.length, 0, 'Invalid verse has no thematic associations');
for (const topic of searchTopics('сохранение семьи').topics) {
  const view = readView(topic.href);
  assert.equal(view?.collection, 'quran-topics');
  assert.equal(view?.chapter, topic.item_id, 'Search opens the matching description in the topics reader');
}
const HadithReader = load('src/components/hadith/HadithReader.tsx').default;
assert.ok(renderToStaticMarkup(createElement(HadithReader, { catalog: [], initialView: { title: 'Библиотека', records: [] } })).includes('library-search'));
for (const path of ['/library', '/library/tirmidhi', '/library/abudawud', '/library/muslim', '/library/bukhari']) {
  const collectionView = { catalog: readerCatalog, initialView: readView(path), enableHybrid: true };
  const viewMarkup = renderToStaticMarkup(createElement(HadithReader, collectionView));
  assert.ok(viewMarkup.includes('Вся библиотека') && !viewMarkup.includes('Гибридный поиск'), path);
}
console.log(`PASS: ${cases.length} queries, ${associations} checked note projections, scopes, grade, pagination, reverse links, API validation. ${Math.round(performance.now() - started)} ms overall; queries max ${Math.max(...timings).toFixed(1)} ms. No site build.`);
