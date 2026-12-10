import type { HadithSearchField } from './collections';
import type { HybridSearchMatch } from './reader';
import { isHybridCollection, type HybridScope } from './hybridSearch';

export function hadithSearchEndpoint(hostname: string): URL | undefined {
  const configured = process.env.HADITH_SEARCH_URL?.trim();
  if (configured) {
    try {
      const root = new URL(configured);
      if (root.protocol === 'http:' || root.protocol === 'https:') return new URL('/search', root);
    } catch {
      return;
    }
  }
  if (process.env.NODE_ENV === 'development' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
    return new URL('http://127.0.0.1:8766/search');
  }
}

export async function semanticHadithMatches(endpoint: URL, scope: HybridScope, query: string, field: HadithSearchField,
  signal: AbortSignal, rerank?: boolean): Promise<HybridSearchMatch[] | undefined> {
  try {
    const url = new URL(endpoint);
    url.search = new URLSearchParams({ q: query, field, scope }).toString();
    if (rerank ?? (scope === 'all')) url.searchParams.set('rerank', '1');
    let response = await fetch(url, { signal, redirect: 'error' });
    if (scope === 'all' && rerank === undefined && response.status === 503 && !signal.aborted) {
      await response.body?.cancel();
      url.searchParams.delete('rerank');
      response = await fetch(url, { signal, redirect: 'error' });
    }
    if (!response.ok) return;
    const matches: unknown = await response.json();
    if (!Array.isArray(matches) || matches.length > 60) return;
    if (!matches.every(match => match && typeof match.id === 'string' && typeof match.excerpt === 'string'
      && match.excerpt.trim() && (match.field === 'text' || match.field === 'explanation'))) return;
    return matches.flatMap(match => {
      const collection = match.collection ?? (scope === 'all' ? undefined : scope);
      return isHybridCollection(collection) && (scope === 'all' || collection === scope)
        ? [{ id: match.id, field: match.field, excerpt: match.excerpt, collection }] : [];
    });
  } catch {
    return undefined;
  }
}

export async function semanticHadithTopicIds(endpoint: URL, query: string, signal: AbortSignal): Promise<string[] | undefined> {
  try {
    const url = new URL('/search/topics', endpoint);
    url.searchParams.set('q', query);
    const response = await fetch(url, { signal, redirect: 'error' });
    if (!response.ok) return;
    const ids: unknown = await response.json();
    if (Array.isArray(ids) && ids.length <= 10 && ids.every(id => typeof id === 'string' && id.length <= 100)) return ids;
  } catch {
    return undefined;
  }
}
