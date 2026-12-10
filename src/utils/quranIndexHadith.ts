import catalogRaw from '../data/quran-index/hadith-sources.json?raw';
import { indexes } from '../lib/hadith/collections';

interface HadithBinding {
  collection: string;
  cited_number: string;
  status: 'available' | 'pending_collection';
  record_id?: string;
  canonical_number?: string;
}
const catalog = JSON.parse(catalogRaw) as {
  bindings: Record<string, HadithBinding>;
  collections: Record<string, { path: string; sha256: string }>;
};

export function localHadithSource(sourceId: string) {
  return Object.hasOwn(catalog.bindings, sourceId) ? catalog.bindings[sourceId] : undefined;
}

export function localizeHadithSource<T extends { title: string; url?: string }>(sourceId: string, source: T) {
  const binding = localHadithSource(sourceId);
  if (!binding) return source;
  return {
    ...source,
    url: binding.status === 'available' && binding.record_id
      ? indexes.get(binding.collection)?.paths.get(binding.record_id) : undefined,
    availability: binding.status,
    local_hadith: {
      collection: binding.collection,
      cited_number: binding.cited_number,
      record_id: binding.record_id,
      canonical_number: binding.canonical_number,
      file: catalog.collections[binding.collection],
    },
  };
}
