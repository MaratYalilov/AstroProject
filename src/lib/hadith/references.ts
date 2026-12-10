import { indexes } from './collections';

export type HadithReference = string | { collection?: string; number?: number; title?: string; url?: string };

export function referenceUrl(reference: HadithReference): string {
  const url = typeof reference === 'string' ? reference : reference.url;
  if (url && /^https?:\/\//.test(url)) return url;
  if (typeof reference !== 'string' && reference.collection && reference.number !== undefined) {
    const index = indexes.get(reference.collection);
    const record = index?.numbers.get(String(reference.number));
    return record && index ? index.paths.get(record.id) ?? '' : '';
  }
  return '';
}
