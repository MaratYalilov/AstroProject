import surahs from '../../data/surahs.json';
import { getAyahText, renderAyahArabic } from '../../utils/quranRenderer';
import saadiRaw from '../../data/tafsir/saadi-reader-ru.json?raw';
import { surahPath, quranReaderPath, quranAyahPath } from './paths';
export { surahPath } from './paths';
import { canonicalizeNameTokens, compareSearchPassages, createPassageFinder, matchesSearchTerms, normalizeSearch, searchSnippet, searchTermGroups, verseAddressKey } from './searchText';
import { relatedTopics, searchTopics, type TopicReason } from '../library-search/topics';

export const saadiRussianVerses: Readonly<Record<string, string>> = (JSON.parse(saadiRaw) as { verses: Record<string, string> }).verses;
const routes = new Map(surahs.map(surah => [surahPath(surah), surah]));
export const quranCatalog = {
  id: 'quran', title: 'Коран', arabic: 'القرآن الكريم', href: quranReaderPath,
  books: surahs.map(surah => ({ id: surah.num, title_ru: `${surah.num}. ${surah.name_ru} - ${surah.meaning_ru}`, title_ar: surah.arabic_name, count: surah.ayahs, href: surahPath(surah) })),
};
export interface ReaderAyah {
  id: string; surah: number; ayah: number; arabic: string; arabicHtml: string; translation: string; audioSrc: string; tafsir: string; href: string;
  relatedTopics: ReturnType<typeof relatedTopics>;
  saadiBook?: { arabic: string; russian: string; arabicRange?: string; russianRange?: string; russianSee?: string };
}
export function readerAyah(surah: number, ayah: number): ReaderAyah {
  const { arabic, translation } = getAyahText(surah, ayah);
  const s = String(surah).padStart(3, '0'), a = String(ayah).padStart(3, '0');
  return { id: `${surah}-${ayah}`, surah, ayah, arabic: arabic ?? '', arabicHtml: renderAyahArabic(surah, ayah), translation,
    audioSrc: `/mp3/${s}/${s}${a}.mp3`, tafsir: saadiRussianVerses[`${surah}:${ayah}`] ?? '', href: quranAyahPath(surah, ayah), relatedTopics: relatedTopics(`${surah}:${ayah}`) };
}
export function readQuranView(pathname: string) {
  if (pathname.replace(/\/$/, '') === quranReaderPath) return { collection: 'quran', title: 'Коран', records: [] };
  const match = /^\/quran\/read\/ayah\/(\d+)-(\d+)\/?$/.exec(pathname);
  const surah = match ? surahs.find(surah => surah.num === Number(match[1])) : routes.get(pathname.replace(/\/$/, ''));
  if (!surah || match && (Number(match[2]) < 1 || Number(match[2]) > surah.ayahs)) return null;
  const ayahs: ReaderAyah[] = Array.from({ length: surah.ayahs }, (_, index) => {
    const ayah = index + 1;
    return readerAyah(surah.num, ayah);
  });
  return { collection: 'quran', book: surah.num, chapter: `surah-${surah.num}`, title: `${surah.num}. ${surah.name_ru} - ${surah.meaning_ru}`,
    arabic: surah.arabic_name, ayahs, records: [], target: match ? `${surah.num}-${Number(match[2])}` : undefined,
    canonicalPath: surahPath(surah),
    basmalaHtml: surah.num !== 1 && surah.num !== 9 ? renderAyahArabic(1, 1) : undefined };
}
const searchRows = surahs.flatMap(surah => Array.from({ length: surah.ayahs }, (_, index) => {
  const ayah = index + 1;
  const { arabic = '', translation } = getAyahText(surah.num, ayah);
  return { surah: surah.num, ayah, arabic, translation, normalized: normalizeSearch(`${arabic} ${translation}`) };
}));
const normalizeSurahName = (value: string) => canonicalizeNameTokens(normalizeSearch(value).trim()
  .replace(/^["«“]|["»”]$/g, '').trim()
  .replace(/[\u2010-\u2014-]/g, ' ').replace(/\s+/g, ' ')
  .replace(/^(?:сура|سورة) /u, '')
  .replace(/^["«“]\s*/, '').split(' ')).join(' ')
  .replace(/^(?:аль|ар|аз|ад|ан|ас|ат|аш) /u, '');

export function searchSurahs(query: string) {
  const name = normalizeSurahName(query);
  if (!name) return [];
  return surahs.filter(surah => [surah.name_ru, surah.arabic_name, surah.meaning_ru]
    .some(title => normalizeSurahName(title) === name))
    .map(surah => ({
      id: `surah-${surah.num}`, kind: 'surah' as const, collection: 'quran', collectionTitle: 'Коран', numbers: String(surah.num),
      href: surahPath(surah), language: 'ru' as const, snippet: `${surah.num}. ${surah.name_ru} - ${surah.meaning_ru}`,
    }));
}

export function rankedQuranMatches(query: string, thematic = searchTopics(query), expanded = false) {
  const terms = searchTermGroups(query, expanded);
  const language: 'ar' | 'ru' = /\p{Script=Arabic}/u.test(query) ? 'ar' : 'ru';
  if (!terms.length) return [];
  const exactKey = verseAddressKey(query);
  const findPassage = createPassageFinder(terms, expanded);
  const selected = searchRows.flatMap(row => {
    const key = `${row.surah}:${row.ayah}`;
    const literal = exactKey ? exactKey === key : matchesSearchTerms(row.normalized, terms, expanded);
    if (!literal && (exactKey || !thematic.verses.has(key))) return [];
    const body = language === 'ar' ? row.arabic : row.translation;
    const passage = literal && !exactKey && terms.length > 1 ? findPassage(normalizeSearch(body)) : undefined;
    return [{ row, key, literal, body, passage }];
  });
  const thematicOrder = new Map([...thematic.verses.keys()].map((key, index) => [key, index]));
  selected.sort((a, b) => Number(b.literal) - Number(a.literal) || compareSearchPassages(a.passage, b.passage) ||
    (thematicOrder.get(a.key) ?? -1) - (thematicOrder.get(b.key) ?? -1));
  return selected.map(({ row, key, literal, body, passage }) => {
    const reasons: TopicReason[] = thematic.verses.get(key) ?? [];
    return { passage, hit: {
      id: `quran-${row.surah}-${row.ayah}`, kind: 'ayah' as const, collection: 'quran', collectionTitle: 'Коран', numbers: `${row.surah}:${row.ayah}`,
      href: quranAyahPath(row.surah, row.ayah), language, snippet: searchSnippet(body, query, passage, expanded),
      matched_field: exactKey ? 'address' as const : literal ? (language === 'ar' ? 'arabic' as const : 'translation' as const) : 'topic' as const,
      reasons: reasons.slice(0, 3), reasonCount: reasons.length,
    } };
  });
}

export function searchQuran(query: string, thematic = searchTopics(query), expanded = false) {
  return rankedQuranMatches(query, thematic, expanded).map(({ hit }) => hit);
}
