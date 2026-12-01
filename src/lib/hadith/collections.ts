import bukhari from '../../data/hadis/bukhari_hutba.json';
import muslim from '../../data/hadis/muslim_hutba.json';
import abudawud from '../../data/hadis/abudawud_hutba.json';
import tirmidhi from '../../data/hadis/tirmidhi_hutba.json';
import { normalizeSearch as normalize } from './searchText';
import type { HadithReference } from './references';
import type { HadithGrade } from './grading';
export { normalize };

export type HadithPart = { kind: string; text: string };
export type HadithSearchField = 'all' | 'text' | 'explanation';

interface HadithSearchFragment {
  field: Exclude<HadithSearchField, 'all'>;
  language: 'ru' | 'ar';
  body: string;
  normalized: string;
}

export interface HadithRecord {
  id: string;
  book_id: number;
  chapter_id: string | null;
  hadith_numbers: (number | string)[];
  arabic: { parts: HadithPart[] };
  grades?: HadithGrade[];
  russian: {
    full_text: string;
    source_id: string;
    scope?: string;
    parts?: HadithPart[];
    explanations?: { kind: string; title?: string; text: string; references?: HadithReference[] }[];
  };
}
export type ChapterIntroPart = {
  id?: string;
  ar: string;
  ru?: string;
  verse?: { surah: number; ayah: number };
  afterNumber?: number;
  section?: string;
};

export interface Collection {
  collection: string;
  title_ru: string;
  title_ar: string;
  translation_sources: Record<string, { title: string }>;
  books: { id: number; title_ru: string; title_ar: string }[];
  chapters: { id: string; book_id: number; title_ru: string; title_ar: string; intro?: ChapterIntroPart[] }[];
  records: HadithRecord[];
}
// Register future corpora here using the same normalized schema.
export const collections: Collection[] = [bukhari, muslim, abudawud, tirmidhi];
export const plannedCollections: { id: string; title: string; arabic: string }[] = [];
export const text = (value: string) => value.replace(/[\u2013\u2014]/g, '-');
export const collectionPath = (collection: Collection) => `/hadith-sbornik/${collection.collection}`;
export const recordPath = (collection: Collection, record: HadithRecord) => {
  const number = record.hadith_numbers[0];
  const variants = collection.records.filter(r => r.hadith_numbers.some(n => String(n) === String(number)));
  const variant = variants.indexOf(record) + 1;
  return `${collectionPath(collection)}/${encodeURIComponent(String(number))}${variant > 1 ? `-${variant}` : ''}`;
};

const narrationKinds = new Set(['isnad', 'matn', 'matn_reference']);
export function hadithTextAndNotes(record: HadithRecord) {
  const russianParts = record.russian.parts ?? [];
  const russianNotes = [...russianParts.filter(part => !narrationKinds.has(part.kind)), ...(record.russian.explanations ?? [])];
  const arabicText = record.arabic.parts.filter(part => narrationKinds.has(part.kind)).map(part => part.text).join(' ');
  let russianText = russianParts.filter(part => narrationKinds.has(part.kind)).map(part => part.text).join(' ');
  if (!russianParts.some(part => (part.kind === 'matn' || part.kind === 'matn_reference') && part.text.trim())) {
    // Some translations only mark the isnad and notes, leaving the matn in full_text.
    russianText = record.russian.full_text;
    if (russianNotes.length) {
      russianText = russianText.replace(/\s+/g, ' ');
      for (const note of russianNotes) {
        const body = note.text.trim().replace(/\s+/g, ' ');
        if (body) russianText = russianText.replace(body, ' ');
      }
      russianText = russianText.replace(/\s+/g, ' ').trim();
    }
  }
  return { arabicText, russianText, russianNotes };
}

function indexHadithSearch(record: HadithRecord) {
  const fragments: HadithSearchFragment[] = [];
  const add = (field: HadithSearchFragment['field'], language: HadithSearchFragment['language'], body: string) => {
    if (body.trim()) fragments.push({ field, language, body, normalized: normalize(body) });
  };
  const { arabicText, russianText, russianNotes } = hadithTextAndNotes(record);
  add('text', 'ru', russianText);
  add('text', 'ar', arabicText);
  for (const note of russianNotes) add('explanation', 'ru', note.text);
  for (const note of record.arabic.parts) {
    if (!narrationKinds.has(note.kind)) add('explanation', 'ar', note.text);
  }
  return { record, fragments };
}

export const indexes = new Map(collections.map(collection => [collection.collection, {
  numbers: new Map(collection.records.slice().reverse().flatMap(record => record.hadith_numbers.map(number => [String(number), record] as const))),
  search: collection.records.map(indexHadithSearch),
}]));
