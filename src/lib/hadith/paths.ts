import type { Collection } from './collections';
import surahs from '../../data/surahs.json';

const transliteration: Record<string, string> = {
  а:'a', б:'b', в:'v', г:'g', д:'d', е:'e', ё:'yo', ж:'zh', з:'z', и:'i', й:'y', к:'k', л:'l', м:'m', н:'n', о:'o', п:'p', р:'r', с:'s', т:'t', у:'u', ф:'f', х:'kh', ц:'ts', ч:'ch', ш:'sh', щ:'shch', ъ:'', ы:'y', ь:'', э:'e', ю:'yu', я:'ya',
};
export const quranReaderPath = '/quran/read';
export const saadiReaderPath = '/quran/saadi';
export const surahPath = (surah: typeof surahs[number]) => `${quranReaderPath}/surah/${chapterSlug({ id: String(surah.num), title_ru: surah.name_ru })}`;
const surahPaths = new Map(surahs.map(surah => [surah.num, surahPath(surah)]));
export function quranAyahPath(surah: number, ayah: number) {
  const path = surahPaths.get(surah);
  if (!path) throw new Error(`Unknown surah ${surah}`);
  return `${path}#quran-ayah-${surah}-${ayah}`;
}
export const saadiAyahPath = (surah: number, ayah: number) => quranAyahPath(surah, ayah).replace(quranReaderPath, saadiReaderPath);
export const unassignedChapter = (book: number) => ({ id: `unassigned-${book}`, book_id: book, title_ru: 'Хадисы без указанной главы' });
export function titleWords(title: string) {
  return [...title.toLowerCase()].map(char => transliteration[char] ?? char).join('')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').split('-').filter(Boolean);
}
export function bookSlug(book: { id: number; title_ru: string }) {
  const title = book.title_ru.trim().replace(/^\d+\.\s*/, '');
  return titleWords(title).join('-') || `kniga-${book.id}`;
}
export function chapterSlug(chapter: { id: string; title_ru: string }) {
  const title = chapter.title_ru.trim().replace(/^\d+\.\s*/, '').replace(/^Глава\s*:?\s*/i, '');
  const words = titleWords(title);
  const short: string[] = [];
  for (const word of words) {
    if (short.join('-').length + word.length + (short.length ? 1 : 0) > 72) break;
    short.push(word);
    if (short.length === 8) break;
  }
  return `${chapter.id.toLowerCase()}-${short.join('-') || 'glava'}`;
}
export function chapterPath(collection: Pick<Collection, 'collection' | 'books'>, chapter: { id: string; title_ru: string; book_id: number }) {
  const book = collection.books.find(book => book.id === chapter.book_id);
  if (!book) throw new Error(`Unknown book ${chapter.book_id} in ${collection.collection}`);
  return `/library/${collection.collection}/${bookSlug(book)}/${chapterSlug(chapter)}`;
}
