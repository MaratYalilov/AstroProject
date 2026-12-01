import { collections, indexes, collectionPath, recordPath, text, type HadithRecord, type HadithSearchField, type ChapterIntroPart } from './collections';
import { gradingInfo, isFromTwoSahihs, collectionMembership, recordGrades, type GradeId, type GradeFilterId } from './grading';
import { compareSearchPassages, createPassageFinder, matchesHadithNumber, matchesSearchTerms, searchSnippet, searchTermGroups, simplifiedQuestion, verseAddressKey } from './searchText';
import { chapterPath, chapterSlug, unassignedChapter } from './paths';
import { isBookNoindex } from './indexing';
import { quranCatalog, readQuranView, searchQuran, searchSurahs, type ReaderAyah } from './quranReader';
import { searchTopics, type TopicHit, type TopicReason } from '../library-search/topics';
import { searchHadithTopics, type HadithTopicHit } from '../library-search/hadithTopics';
import { quranTopicsCatalog, topicChapters, readQuranTopicsView, type ThematicAyah } from './quranTopicsReader';
import { findSaadiCommentByAddress, findSaadiComments, readSaadiView, saadiCatalog, toSaadiPath } from './saadiReader';
import { hadithTopicsCatalog, readHadithTopicsView } from './hadithTopicsReader';
import { hadithTopicsId, hadithTopicsPath } from '../library-search/paths';

const chapterRoutes = new Map(collections.map(c => [c.collection, new Map(c.chapters.map(ch => [chapterSlug(ch), ch]))]));
function firstChapterPath(collection: typeof collections[number], book: number) {
  const chapter = collection.chapters.find(chapter => chapter.book_id === book);
  if (chapter) return chapterPath(collection.collection, chapter);
  return collection.records.some(record => record.book_id === book && !record.chapter_id)
    ? chapterPath(collection.collection, unassignedChapter(book)) : undefined;
}

export const readerCatalog = [
  ...[quranCatalog, saadiCatalog, quranTopicsCatalog].map(c => ({ ...c, group: 'quran' as const })),
  ...collections.map(c => ({
    id: c.collection, title: c.title_ru, arabic: c.title_ar, href: collectionPath(c), group: 'hadith' as const,
    books: c.books.map(b => ({ ...b, count: c.records.filter(r => r.book_id === b.id).length, href: firstChapterPath(c, b.id) ?? `/hadith-sbornik/${c.collection}/book/${b.id}` })),
  })),
  { ...hadithTopicsCatalog, group: 'hadith' as const },
];
export type ReaderCatalog = typeof readerCatalog;
export type ReaderRecord = HadithRecord & { href: string; sourceTitle: string };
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
  const chapters = c.chapters.filter(ch => ch.book_id === book).map(ch => ({ ...ch, href: chapterPath(collection, ch),
    count: c.records.filter(r => r.chapter_id === ch.id && r.book_id === book).length,
  }));
  const unassigned = c.records.filter(r => r.book_id === book && !r.chapter_id);
  if (unassigned.length) chapters.push({ ...unassignedChapter(book), href: chapterPath(collection, unassignedChapter(book)), book_id: book, title_ar: '', count: unassigned.length });
  return chapters;
}
export function readView(path: string): ReaderView | null {
  const separator = path.indexOf('?');
  const pathname = separator === -1 ? path : path.slice(0, separator);
  if (pathname.replace(/\/$/, '') === hadithTopicsPath) {
    return readHadithTopicsView(new URLSearchParams(separator === -1 ? '' : path.slice(separator + 1)));
  }
  if (/^\/quran\/saadi(?:\/|$)/.test(pathname)) return readSaadiView(pathname);
  if (/^\/quran\/topics(?:\/|$)/.test(pathname)) return readQuranTopicsView(pathname);
  if (/^\/quran\/read(?:\/|$)/.test(pathname)) return readQuranView(pathname);
  let parts: string[];
  try { parts = pathname.replace(/^\/hadith-sbornik\/?/, '').split('/').filter(Boolean).map(decodeURIComponent); }
  catch { return null; }
  if (!parts.length) return { title: 'Библиотека', records: [] };
  const c = collections.find(c => c.collection === parts[0]);
  if (!c) return null;
  const view: ReaderView = { collection: c.collection, title: c.title_ru, arabic: c.title_ar, records: [] };
  if (parts.length === 1) return view;
  if (parts.length === 3 && parts[1] === 'book') {
    const book = c.books.find(b => String(b.id) === parts[2]);
    if (book) {
      const first = firstChapterPath(c, book.id);
      if (first) return readView(first);
    }
    return book ? { ...view, book: book.id, title: text(book.title_ru), arabic: book.title_ar, noindex: isBookNoindex(c.collection, book.id) } : null;
  }
  if (parts.length === 3 && parts[1] === 'chapter') {
    const chapter = chapterRoutes.get(c.collection)?.get(parts[2]);
    const unassigned = /^unassigned-(\d+)-/.exec(parts[2]);
    if (unassigned && parts[2] !== chapterSlug(unassignedChapter(Number(unassigned[1])))) return null;
    const book = chapter?.book_id ?? (unassigned ? Number(unassigned[1]) : undefined);
    if (book === undefined || !c.books.some(b => b.id === book)) return null;
    view.book = book; view.chapter = chapter?.id ?? unassignedChapter(book).id;
    view.noindex = isBookNoindex(c.collection, book);
    view.canonicalPath = chapterPath(c.collection, chapter ?? unassignedChapter(book));
    view.title = chapter ? text(chapter.title_ru) : 'Хадисы без указанной главы';
    view.chapterIntro = chapter?.intro;
    if (separator !== -1 && view.chapterIntro) {
      const intro = new URLSearchParams(path.slice(separator + 1)).get('intro');
      if (intro && view.chapterIntro.some(part => part.id === intro)) view.target = intro;
    }
    view.arabic = chapter?.title_ar;
    view.records = c.records.filter(r => r.book_id === book && (chapter ? r.chapter_id === chapter.id : !r.chapter_id))
      .map(r => ({ ...r, href: recordPath(c, r), sourceTitle: c.translation_sources[r.russian.source_id]?.title ?? r.russian.source_id }));
    return view;
  }
  if (parts.length === 2) {
    const match = /^(.+?)(?:-([2-9]\d*|1\d+))?$/.exec(parts[1]);
    const record = match && c.records.filter(r => r.hadith_numbers.some(n => String(n) === match[1]))[Number(match[2] ?? 1) - 1];
    if (!record) return null;
    const chapter = record.chapter_id ? c.chapters.find(ch => ch.id === record.chapter_id) : unassignedChapter(record.book_id);
    const chapterView = chapter && readView(chapterPath(c.collection, chapter));
    return chapterView ? { ...chapterView, target: record.id, canonicalPath: recordPath(c, record) } : null;
  }
  return null;
}
export type SearchGroup = 'all' | 'topic' | 'ayah' | 'tafsir' | 'hadith';
export interface SearchHit { id: string; collection: string; collectionTitle: string; numbers: string; snippet: string; language: 'ar' | 'ru'; href: string; grade?: GradeId; membership?: string; kind?: 'surah' | 'ayah' | 'tafsir' | 'hadith'; matched_field?: 'address' | 'arabic' | 'translation' | 'topic' | 'text' | 'explanation' | 'number'; reasons?: TopicReason[]; reasonCount?: number; highlightQuery?: string }
export interface SearchResults { hits: SearchHit[]; topics: (TopicHit | HadithTopicHit)[]; counts: Record<Exclude<SearchGroup, 'all'>, number>; group: SearchGroup; total: number; page: number; query: string; expandedQuery?: string; unfilteredTotal: number; gradeCounts: Partial<Record<GradeFilterId, number>> }
export function searchLibrary(query: string, scope = '', page = 1, grade = '', group: SearchGroup = 'all', hadithField: HadithSearchField = 'all'): SearchResults {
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
  if (original.unfilteredTotal || original.counts.topic) return original;
  const simplified = simplifiedQuestion(q);
  if (!simplified) return original;
  const retry = searchLibraryPass(q, scope, page, grade, group, hadithField, simplified);
  return retry.unfilteredTotal ? { ...retry, expandedQuery: simplified } : original;
}

function searchLibraryPass(q: string, scope: string, page: number, grade: string, group: SearchGroup, hadithField: HadithSearchField, expandedQuery?: string): SearchResults {
  const textQuery = expandedQuery ?? q;
  const expanded = expandedQuery !== undefined;
  const terms = searchTermGroups(textQuery, expanded);
  const language = /\p{Script=Arabic}/u.test(q) ? 'ar' : 'ru';
  const hits: SearchHit[] = [];
  const thematic = !scope || scope === 'quran' || scope === 'quran-topics' ? searchTopics(q) : { topics: [], verses: new Map<string, TopicReason[]>() };
  const [firstHadithTopic, ...otherHadithTopics] = scope ? [] : searchHadithTopics(q);
  const topics = firstHadithTopic ? [firstHadithTopic, ...thematic.topics, ...otherHadithTopics] : thematic.topics;
  const counts = { topic: topics.length, ayah: 0, tafsir: 0, hadith: 0 };
  let total = 0;
  let unfilteredTotal = 0;
  const gradeCounts: Partial<Record<GradeFilterId, number>> = {};
  const start = (page - 1) * 30;
  if (!terms.length) return { hits, topics: [], counts, group, total, page, query: q, unfilteredTotal, gradeCounts };
  const findPassage = createPassageFinder(terms, expanded);
  if (!scope || scope === 'quran' || scope === 'quran-topics' || scope === saadiCatalog.id) {
    const surahs = searchSurahs(q);
    const ayahs = searchQuran(textQuery, thematic, expanded);
    const quranHits = [...surahs, ...ayahs].map(hit => scope === saadiCatalog.id
      ? { ...hit, collection: saadiCatalog.id, collectionTitle: saadiCatalog.title, href: toSaadiPath(hit.href) } : hit);
    counts.ayah = quranHits.length;
    unfilteredTotal += quranHits.length;
    if (group === 'all' || group === 'ayah') for (const hit of quranHits) {
      if (total >= start && hits.length < 30) hits.push(hit);
      total++;
    }
  }
  const exactAddress = verseAddressKey(q);
  if (!scope || scope === saadiCatalog.id) {
    const exactComment = exactAddress ? findSaadiCommentByAddress(exactAddress) : undefined;
    const comments = exactAddress ? (exactComment ? [exactComment] : []) : findSaadiComments(terms, language, expanded);
    counts.tafsir = comments.length;
    unfilteredTotal += comments.length;
    if (group === 'all' || group === 'tafsir') {
      const ranked = comments.map(comment => ({ comment, passage: exactAddress ? undefined : findPassage(comment.normalized) }));
      if (terms.length > 1) ranked.sort((a, b) => compareSearchPassages(a.passage, b.passage));
      for (const { comment, passage } of ranked.slice(Math.max(0, start - total), Math.max(0, start + 30 - total))) {
        const highlightQuery = exactAddress ? '' : undefined;
        hits.push({ id: `saadi-${comment.key}`, kind: 'tafsir', collection: saadiCatalog.id, collectionTitle: saadiCatalog.title,
          numbers: comment.key, href: comment.href, language: comment.language,
          highlightQuery, snippet: searchSnippet(text(comment.text), highlightQuery ?? textQuery, passage, expanded) });
      }
      total += comments.length;
    }
  }
  const hadithCollections = exactAddress ? [] : collections.filter(c => !scope || c.collection === scope);
  const showHadith = group === 'all' || group === 'hadith';
  const rankedHadiths = hadithCollections.flatMap(c => {
    const candidates = indexes.get(c.collection)!.search.flatMap(({ record, fragments }) => {
      if (hadithField !== 'explanation' && record.hadith_numbers.some(n => matchesHadithNumber(n, q))) {
        return [{ record, fragment: fragments.find(fragment => fragment.field === 'text'), byNumber: true }];
      }
      const fragment = fragments.find(fragment => (hadithField === 'all' || fragment.field === hadithField)
        && matchesSearchTerms(fragment.normalized, terms, expanded));
      return fragment ? [{ record, fragment, byNumber: false }] : [];
    });
    if (/^\d+[a-z]*$/i.test(q)) candidates.sort((a, b) => Number(b.byNumber) - Number(a.byNumber));
    return candidates.flatMap(({ record, fragment, byNumber }) => {
      const { category, filterCategories } = gradingInfo(recordGrades(c.collection, record.book_id, record.grades));
      unfilteredTotal++;
      for (const id of filterCategories) gradeCounts[id] = (gradeCounts[id] ?? 0) + 1;
      const fromTwoSahihs = isFromTwoSahihs(c.collection, record.book_id);
      if (fromTwoSahihs) gradeCounts['two-sahihs'] = (gradeCounts['two-sahihs'] ?? 0) + 1;
      if (grade === 'two-sahihs' ? !fromTwoSahihs : grade && !filterCategories.some(id => id === grade)) return [];
      counts.hadith++;
      if (!showHadith) return [];
      const passage = !byNumber && fragment ? findPassage(fragment.normalized) : undefined;
      return [{ collection: c, record, fragment, byNumber, category, passage }];
    });
  });
  if (terms.length > 1) rankedHadiths.sort((a, b) => compareSearchPassages(a.passage, b.passage));
  for (const { collection, record, fragment, byNumber, category, passage } of rankedHadiths.slice(Math.max(0, start - total), Math.max(0, start + 30 - total))) {
    const highlightQuery = byNumber ? '' : undefined;
    hits.push({ id: record.id, kind: 'hadith', collection: collection.collection, collectionTitle: collection.title_ru,
      numbers: record.hadith_numbers.join(', '), href: recordPath(collection, record), grade: category, membership: collectionMembership(collection.collection, record.book_id),
      matched_field: byNumber ? 'number' : fragment?.field, highlightQuery,
      snippet: searchSnippet(text(fragment?.body ?? ''), highlightQuery ?? textQuery, passage, expanded), language: fragment?.language ?? language });
  }
  total += rankedHadiths.length;
  if (group === 'topic') total = counts.topic;
  return { hits, topics: topics.slice(group === 'topic' ? start : 0, group === 'topic' ? start + 30 : 5), counts, group, total, page, query: q, unfilteredTotal, gradeCounts };
}
