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
const { compareSearchPassages, createPassageFinder, normalizeSearch, searchRanges, searchSnippet, matchesHadithNumber, matchesSearchTerms, searchTermGroups, simplifiedQuestion } = load('src/lib/hadith/searchText.ts');
const { descriptionAliases, nameVariants } = load('src/lib/library-search/synonyms.ts');
const { GET } = load('src/pages/api/hadith-reader.json.ts');
const source = JSON.parse(fs.readFileSync('src/data/quran-index/index.json', 'utf8'));
const cases = JSON.parse(fs.readFileSync('docs/library-search-queries.json', 'utf8')).cases;
const topicIds = result => result.topics.map(topic => topic.id);
const verseIds = query => searchQuran(query).map(hit => hit.numbers);
const timings = [];
const earlyIftar = hadithsForTopic('hasten-iftar');
assert.deepEqual([...new Set(earlyIftar.map(hit => hit.collection))].sort(), ['abudawud', 'bukhari', 'muslim', 'tirmidhi']);
assert.ok(earlyIftar.some(hit => hit.href === '/hadith-sbornik/bukhari/1957' && hit.preliminarySourceNumbers.includes(4553)));
assert.ok(hadithsForTopic('suhoor-time').some(hit => hit.href === '/hadith-sbornik/bukhari/1918' && hit.reviewedSourceNumbers.includes(4543)));
assert.ok(hadithsForTopic('iftar-dua').some(hit => hit.href === '/hadith-sbornik/abudawud/2358'), 'A sole collection note retains its local link');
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
assert.ok(hadithsForTopic('jau-1-section').some(hit => hit.href === '/hadith-sbornik/bukhari/8' && hit.preliminarySourceNumbers.includes(1)));
const safiyaLinks = hadithsForTopic('jau-8950-entry').filter(hit => hit.collection === 'muslim');
assert.deepEqual(safiyaLinks.map(hit => hit.href), ['/hadith-sbornik/muslim/1365e', '/hadith-sbornik/muslim/1365f']);
assert.ok(safiyaLinks.every(hit => hit.reviewedSourceNumbers.includes(8950) && /Сафийя/u.test(hit.record.russian.full_text)));
const jaunLinks = hadithsForTopic('jau-8952-entry');
assert.ok(jaunLinks.some(hit => hit.href === '/hadith-sbornik/bukhari/5254' && hit.reviewedSourceNumbers.includes(8952)));
assert.ok(jaunLinks.some(hit => hit.href === '/hadith-sbornik/bukhari/5255' && hit.reviewedSourceNumbers.includes(8953)));
const unnamedJaunVersion = jaunLinks.find(hit => hit.href === '/hadith-sbornik/muslim/2007');
assert.deepEqual(unnamedJaunVersion?.reviewedSourceNumbers, [8954]);
assert.ok(unnamedJaunVersion?.notes?.some(note => note.includes('женщиной из арабов')));
const fridayBukhari = hadithsForTopic('jau-7102-branch').filter(hit => hit.collection === 'bukhari');
assert.deepEqual(fridayBukhari.map(hit => [hit.number, hit.reviewedSourceNumbers]), [
  ['881', [7102]], ['929', [7102]], ['3211', [7102]], ['883', [7103]], ['910', [7103]], ['907', [7109]],
]);
assert.ok(fridayBukhari.every(hit => /пятни/iu.test(hit.record.russian.full_text)));
assert.ok(hadithsForTopic('jau-7188-subject').some(hit => hit.href === '/hadith-sbornik/bukhari/2811'));
const hiddenDeeds = hadithsForTopic('jau-7333-subject');
assert.deepEqual(hiddenDeeds.map(hit => [hit.href, hit.reviewedSourceNumbers]), [
  ['/hadith-sbornik/tirmidhi/2384', [7333]], ['/hadith-sbornik/muslim/2642a', [7334]],
]);
assert.match(hiddenDeeds[1].record.russian.full_text, /благая весть для верующего/u);
const earLinks = hadithsForTopic('jau-7797-entry');
assert.deepEqual(earLinks.map(hit => hit.href), ['/hadith-sbornik/abudawud/4594']);
assert.deepEqual(earLinks[0].reviewedSourceNumbers, [7797]);
assert.ok(earLinks[0].record.russian.full_text.includes('отрезал ухо'));
const sunriseLinks = hadithsForTopic('jau-7897-section');
const sunriseBukhari = sunriseLinks.filter(hit => hit.collection === 'bukhari');
assert.deepEqual(sunriseBukhari.map(hit => hit.href), ['/hadith-sbornik/bukhari/6506', '/hadith-sbornik/bukhari/7424']);
assert.deepEqual(sunriseBukhari.map(hit => hit.reviewedSourceNumbers), [[7897], [7898]]);
assert.ok(sunriseBukhari.every(hit => /взойд[её]т[^.!?]*запад/iu.test(hit.record.russian.full_text)));
const paradiseRivers = hadithsForTopic('jau-8046-subject');
assert.deepEqual(paradiseRivers.map(hit => hit.href), ['/hadith-sbornik/tirmidhi/2571', '/hadith-sbornik/bukhari/5610']);
assert.deepEqual(paradiseRivers.map(hit => hit.reviewedSourceNumbers), [[8046], [8047]]);
for (const [topic, expected] of [
  ['jau-8048-subject', [['2544', [8048]], ['2543', [8049]]]],
  ['jau-8050-subject', [['2564', [8050]]]],
  ['jau-8062-subject', [['2585', [8062]], ['2584', [8063]]]],
  ['jau-8065-subject', [['2574', [8065]]]],
]) {
  assert.deepEqual(hadithsForTopic(topic).map(hit => [hit.href, hit.reviewedSourceNumbers]),
    expected.map(([number, sourceNumbers]) => [`/hadith-sbornik/tirmidhi/${number}`, sourceNumbers]));
}
const guarantee = readView('/hadith-sbornik/topics?topic=jau-5026-book').hadithIndex.topic;
assert.deepEqual(guarantee.sourceReferences, []);
const guaranteeHadith = guarantee.collections.find(collection => collection.id === 'abudawud').rows[0];
assert.equal(guaranteeHadith.href, '/hadith-sbornik/abudawud/3328');
assert.deepEqual(guaranteeHadith.reviewedSourceNumbers, [5026]);
assert.match(guaranteeHadith.russianText, /десять динаров/u);
assert.ok(hadithsForTopic('jau-19-section').some(hit => hit.number === '4680' && hit.reviewedSourceNumbers.includes(24)));
const sharidVersions = hadithsForTopic('jau-1-section').filter(hit => hit.collection === 'abudawud'
  && [...hit.reviewedSourceNumbers, ...hit.preliminarySourceNumbers].includes(11));
assert.deepEqual(sharidVersions.map(hit => hit.href), ['/hadith-sbornik/abudawud/3277']);
assert.ok(sharidVersions[0].reviewedSourceNumbers.includes(11));
assert.match(sharidVersions[0].notes.join(' '), /3283/u);
const mahdiTopic = readView('/hadith-sbornik/topics?topic=jau-8874-section').hadithIndex.topic;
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
assert.deepEqual(previouslyEmptyFatiha.map(hit => [hit.href, hit.reviewedSourceNumbers]), [['/hadith-sbornik/tirmidhi/2954', [471]]]);
assert.ok(hadithsForTopic('jau-8120-subject').some(hit => hit.href === '/hadith-sbornik/muslim/192' && hit.reviewedSourceNumbers.includes(8120)));
const ihramTopic = readView(`${hadithIndexCatalog.href}?topic=jau-1275-branch`).hadithIndex.topic;
const ihramChapter = ihramTopic.sourceReferences.find(reference => reference.number === 1278)?.sources[0]?.href;
assert.ok(ihramChapter?.startsWith('/hadith-sbornik/bukhari/chapter/c1054-'));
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
assert.ok(hygiene.collections.some(collection => collection.rows.some(row => row.href === '/hadith-sbornik/muslim/257a')));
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
assert.ok(prayerDrowsiness.collections.some(collection => collection.rows.some(row => row.href === '/hadith-sbornik/bukhari/212')));
const indexedHadiths = readView(`${hadithIndexCatalog.href}?topic=hasten-iftar`);
assert.equal(indexedHadiths.chapter, 'hasten-iftar');
assert.equal(indexedHadiths.book, 4377);
const iftarPreview = indexedHadiths.hadithIndex.topic.collections.flatMap(collection => collection.rows).find(row => row.href === '/hadith-sbornik/bukhari/1957');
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
const abuDawudGrade = searchLibrary('2', 'abudawud', 1, 'sahih').hits.find(hit => hit.href === '/hadith-sbornik/abudawud/2');
assert.equal(abuDawudGrade?.grade, 'sahih');
assert.ok(readView(abuDawudGrade.href).records.find(record => record.href === abuDawudGrade.href)?.grades.some(grade => !grade.author && grade.ar === 'صحيح' && grade.category === 'sahih'));
assert.ok(readView('/hadith-sbornik/tirmidhi/2').records.find(record => record.href === '/hadith-sbornik/tirmidhi/2')?.grades.some(grade => grade.author === 'аль-Албани' && grade.ar === 'صحيح' && grade.category === 'sahih'));
assert.equal(tirmidhiMixed.hits.find(hit => hit.numbers === '2')?.grade, 'mixed');
assert.ok(tirmidhiMixed.gradeCounts['hasan-sahih'] > 0);
assert.ok(searchLibrary('2', 'tirmidhi', 1, 'hasan-sahih').hits.some(hit => hit.numbers === '2'));
assert.ok(!searchLibrary('2', 'tirmidhi', 1, 'daif').hits.some(hit => hit.numbers === '2'));
assert.equal(searchLibrary('2037', 'tirmidhi', 1, 'hasan').hits.find(hit => hit.numbers === '2037')?.grade, 'hasan');
const charityQuery = 'милостыня с украденных трофеев';
const tirmidhiFirst = '/hadith-sbornik/tirmidhi/1';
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
const bukhariNoteHref = '/hadith-sbornik/bukhari/1188';
const noteHit = searchLibrary(noteQuery, 'bukhari').hits.find(hit => hit.href === bukhariNoteHref);
assert.equal(noteHit?.matched_field, 'explanation');
assert.match(noteHit.snippet, /знак перехода к другой цепочке передачи/);
assert.ok(!searchLibrary(noteQuery, 'bukhari', 1, '', 'hadith', 'text').hits.some(hit => hit.href === bukhariNoteHref));
assert.ok(!searchLibrary(`хафс ${noteQuery}`, 'bukhari').hits.some(hit => hit.href === bukhariNoteHref), 'Terms must match within the same fragment');

const bukhariWithInlineNote = '/hadith-sbornik/bukhari/1481';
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
const saadiRussian = searchLibrary('громовые раскаты', 'saadi', 1, '', 'tafsir');
const sharedComment = saadiRussian.hits.find(hit => hit.numbers === '2:20');
assert.equal(sharedComment?.href, '/quran/saadi/ayah/2-20');
assert.match(sharedComment.snippet, /громовые раскаты/);
assert.ok(!saadiRussian.hits.some(hit => hit.numbers === '2:19'), 'Shared comment points to the ayah that holds its text');
assert.equal(readView(sharedComment.href)?.target, '2-20');
assert.ok(searchLibrary('громовые раскаты', '', 1, '', 'tafsir').hits.some(hit => hit.href === sharedComment.href));
assert.equal(searchLibrary('громовые раскаты', 'quran').counts.tafsir, 0);
const saadiArabic = searchLibrary('لفظ اسم مفرد مضاف', 'saadi', 1, '', 'tafsir');
assert.ok(saadiArabic.hits.some(hit => hit.numbers === '1:1' && hit.language === 'ar' && hit.href === '/quran/saadi/ayah/1-1'));
const dryAblution = searchLibrary('как сделать вуду без воды');
assert.equal(dryAblution.topics[0]?.item_id, 'topic-0452-item-001');
assert.ok(!dryAblution.topics.some(hit => hit.item_id === 'topic-0296-item-007'));
assert.ok(!dryAblution.hits.some(hit => hit.kind === 'tafsir' && ['12:111', '38:40'].includes(hit.numbers)));
const earthHadiths = searchLibrary('омовение без воды', '', 1, '', 'hadith').hits;
const earthHadith = earthHadiths[0];
assert.equal(earthHadith?.href, '/hadith-sbornik/tirmidhi/124');
assert.match(earthHadith.snippet, /чистая земля/);
assert.match(earthHadith.snippet, /не найдёт воды/);
assert.ok(!earthHadiths.some(hit => hit.href === '/hadith-sbornik/tirmidhi/2097'));
assert.equal(searchLibrary('как сделать вуду без воды?', '', 1, '', 'hadith').hits[0]?.href, earthHadith.href);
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
const muslimPrayer = missedPrayer.hits.slice(0, 5).find(hit => hit.href === '/hadith-sbornik/muslim/684d');
assert.match(muslimPrayer?.snippet ?? '', /проспит молитву/u);
for (const href of ['/hadith-sbornik/bukhari/595', '/hadith-sbornik/tirmidhi/177']) {
  assert.ok(missedPrayer.hits.slice(0, 10).some(hit => hit.href === href));
}
assert.deepEqual(searchRanges('проспит молитву', missedPrayer.expandedQuery, true), [[0, 7], [8, 15]]);
const travelPrayer = searchLibrary('что делать если проспал намаз в пути', '', 1, '', 'hadith');
assert.equal(travelPrayer.expandedQuery, 'проспал намаз в пути');
assert.equal(travelPrayer.hits[0]?.href, '/hadith-sbornik/abudawud/443');
assert.ok(travelPrayer.total < missedPrayer.total);
assert.ok(!matchesSearchTerms(normalizeSearch('проспал молитву в конце пути'), searchTermGroups(travelPrayer.expandedQuery, true), true));
const missedFast = searchLibrary('как восполнить уразу');
assert.equal(missedFast.expandedQuery, 'восполнить уразу');
assert.ok(missedFast.hits.some(hit => hit.kind === 'tafsir'));
assert.ok(missedFast.hits.some(hit => hit.href === '/hadith-sbornik/abudawud/507'));
assert.ok(!matchesSearchTerms(normalizeSearch('восполнить и построить'), searchTermGroups('восполнить уразу', true), true));
for (const query of ['что делать если не проспал намаз', 'как сделать омовение без воды', '2:255']) {
  assert.equal(simplifiedQuestion(query), undefined);
  assert.equal(searchLibrary(query).expandedQuery, undefined);
}
assert.equal(searchLibrary('как восполнить пропущенный пост').expandedQuery, undefined, 'Existing question results take precedence');
const prophetYahya = searchLibrary('пророк яхья', '', 1, '', 'hadith');
const directYahyaHit = prophetYahya.hits.slice(0, 10).find(hit => hit.href === '/hadith-sbornik/bukhari/3207');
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
assert.ok(searchLibrary('Саад бин Аби Ваккас', 'bukhari', 1, '', 'hadith').hits.some(hit => hit.href === '/hadith-sbornik/bukhari/27'));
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
assert.equal(tafsirAddress.hits[0].href, '/quran/saadi/ayah/2-255');
assert.equal(searchLibrary('2:19', 'saadi', 1, '', 'tafsir').hits[0]?.href, '/quran/saadi/ayah/2-20');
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
const { renderToStaticMarkup } = require('react-dom/server');
const { createElement } = require('react');
const QuranAyah = load('src/components/hadith/QuranAyah.tsx').default;
const markup = renderToStaticMarkup(createElement(QuranAyah, { ayah, showArabic: false, alwaysTafsir: false, audio: { active: '', playing: false, loading: false, error: '', toggle() {} } }));
assert.ok(markup.includes('Связанные темы') && markup.includes('/quran/topics/chapter/'), 'Related topics render as local links');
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
console.log(`PASS: ${cases.length} queries, ${associations} checked note projections, scopes, grade, pagination, reverse links, API validation. ${Math.round(performance.now() - started)} ms overall; queries max ${Math.max(...timings).toFixed(1)} ms. No site build.`);
