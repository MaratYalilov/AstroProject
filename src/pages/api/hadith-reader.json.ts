import type { APIRoute } from 'astro';
import { chaptersFor, readView, searchLibrary, type SearchGroup, type HybridSearchMatch } from '../../lib/hadith/reader';
import { searchGradeOptions } from '../../lib/hadith/grading';
import { canShowCatalog, hybridHadithScope, shouldRefineTopics } from '../../lib/hadith/hybridSearch';
import { exactCatalogCard, semanticCatalogCard } from '../../lib/library-search/fastingCatalog';
import { hadithSearchEndpoint, semanticHadithMatches, semanticHadithTopicIds } from '../../lib/hadith/hybridSearchService';

export const prerender = false;
function readerResponse(data: unknown) {
  return new Response(JSON.stringify(data ?? { error: 'Раздел не найден' }), {
    status: data === null ? 404 : 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, follow' },
  });
}

export const GET: APIRoute = ({ url, request }) => {
  const params = url.searchParams;
  let data: unknown = null;
  if (params.get('action') === 'chapters') data = chaptersFor(params.get('collection') ?? '', Number(params.get('book')));
  if (params.get('action') === 'read') data = readView(params.get('path') ?? '/library');
  if (params.get('action') === 'search') {
    const rawPage = Number(params.get('page') ?? 1);
    const page = Number.isFinite(rawPage) ? Math.max(1, Math.min(10000, Math.floor(rawPage))) : 1;
    const grade = params.get('grade') ?? '';
    if (grade && !searchGradeOptions.some(option => option.id === grade)) return new Response(JSON.stringify({ error: 'Неизвестная оценка достоверности' }), { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    const group = params.get('group') ?? 'all';
    if (!['all', 'topic', 'ayah', 'tafsir', 'hadith'].includes(group)) return new Response(JSON.stringify({ error: 'Неизвестная группа поиска' }), { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    const hadithField = params.get('hadithField') ?? 'all';
    if (hadithField !== 'all' && hadithField !== 'text' && hadithField !== 'explanation') return new Response(JSON.stringify({ error: 'Неизвестная область поиска по хадисам' }), { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    const query = (params.get('q') ?? '').trim().slice(0, 200);
    const scope = params.get('scope') ?? '';
    const find = (matches?: HybridSearchMatch[], topicIds?: string[]) =>
      searchLibrary(query, scope, page, grade, group as SearchGroup, hadithField, matches, topicIds);
    const endpoint = params.get('hybrid') === '1' && hadithSearchEndpoint(url.hostname);
    if (endpoint && shouldRefineTopics(scope, query, group as SearchGroup)) {
      return semanticHadithTopicIds(endpoint, query, request.signal).then(ids => {
        const results = find(undefined, ids);
        return readerResponse(ids === undefined ? { ...results, hybridUnavailable: true } : results);
      });
    }
    const hybridScope = endpoint && hybridHadithScope(scope, query, grade, group as SearchGroup);
    const useCatalog = canShowCatalog(scope, group as SearchGroup, page, grade, hadithField, query);
    const exact = useCatalog ? exactCatalogCard(query) : undefined;
    const rerankParam = params.get('rerank');
    const rerank = rerankParam === '1' ? true : rerankParam === '0' ? false : undefined;
    if (endpoint && (hybridScope || (useCatalog && !exact))) {
      return Promise.all([
        hybridScope ? semanticHadithMatches(endpoint, hybridScope, query, hadithField, request.signal, rerank) : undefined,
        useCatalog && !exact ? semanticCatalogCard(endpoint, query, request.signal) : exact,
      ]).then(([matches, catalogCard]) => readerResponse({ ...find(matches), catalogCard,
        hybridUnavailable: hybridScope && matches === undefined ? true : undefined }));
    }
    data = { ...find(), catalogCard: exact };
  }
  return readerResponse(data);
};
