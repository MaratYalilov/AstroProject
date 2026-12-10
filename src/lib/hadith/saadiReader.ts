import arabicData from '../../data/tafsir/saadi-reader-ar.json';
import russianLinks from '../../data/tafsir/saadi-reader-ru-links.json';
import { quranCatalog, readQuranView, saadiRussianVerses } from './quranReader';
import { matchesSearchTerms, normalizeSearch, searchTermGroups } from './searchText';
import { saadiReaderPath, saadiAyahPath } from './paths';

export const saadiPath = saadiReaderPath;
export const toSaadiPath = (href: string) => href.replace(/^\/quran\/read(?=\/|$)/, saadiPath);
export const saadiCatalog = {
  ...quranCatalog, id: 'saadi', title: 'Тафсир Саади', arabic: 'تفسير السعدي', href: saadiPath,
  books: quranCatalog.books.map(book => ({ ...book, href: toSaadiPath(book.href) })),
};

const arabic: Readonly<Record<string, string>> = arabicData.verses;
const seeAlso: Readonly<Record<string, string>> = russianLinks.seeAlso;
const rangesByAyah = new Map<string, (typeof russianLinks.ranges)[number]>(russianLinks.ranges.flatMap(range =>
  Array.from({ length: range.to - range.from + 1 }, (_, index) => [`${range.surah}:${range.from + index}`, range] as const)));

function commentHit(key: string, text: string, language: 'ar' | 'ru') {
  const [surah, ayah] = key.split(':').map(Number);
  return { key, text, language, normalized: normalizeSearch(text), href: saadiAyahPath(surah, ayah) };
}

function russianCommentLink(key: string) {
  const range = rangesByAyah.get(key);
  const rangeEnd = range && `${range.surah}:${range.to}`;
  return rangeEnd && rangeEnd !== key ? rangeEnd : seeAlso[key];
}

export function findSaadiCommentByAddress(key: string) {
  const russianKey = saadiRussianVerses[key]?.trim() ? key : russianCommentLink(key) ?? key;
  const russianText = saadiRussianVerses[russianKey];
  if (russianText?.trim()) return commentHit(russianKey, russianText, 'ru');
  const arabicText = arabic[key];
  return arabicText?.trim() ? commentHit(key, arabicText, 'ar') : undefined;
}

function indexComments(language: 'ar' | 'ru') {
  const verses = language === 'ar' ? arabic : saadiRussianVerses;
  return Object.entries(verses).filter(([, text]) => text.trim()).map(([key, text]) => commentHit(key, text, language));
}
const commentIndexes: Partial<Record<'ar' | 'ru', ReturnType<typeof indexComments>>> = {};
export function findSaadiComments(terms: ReturnType<typeof searchTermGroups>, language: 'ar' | 'ru', expanded = false) {
  // Cross references are navigation only. A shared comment is indexed at its text-bearing ayah.
  const rows = commentIndexes[language] ??= indexComments(language);
  return rows.filter(row => matchesSearchTerms(row.normalized, terms, expanded));
}

export function readSaadiView(pathname: string) {
  const quran = readQuranView(pathname.replace(/^\/quran\/saadi(?=\/|$)/, quranCatalog.href));
  if (!quran) return null;
  if (!quran.ayahs) return { ...quran, collection: saadiCatalog.id, title: saadiCatalog.title };
  const ayahs = quran.ayahs.map(ayah => {
    const key = `${ayah.surah}:${ayah.ayah}`;
    const range = rangesByAyah.get(key);
    return { ...ayah, href: toSaadiPath(ayah.href), saadiBook: {
      arabic: arabic[key] ?? '', russian: ayah.tafsir,
      russianRange: range ? `${range.surah}:${range.from}-${range.to}` : undefined,
      russianSee: russianCommentLink(key),
    } };
  });
  return { ...quran, collection: saadiCatalog.id, ayahs,
    canonicalPath: quran.canonicalPath && toSaadiPath(quran.canonicalPath) };
}
