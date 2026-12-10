import catalogRaw from '../data/quran-index/quran-index-tafsirs.json?raw';
import { saadiAyahPath } from '../lib/hadith/paths';

interface TafsirEntry {
  book: string;
  sura: number;
  aya: number;
  title: string;
  paragraphs: string[];
}
interface TafsirBinding {
  entry_id: string;
  original_title: string;
  was_english_abridgement: boolean;
}
const catalog = JSON.parse(catalogRaw) as {
  sources: Record<string, TafsirBinding>;
  entries: Record<string, TafsirEntry>;
  russian_entries: Record<string, { paragraphs: string[]; raw_text_sha256: string }>;
  databases: Record<string, { title: string; path: string; sha256: string }>;
};

export function localTafsir(sourceId: string) {
  // Lookup only known identifiers; request parameters never become file paths or SQL.
  const binding = Object.hasOwn(catalog.sources, sourceId) ? catalog.sources[sourceId] : undefined;
  if (!binding) return undefined;
  const entry = catalog.entries[binding.entry_id];
  const russian = catalog.russian_entries[`${entry.sura}:${entry.aya}`];
  const language = russian?.paragraphs.length ? 'ru' : 'ar';
  const readerTitle = language === 'ru' ? `Ас-Саади, толкование ${entry.sura}:${entry.aya} (русский перевод)` : `${entry.title} (арабский текст)`;
  const linkTitle = language === 'ar' || entry.book === 'sa3dy' ? readerTitle : `${entry.title} · читать ас-Саади по-русски`;
  return { ...entry, binding, database: catalog.databases[entry.book], sourceId,
    russian, language, readerTitle, linkTitle, russianDatabase: catalog.databases.russian };
}

export function originalLocalTafsir(sourceId: string) {
  const binding = Object.hasOwn(catalog.sources, sourceId) ? catalog.sources[sourceId] : undefined;
  return binding ? catalog.entries[binding.entry_id] : undefined;
}
export const localTafsirPath = (sourceId: string) => `/quran/tafsir/${encodeURIComponent(sourceId)}`;

export function localizeTafsirSource<T extends { title: string; url?: string }>(sourceId: string, source: T) {
  const local = localTafsir(sourceId);
  if (!local) return source;
  return {
    ...source,
    title: local.title,
    url: local.book === 'sa3dy' ? saadiAyahPath(local.sura, local.aya) : localTafsirPath(sourceId),
    original_title: local.binding.original_title,
    local_snapshot: { ...local.database, table: local.book, sura: local.sura, aya: local.aya },
    local_reader: {
      language: local.language,
      title: local.readerTitle,
      snapshot: { ...(local.language === 'ru' ? local.russianDatabase : local.database),
        table: local.language === 'ru' ? 'russian' : local.book, sura: local.sura, aya: local.aya },
    },
  };
}
