import { collections, indexes, collectionPath, bookEntryPath, recordPath, text, type Collection, type HadithRecord, type HadithSearchFragment, type HadithSearchField, type ChapterIntroPart } from './collections';
import { gradingInfo, isFromTwoSahihs, collectionMembership, recordGrades, type GradeId, type GradeFilterId } from './grading';
import { compareSearchPassages, createPassageFinder, hadithQuestionVariant, matchesHadithNumber, matchesSearchTerms, normalizeSearch, searchSnippet, searchSnippetLength, searchTermGroups, simplifiedQuestion, verseAddressKey, type SearchPassage } from './searchText';
import { bookSlug, chapterPath, chapterSlug, unassignedChapter } from './paths';
import { isBookNoindex } from './indexing';
import { quranCatalog, readQuranView, rankedQuranMatches, searchSurahs, type ReaderAyah } from './quranReader';
import { searchTopics, type TopicHit, type TopicReason } from '../library-search/topics';
import { additionalHadithTopics, searchHadithTopics, type HadithTopicHit } from '../library-search/hadithTopics';
import { quranTopicsCatalog, topicChapters, readQuranTopicsView, type ThematicAyah } from './quranTopicsReader';
import { findSaadiCommentByAddress, findSaadiComments, readSaadiView, saadiCatalog, toSaadiPath } from './saadiReader';
import { hadithTopicsCatalog, readHadithTopicsView } from './hadithTopicsReader';
import { hadithTopicsId, hadithTopicsPath } from '../library-search/paths';
import { referenceUrl } from './references';
import { targetForFragment } from './readerLocation';

const chapterRoutes = new Map(collections.map(c => [c.collection, new Map(c.chapters.map(ch => [chapterSlug(ch), ch]))]));

export const readerCatalog = [
  ...[quranCatalog, saadiCatalog, quranTopicsCatalog].map(c => ({ ...c, group: 'quran' as const })),
  ...collections.map(c => ({
    id: c.collection, title: c.title_ru, arabic: c.title_ar, href: collectionPath(c), group: 'hadith' as const,
    books: c.books.map(b => ({ ...b, count: c.records.filter(r => r.book_id === b.id).length, href: bookEntryPath(c, b.id) })),
  })),
  { ...hadithTopicsCatalog, group: 'hadith' as const },
];
export type ReaderCatalog = typeof readerCatalog;
export type ReaderRecord = Omit<HadithRecord, 'russian'> & { href: string; sourceTitle: string;
  russian: Omit<HadithRecord['russian'], 'explanations'> & { explanations?: { kind: string; title?: string; text: string; references?: string[] }[] };
};
export interface ReaderView {
  collection?: string;
  book?: number;
  chapter?: string;
  chapterIntro?: ChapterIntroPart[];
  title: string;
  arabic?: string;
  records: ReaderRecord[];
  target?: string;
  canonicalPath?: string;
  noindex?: boolean;
  ayahs?: (ReaderAyah | ThematicAyah)[];
  basmalaHtml?: string;
  topicTitle?: string;
  topicNote?: string;
  topicLinks?: { title: string; href: string }[];
  hadithIndex?: ReturnType<typeof readHadithTopicsView>['hadithIndex'];
}
export function chaptersFor(collection: string, book: number) {
  if (collection === 'quran-topics') return topicChapters(book);
  const c = collections.find(c => c.collection === collection);
  if (!c || !c.books.some(b => b.id === book)) return null;
  const chapters = c.chapters.filter(ch => ch.book_id === book).map(ch => ({ ...ch, href: chapterPath(c, ch),
    count: c.records.filter(r => r.chapter_id === ch.id && r.book_id === book).length,
  }));
  const unassigned = c.records.filter(r => r.book_id === book && !r.chapter_id);
  if (unassigned.length) chapters.push({ ...unassignedChapter(book), href: chapterPath(c, unassignedChapter(book)), book_id: book, title_ar: '', count: unassigned.length });
  return chapters;
}
export function readView(path: string): ReaderView | null {
  const [page, fragment] = path.split('#', 2);
  const view = readPage(page);
  if (!view || !fragment) return view;
  const target = targetForFragment(view, `#${fragment}`);
  return target ? { ...view, target } : view;
}
function readPage(path: string): ReaderView | null {
  const separator = path.indexOf('?');
  const pathname = separator === -1 ? path : path.slice(0, separator);
  if (pathname.replace(/\/$/, '') === hadithTopicsPath) {
    return readHadithTopicsView(new URLSearchParams(separator === -1 ? '' : path.slice(separator + 1)));
  }
  const hadithTopicMatch = /^\/library\/topics\/([^/?]+)\/?$/.exec(pathname);
  if (hadithTopicMatch) {
    return readHadithTopicsView(
      new URLSearchParams(separator === -1 ? '' : path.slice(separator + 1)),
      decodeURIComponent(hadithTopicMatch[1]),
    );
  }
  if (/^\/quran\/saadi(?:\/|$)/.test(pathname)) return readSaadiView(pathname);
  if (/^\/quran\/topics(?:\/|$)/.test(pathname)) return readQuranTopicsView(pathname);
  if (/^\/quran\/read(?:\/|$)/.test(pathname)) return readQuranView(pathname);
  let parts: string[];
  try { parts = pathname.replace(/^\/library\/?/, '').split('/').filter(Boolean).map(decodeURIComponent); }
  catch { return null; }
  if (!parts.length) return { title: 'Библиотека', records: [] };
  const c = collections.find(c => c.collection === parts[0]);
  if (!c) return null;
  const view: ReaderView = { collection: c.collection, title: c.title_ru, arabic: c.title_ar, records: [] };
  if (parts.length === 1) return view;
  if (parts.length === 3 && parts[1] === 'book') {
    const book = c.books.find(b => String(b.id) === parts[2]);
    if (book) {
      const first = bookEntryPath(c, book.id);
      if (first !== `${collectionPath(c)}/book/${book.id}`) return readView(first);
    }
    return book ? { ...view, book: book.id, title: text(book.title_ru), arabic: book.title_ar, noindex: isBookNoindex(c.collection, book.id) } : null;
  }
  if (parts.length === 3) {
    const chapter = chapterRoutes.get(c.collection)?.get(parts[2]);
    const unassigned = /^unassigned-(\d+)-/.exec(parts[2]);
    if (unassigned && parts[2] !== chapterSlug(unassignedChapter(Number(unassigned[1])))) return null;
    const book = chapter?.book_id ?? (unassigned ? Number(unassigned[1]) : undefined);
    const currentBook = c.books.find(b => b.id === book);
    if (book === undefined || !currentBook || parts[1] !== bookSlug(currentBook)) return null;
    view.book = book; view.chapter = chapter?.id ?? unassignedChapter(book).id;
    view.noindex = isBookNoindex(c.collection, book);
    view.canonicalPath = chapterPath(c, chapter ?? unassignedChapter(book));
    view.title = chapter ? text(chapter.title_ru) : 'Хадисы без указанной главы';
    view.chapterIntro = chapter?.intro;
    if (separator !== -1 && view.chapterIntro) {
      const intro = new URLSearchParams(path.slice(separator + 1)).get('intro');
      if (intro && view.chapterIntro.some(part => part.id === intro)) view.target = intro;
    }
    view.arabic = chapter?.title_ar;
    view.records = c.records.filter(r => r.book_id === book && (chapter ? r.chapter_id === chapter.id : !r.chapter_id))
      .map(r => ({ ...r, russian: { ...r.russian, explanations: r.russian.explanations?.map(note => ({
        ...note, references: note.references?.map(referenceUrl).filter(Boolean),
      })) }, href: recordPath(c, r), sourceTitle: c.translation_sources[r.russian.source_id]?.title ?? r.russian.source_id }));
    return view;
  }
  if (parts.length === 2) {
    const record = indexes.get(c.collection)?.aliases.get(parts[1]);
    return record ? readView(recordPath(c, record)) : null;
  }
  return null;
}

export type SearchGroup = 'all' | 'topic' | 'ayah' | 'tafsir' | 'hadith';
export interface SearchHit { id: string; collection: string; collectionTitle: string; numbers: string; snippet: string; language: 'ar' | 'ru'; href: string; grade?: GradeId; membership?: string; kind?: 'surah' | 'ayah' | 'tafsir' | 'hadith'; matched_field?: 'address' | 'arabic' | 'translation' | 'topic' | 'text' | 'explanation' | 'number'; reasons?: TopicReason[]; reasonCount?: number; highlightQuery?: string; semantic?: true }
export interface SearchResults { hits: SearchHit[]; topics: (TopicHit | HadithTopicHit)[]; counts: Record<Exclude<SearchGroup, 'all'>, number>; group: SearchGroup; total: number; page: number; query: string; expandedQuery?: string; unfilteredTotal: number; gradeCounts: Partial<Record<GradeFilterId, number>>; hybridUnavailable?: true; catalogCard?: import('../library-search/fastingCatalog').CatalogCard }
export interface HybridSearchMatch { id: string; collection: string; field: Exclude<HadithSearchField, 'all'>; excerpt: string }
type LibraryMatch = {
  kind: 'address' | 'text' | 'semantic' | 'topic';
  passage?: SearchPassage;
  render: () => SearchHit;
};

function textMatchRank(passage?: SearchPassage) {
  if (passage?.exact) return 1;
  return passage && passage.end - passage.start > searchSnippetLength ? 4 : 2;
}

function matchRank({ kind, passage }: LibraryMatch) {
  if (kind === 'address') return 0;
  if (kind === 'text' || passage?.exact) return textMatchRank(passage);
  if (kind === 'semantic') return 3;
  return 5;
}

function compareLibraryMatches(a: LibraryMatch, b: LibraryMatch) {
  return matchRank(a) - matchRank(b)
    || (a.kind === 'text' && b.kind === 'text' ? compareSearchPassages(a.passage, b.passage) : 0);
}

export function searchLibrary(query: string, scope = '', page = 1, grade = '', group: SearchGroup = 'all', hadithField: HadithSearchField = 'all',
  hybridMatches: readonly HybridSearchMatch[] = [], hybridTopicIds: readonly string[] = []): SearchResults {
  const q = query.trim().slice(0, 200);
  if (scope === hadithTopicsId) {
    const topics = searchHadithTopics(q);
    const total = group === 'all' || group === 'topic' ? topics.length : 0;
    const currentPage = Math.min(page, Math.max(1, Math.ceil(total / 30)));
    const start = (currentPage - 1) * 30;
    return { hits: [], topics: total ? topics.slice(start, start + 30) : [], query: q, group, total, page: currentPage,
      counts: { topic: topics.length, ayah: 0, tafsir: 0, hadith: 0 }, unfilteredTotal: topics.length, gradeCounts: {} };
  }
  const original = searchLibraryPass(q, scope, page, grade, group, hadithField);
  let result = original;
  if (!original.unfilteredTotal && !original.counts.topic) {
    const simplified = simplifiedQuestion(q);
    if (simplified) {
      const retry = searchLibraryPass(q, scope, page, grade, group, hadithField, simplified);
      if (retry.unfilteredTotal) result = retry;
    }
  }
  return hybridMatches.length || hybridTopicIds.length
    ? searchLibraryPass(q, scope, page, grade, group, hadithField, result.expandedQuery, hybridMatches, hybridTopicIds) : result;
}

function searchLibraryPass(q: string, scope: string, page: number, grade: string, group: SearchGroup, hadithField: HadithSearchField, expandedQuery?: string,
  hybridMatches: readonly HybridSearchMatch[] = [], hybridTopicIds: readonly string[] = []): SearchResults {
  const textQuery = expandedQuery ?? q;
  const expanded = expandedQuery !== undefined;
  const terms = searchTermGroups(textQuery, expanded);
  const language = /\p{Script=Arabic}/u.test(q) ? 'ar' : 'ru';
  const matches: LibraryMatch[] = [];
  const thematic = !scope || scope === 'quran' || scope === 'quran-topics' ? searchTopics(q) : { topics: [], verses: new Map<string, TopicReason[]>() };
  const [firstHadithTopic, ...otherHadithTopics] = scope ? [] : searchHadithTopics(q);
  const textTopics = firstHadithTopic ? [firstHadithTopic, ...thematic.topics, ...otherHadithTopics] : thematic.topics;
  const topics = !scope && (group === 'all' || group === 'topic') && hybridTopicIds.length
    ? [...textTopics, ...additionalHadithTopics(hybridTopicIds, new Set(textTopics.map(topic => topic.id)))] : textTopics;
  const counts = { topic: topics.length, ayah: 0, tafsir: 0, hadith: 0 };
  let unfilteredTotal = 0;
  const gradeCounts: Partial<Record<GradeFilterId, number>> = {};
  const currentPage = group === 'topic' ? Math.min(page, Math.max(1, Math.ceil(counts.topic / 30))) : page;
  const start = (currentPage - 1) * 30;
  if (!terms.length) return { hits: [], topics: [], counts, group, total: 0, page, query: q, unfilteredTotal, gradeCounts };
  const findPassage = createPassageFinder(terms, expanded);
  if (!scope || scope === 'quran' || scope === 'quran-topics' || scope === saadiCatalog.id) {
    const surahs = searchSurahs(q);
    const ayahs = rankedQuranMatches(textQuery, thematic, expanded);
    counts.ayah = surahs.length + ayahs.length;
    unfilteredTotal += counts.ayah;
    if (group === 'all' || group === 'ayah') {
      const render = (hit: SearchHit) => scope === saadiCatalog.id
        ? { ...hit, collection: saadiCatalog.id, collectionTitle: saadiCatalog.title, href: toSaadiPath(hit.href) } : hit;
      for (const hit of surahs) matches.push({ kind: 'address', render: () => render(hit) });
      for (const { hit, passage } of ayahs) {
        matches.push({ kind: hit.matched_field === 'address' ? 'address' : hit.matched_field === 'topic' ? 'topic' : 'text',
          passage, render: () => render(hit) });
      }
    }
  }
  const exactAddress = verseAddressKey(q);
  if (!scope || scope === saadiCatalog.id) {
    const exactComment = exactAddress ? findSaadiCommentByAddress(exactAddress) : undefined;
    const comments = exactAddress ? (exactComment ? [exactComment] : []) : findSaadiComments(terms, language, expanded);
    const showTafsir = group === 'all' || group === 'tafsir';
    // For a question about time, mentions spread across a long commentary do not answer it.
    const timeQuestion = !exactAddress && terms.length > 1
      && /^(?:когда|во сколько|в котором часу|со скольки|с какого (?:времени|часа|дня|числа)|начало)\s/u.test(normalizeSearch(q));
    for (const comment of comments) {
      const passage = !exactAddress && (showTafsir || timeQuestion) ? findPassage(comment.normalized) : undefined;
      if (timeQuestion && (!passage || passage.end - passage.start > searchSnippetLength)) continue;
      counts.tafsir++;
      if (!showTafsir) continue;
      const highlightQuery = exactAddress ? '' : undefined;
      matches.push({ kind: exactAddress ? 'address' : 'text', passage, render: () => ({
        id: `saadi-${comment.key}`, kind: 'tafsir', collection: saadiCatalog.id, collectionTitle: saadiCatalog.title,
        numbers: comment.key, href: comment.href, language: comment.language,
        highlightQuery, snippet: searchSnippet(text(comment.text), highlightQuery ?? textQuery, passage, expanded),
      }) });
    }
    unfilteredTotal += counts.tafsir;
  }
  const hadithCollections = exactAddress ? [] : collections.filter(c => !scope || c.collection === scope);
  const showHadith = group === 'all' || group === 'hadith';
  const variant = hadithQuestionVariant(q);
  const hadithTerms = variant?.textTerms ?? terms;
  const hadithExpanded = expanded || !!variant;
  const findHadithPassage = variant ? createPassageFinder(hadithTerms, hadithExpanded) : findPassage;
  function rankHadith(c: Collection, record: HadithRecord, byNumber: boolean, fragment?: HadithSearchFragment, passage?: SearchPassage, hybridMatch?: HybridSearchMatch) {
    const { category, filterCategories } = gradingInfo(recordGrades(c.collection, record.book_id, record.grades));
    const fromTwoSahihs = isFromTwoSahihs(c.collection, record.book_id);
    const passesGrade = grade === 'two-sahihs' ? fromTwoSahihs : !grade || filterCategories.some(id => id === grade);
    if (hybridMatch && !passesGrade) return;
    unfilteredTotal++;
    for (const id of filterCategories) gradeCounts[id] = (gradeCounts[id] ?? 0) + 1;
    if (fromTwoSahihs) gradeCounts['two-sahihs'] = (gradeCounts['two-sahihs'] ?? 0) + 1;
    if (!passesGrade) return;
    counts.hadith++;
    if (!showHadith) return;
    return { collection: c, record, fragment, byNumber, category, passage, hybridMatch };
  }
  function bestFragment(fragments: HadithSearchFragment[]) {
    let best: { fragment: HadithSearchFragment; passage?: SearchPassage } | undefined;
    for (const fragment of fragments) {
      if (hadithField !== 'all' && fragment.field !== hadithField) continue;
      if (!matchesSearchTerms(fragment.normalized, hadithTerms, hadithExpanded)) continue;
      const passage = showHadith ? findHadithPassage(fragment.normalized) : undefined;
      if (!best || textMatchRank(passage) < textMatchRank(best.passage)
        || (fragment.field === best.fragment.field && compareSearchPassages(passage, best.passage) < 0)) {
        best = { fragment, passage };
      }
      if (!showHadith || passage?.exact || hadithTerms.length === 1) break;
    }
    return best;
  }
  const rankedHadiths = hadithCollections.flatMap(c => {
    return indexes.get(c.collection)!.search.flatMap(({ record, fragments }) => {
      const byNumber = hadithField !== 'explanation' && record.hadith_numbers.some(n => matchesHadithNumber(n, q));
      const best = byNumber ? undefined : bestFragment(fragments);
      if (!byNumber && !best) return [];
      const candidate = byNumber ? rankHadith(c, record, true, fragments.find(fragment => fragment.field === 'text'))
        : rankHadith(c, record, false, best?.fragment, best?.passage);
      return candidate ? [candidate] : [];
    });
  });
  if (showHadith && !variant && hybridMatches.length) {
    const sourceRecords = new Map(hadithCollections.map(c => [c.collection, {
      collection: c, records: new Map(c.records.map(record => [record.id, record])),
    }]));
    const seen = new Set(rankedHadiths.map(hit => `${hit.collection.collection}:${hit.record.id}`));
    let added = 0;
    for (const match of hybridMatches) {
      if (hadithField !== 'all' && match.field !== hadithField) continue;
      const key = `${match.collection}:${match.id}`;
      if (seen.has(key)) continue;
      const source = sourceRecords.get(match.collection);
      const record = source?.records.get(match.id);
      if (!source || !record) continue;
      const passage = findHadithPassage(normalizeSearch(match.excerpt));
      const candidate = rankHadith(source.collection, record, false, undefined, passage, match);
      if (!candidate) continue;
      seen.add(key);
      rankedHadiths.push(candidate);
      if (++added === 5) break;
    }
  }
  for (const { collection, record, fragment, byNumber, category, passage, hybridMatch } of rankedHadiths) {
    const highlightQuery = byNumber || hybridMatch ? '' : variant?.highlight;
    matches.push({ kind: byNumber ? 'address' : hybridMatch ? 'semantic' : 'text', passage, render: () => ({
      id: record.id, kind: 'hadith', collection: collection.collection, collectionTitle: collection.title_ru,
      numbers: record.hadith_numbers.join(', '), href: recordPath(collection, record), grade: category, membership: collectionMembership(collection.collection, record.book_id),
      matched_field: byNumber ? 'number' : hybridMatch?.field ?? fragment?.field, highlightQuery,
      ...(hybridMatch && { semantic: true as const }),
      snippet: searchSnippet(text(hybridMatch?.excerpt ?? fragment?.body ?? ''), highlightQuery ?? textQuery, passage, hadithExpanded),
      language: fragment?.language ?? language,
    }) });
  }
  matches.sort(compareLibraryMatches);
  const total = group === 'topic' ? counts.topic : matches.length;
  const hits = matches.slice(start, start + 30).map(match => match.render());
  return { hits, topics: topics.slice(group === 'topic' ? start : 0, group === 'topic' ? start + 30 : 5), counts, group, total, page: currentPage, query: q, ...(expandedQuery && { expandedQuery }), unfilteredTotal, gradeCounts };
}
