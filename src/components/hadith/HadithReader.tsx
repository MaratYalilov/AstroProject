import React, { useEffect, useRef, useState } from 'react';
import { Library, BookOpen, PanelLeftClose, PanelLeftOpen, PanelRight, ChevronDown, ChevronRight, Search, ArrowUp, ArrowDown, LoaderCircle, Settings } from 'lucide-react';
import type { ReaderCatalog, ReaderView, ReaderRecord, SearchResults, SearchGroup } from '../../lib/hadith/reader';
import type { ChapterIntroPart, HadithPart, HadithSearchField } from '../../lib/hadith/collections';
import { displayGrades, searchGradeOptions, gradeLabel, collectionMembership, recordGrades } from '../../lib/hadith/grading';
import { searchRanges, verseAddressKey } from '../../lib/hadith/searchText';
import { canShowCatalog, hybridHadithScope, shouldRefineTopics } from '../../lib/hadith/hybridSearch';
import { quranAyahPath } from '../../lib/hadith/paths';
import { readerRedirect, targetForFragment } from '../../lib/hadith/readerLocation';
import { hadithTopicsId } from '../../lib/library-search/paths';
import { collectionSymbols } from '../../lib/hadith/symbols';
import CollectionBookIcon from './CollectionBookIcon';
import HadithTopicsChapter from './HadithTopicsChapter';
import HadithTopicsTree from './HadithTopicsTree';
import QuranAyah from './QuranAyah';
import QuranTopicsIntro from './QuranTopicsIntro';
import { useQuranAudio } from './useQuranAudio';

type Chapter = { id: string; book_id: number; title_ru: string; title_ar: string; count: number; href: string };
const clean = (value: string) => value.replace(/[\u2013\u2014]/g, '-');
function ChapterIntro({ part, showArabic }: { part: ChapterIntroPart; showArabic: boolean }) {
  if (!showArabic && !part.ru && !part.verse) return null;
  return <blockquote className="reader-hadith" id={part.id ? `hadith-${part.id}` : undefined}>
    {part.section && <p className="reader-source">{part.section}</p>}
    {part.verse && <a className="reader-reference" href={quranAyahPath(part.verse.surah, part.verse.ayah)}>Коран, {part.verse.surah}:{part.verse.ayah}</a>}
    {showArabic && <p className="arab reader-arabic" lang="ar" dir="rtl">{part.ar}</p>}
    {part.ru && <p className="reader-translation">{part.ru}</p>}
  </blockquote>;
}

const base = '/library';
const readerRoute = /^\/(?:library|quran\/(?:read|saadi|topics))(?:[/?#]|$)/;
const partLabels: Record<string, string> = {
  matn_reference: 'Отсылка к матну',
  tirmidhi_comment: 'Комментарий ат-Тирмизи',
  compiler_comment: 'Комментарий составителя',
  narrator_comment: 'Комментарий передатчика',
  editorial_note: 'Редакционное примечание',
  transmission_note: 'Примечание о передаче',
  attributed_wording_note: 'Вариант формулировки',
};
const translationLabels: Record<string, string> = {
  isnad: 'Иснад',
  matn: 'Матн',
  matn_reference: 'Отсылка к матну',
};
async function api<T>(params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/hadith-reader.json?${new URLSearchParams(params)}`, { signal });
  if (!response.ok) throw new Error(response.status === 404 ? 'Раздел не найден.' : 'Не удалось загрузить данные. Повторите попытку.');
  return response.json();
}
function ordinaryClick(event: React.MouseEvent) { return !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0; }
const outlineGroups = [
  { id: 'quran', title: 'Коран и тафсир' },
  { id: 'hadith', title: 'Хадисы' },
] as const;
const outlineRow = '.reader-tree-row, .reader-chapter-row';
function handleOutlineKeyDown(event: React.KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const { key, currentTarget: outline, target: row } = event;
  if (!(row instanceof HTMLElement) || !row.matches(outlineRow)) return;

  const expanded = row.getAttribute('aria-expanded');
  let next: Element | null | undefined;
  switch (key) {
    case 'ArrowDown':
    case 'ArrowUp':
    case 'Home':
    case 'End': {
      const rows = Array.from(outline.querySelectorAll(outlineRow));
      const index = rows.indexOf(row);
      if (key === 'Home') next = rows[0];
      else if (key === 'End') next = rows.at(-1);
      else next = rows[index + (key === 'ArrowDown' ? 1 : -1)];
      break;
    }
    case 'ArrowRight':
      if (expanded === 'false' && !event.repeat) row.click();
      if (expanded === 'true') next = row.nextElementSibling?.querySelector(outlineRow);
      break;
    case 'ArrowLeft':
      if (expanded === 'true') row.click();
      else next = row.closest('.reader-books, .reader-chapters')?.previousElementSibling;
      break;
    default: return;
  }
  event.preventDefault();
  if (next instanceof HTMLElement && next.matches(outlineRow)) {
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest' });
  }
}
function Highlight({ value, query, expanded = false }: { value: string; query: string; expanded?: boolean }) {
  const parts: React.ReactNode[] = [];
  let offset = 0;
  for (const [start, end] of searchRanges(value, query, expanded)) {
    parts.push(value.slice(offset, start), <mark key={start}>{value.slice(start, end)}</mark>);
    offset = end;
  }
  parts.push(value.slice(offset));
  return <>{parts}</>;
}
function StructuredTranslation({ parts, collectionId }: { parts: HadithPart[]; collectionId: string }) {
  const notesTitle = collectionId === 'tirmidhi' ? 'Комментарий ат-Тирмизи и другие пометки' : 'Примечания';
  const groups: { notes: boolean; parts: HadithPart[] }[] = [];
  for (const part of parts) {
    const notes = !Object.hasOwn(translationLabels, part.kind);
    const previous = groups.at(-1);
    if (notes && previous?.notes) previous.parts.push(part);
    else groups.push({ notes, parts: [part] });
  }
  return groups.map(({ notes, parts }, i) => {
    if (!notes) {
      const [{ kind, text }] = parts;
      return <section className="reader-translation-part" key={i}>
        <h3 className="reader-label">{translationLabels[kind]}</h3>
        <p className={`reader-translation${kind === 'isnad' ? ' reader-isnad' : ''}`}>{clean(text)}</p>
      </section>;
    }
    return <section className="reader-notes reader-translation-notes" key={i} aria-label={notesTitle}>
      <h3 className="reader-label">{notesTitle}</h3>
      {parts.map(({ kind, text }, j) => <div className="reader-note" key={j}>
        {(parts.length > 1 || kind !== 'tirmidhi_comment') && partLabels[kind] && <h4>{partLabels[kind]}</h4>}
        <p className="reader-translation">{clean(text)}</p>
      </div>)}
    </section>;
  });
}
function Hadith({ record, collectionTitle, collectionId, showArabic }: { record: ReaderRecord; collectionTitle: string; collectionId: string; showArabic: boolean }) {
  const grades = displayGrades(recordGrades(collectionId, record.book_id, record.grades));
  const membership = collectionMembership(collectionId, record.book_id);
  const translationParts = record.russian.parts?.filter(part => part.text.trim());
  const explanations = record.russian.explanations?.filter(note =>
    collectionId !== 'bukhari' || note.title || note.references?.length ||
    !translationParts?.some(part => !Object.hasOwn(translationLabels, part.kind) && clean(part.text).trim() === clean(note.text).trim())
  );
  return <article id={decodeURIComponent(record.href.split('#')[1])} className="reader-hadith">
    <a href={record.href} className="reader-reference">{collectionTitle} · № {record.hadith_numbers.join(', ')}</a>
    {showArabic && <div className="arab reader-arabic" lang="ar" dir="rtl">
      {record.arabic.parts.map((part, i) => {
        const label = collectionId === 'tirmidhi' ? partLabels[part.kind] : undefined;
        return label ? <div className="reader-arabic-note" key={i}>
          <h3 className="reader-label" lang="ru" dir="ltr">{label}</h3>
          <div>{clean(part.text)}</div>
        </div> : <span key={i} className={part.kind === 'isnad' ? 'reader-isnad' : undefined}>{clean(part.text)}{' '}</span>;
      })}
    </div>}
    {translationParts?.length ? <StructuredTranslation parts={translationParts} collectionId={collectionId} /> : <>
      <h3 className="reader-label">{record.russian.scope === 'matn' ? 'Перевод матна' : 'Перевод'}</h3>
      <p className="reader-translation">{clean(record.russian.full_text) || (collectionId === 'tirmidhi' ? 'Русский перевод пока не добавлен.' : '')}</p>
    </>}
    {collectionId === 'tirmidhi' && record.russian.source_id !== 'tirmidhi_ru_pdf' && record.russian.full_text && record.sourceTitle && <p className="reader-label">{clean(record.sourceTitle)}</p>}
    {!!explanations?.length && <section className="reader-notes" aria-label="Примечания">
      <h3 className="reader-label">Примечания</h3>
      {explanations.map((note, i) => <div key={i} className="reader-note">
        {note.title && <h4>{clean(note.title)}</h4>}
        <p>{clean(note.text)}</p>
        {note.references?.map((url, j) => <a href={url} key={j} target={url.startsWith('/') ? undefined : '_blank'} rel="noopener noreferrer">Источник {j + 1}</a>)}
      </div>)}
    </section>}
    {!!grades.length && <section className="reader-notes reader-grading-inline reader-grading-list" aria-label="Оценка достоверности">
      <h3 className="reader-label">Оценка достоверности</h3>
      {grades.map(({ author, ru, ar, category }, i) => <p className="reader-grade" key={i}>
        {author && `${clean(author)} - `}{clean(ru)}
        {ar && <>{ru && ' '}<bdi className="arab reader-grade-ar" data-grade={category} title={gradeLabel(category)} lang="ar" dir="rtl">{ar}</bdi></>}
      </p>)}
    </section>}
    {membership && <section className="reader-notes reader-grading-inline" aria-label="Источник">
      <h3 className="reader-label">Источник</h3>
      <p className="reader-grade">{membership}</p>
    </section>}
  </article>;
}

export default function HadithReader({ catalog, initialView, enableHybrid = false }: { catalog: ReaderCatalog; initialView: ReaderView; enableHybrid?: boolean }) {
  const [view, setView] = useState(initialView);
  const [sidebar, setSidebar] = useState(true);
  const [expanded, setExpanded] = useState(initialView.collection ?? '');
  const [openBook, setOpenBook] = useState<number | undefined>(initialView.book);
  const [chapters, setChapters] = useState<Record<string, Chapter[]>>({});
  const [chapterLoading, setChapterLoading] = useState('');
  const [chapterError, setChapterError] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [searchScope, setSearchScope] = useState<string>(initialView.collection === hadithTopicsId ? hadithTopicsId : '');
  const [siteResource, setSiteResource] = useState<{ href: string; title: string } | null>(null);
  const [results, setResults] = useState<SearchResults | null>(null);
  const [searchPhase, setSearchPhase] = useState<'idle' | 'text' | 'refining'>('idle');
  const [searchError, setSearchError] = useState('');
  const [resultsOpen, setResultsOpen] = useState(true);
  const [page, setPage] = useState(1);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [gradeFilter, setGradeFilter] = useState('');
  const [hadithField, setHadithField] = useState<HadithSearchField>('all');
  const [searchGroup, setSearchGroup] = useState<SearchGroup>('all');
  const [showDown, setShowDown] = useState(false);
  const [headingAbove, setHeadingAbove] = useState(false);
  const [translationSize, setTranslationSize] = useState(16);
  const [arabicSize, setArabicSize] = useState(24);
  const [showArabic, setShowArabic] = useState(true);
  const [alwaysTafsir, setAlwaysTafsir] = useState(false);
  const [temporaryArabicTarget, setTemporaryArabicTarget] = useState('');
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const chapterHeading = useRef<HTMLHeadingElement>(null);
  const treeScroller = useRef<HTMLElement>(null);
  const settingsPanel = useRef<HTMLDetailsElement>(null);
  const resultsScroller = useRef<HTMLElement>(null);
  const navRequest = useRef<AbortController | null>(null);
  const selectedCollection = catalog.find(c => c.id === view.collection);
  const hasChapter = !!view.chapter;
  const showResults = !!submitted && resultsOpen;
  const showRight = showResults && (hasChapter || !!siteResource);
  const inlineResults = showResults && !showRight;
  const centeredSearch = !view.collection && !siteResource && !submitted;
  const isSaadi = view.collection === 'saadi';
  const isQuran = view.collection === 'quran' || view.collection === 'quran-topics' || isSaadi;
  const isHadithIndex = view.collection === hadithTopicsId;
  const indexSearch = searchScope === hadithTopicsId;
  const showHadithFilters = ![hadithTopicsId, 'quran', 'quran-topics', 'saadi'].includes(searchScope);
  const searching = searchPhase === 'text';
  const refining = searchPhase === 'refining';
  const quranAudio = useQuranAudio();
  useEffect(() => { quranAudio.stop(); }, [view, siteResource, quranAudio.stop]);
  useEffect(() => {
    if (!submitted) setSearchScope(scope => (scope || view.collection === hadithTopicsId) ? view.collection ?? '' : '');
  }, [view.collection, submitted]);

  useEffect(() => {
    const collapseSettings = (event: Event) => {
      const panel = settingsPanel.current;
      if (panel?.open && event.target instanceof Node && !panel.contains(event.target)) panel.open = false;
    };
    document.addEventListener('pointerdown', collapseSettings, true);
    document.addEventListener('focusin', collapseSettings);
    return () => {
      document.removeEventListener('pointerdown', collapseSettings, true);
      document.removeEventListener('focusin', collapseSettings);
    };
  }, []);

  function openLinkedSearch(url: URL, collection?: string) {
    const topicQuery = url.searchParams.get('q')?.trim().slice(0, 200) ?? '';
    if (!topicQuery) return;
    const requestedPage = Number(url.searchParams.get('page'));
    setQuery(topicQuery); setSubmitted(topicQuery); setSearchScope(collection === hadithTopicsId ? hadithTopicsId : '');
    setSearchGroup(collection === 'quran-topics' && verseAddressKey(topicQuery) ? 'topic' : 'all');
    setGradeFilter(''); setResultsOpen(true);
    setPage(Number.isInteger(requestedPage) ? Math.min(10000, Math.max(1, requestedPage)) : 1);
  }

  async function navigate(path: string, { push = true, revealArabic = false, keepSidebar = false } = {}) {
    navRequest.current?.abort();
    const controller = new AbortController(); navRequest.current = controller;
    setLoading(true); setError('');
    try {
      const next = await api<ReaderView>({ action: 'read', path }, controller.signal);
      if (controller.signal.aborted) return;
      const requested = new URL(path, window.location.href);
      if (push) openLinkedSearch(requested, next.collection);
      setSiteResource(null);
      setTemporaryArabicTarget(revealArabic ? next.target ?? '' : '');
      setView(next); setExpanded(next.collection ?? ''); setOpenBook(next.book);
      const destination = new URL(readerRedirect(requested, next) ?? requested, requested);
      const state = { ...window.history.state, readerResourceTitle: null, readerFragment: destination.hash };
      const address = destination.pathname + destination.search;
      if (push) window.history.pushState(state, '', address);
      else window.history.replaceState(state, '', address);
      if (!keepSidebar && next.chapter && window.matchMedia('(max-width: 800px)').matches) setSidebar(false);
    } catch (err) { if (!controller.signal.aborted) setError((err as Error).message); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }
  function follow(event: React.MouseEvent<HTMLAnchorElement>, path: string, options?: { revealArabic?: boolean; keepSidebar?: boolean }) {
    if (!ordinaryClick(event)) return;
    event.preventDefault(); void navigate(path, options);
  }
  function followCatalogLink(event: React.MouseEvent<HTMLAnchorElement>, link: { href: string; title: string }) {
    if (readerRoute.test(link.href)) {
      follow(event, link.href);
    } else if (ordinaryClick(event)) {
      event.preventDefault();
      navRequest.current?.abort();
      setLoading(false); setError('');
      setSiteResource(link);
      window.history.pushState({ ...window.history.state, readerResourceTitle: link.title, readerFragment: '' }, '', link.href);
      if (window.matchMedia('(max-width: 800px)').matches) setSidebar(false);
    }
  }
  function followContentLink(event: React.MouseEvent<HTMLDivElement>) {
    if (!showResults || event.defaultPrevented || !ordinaryClick(event)) return;
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!(link instanceof HTMLAnchorElement) || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
    if (link.origin !== window.location.origin || !readerRoute.test(link.pathname) || link.getAttribute('href')?.startsWith('#')) return;
    event.preventDefault();
    void navigate(link.pathname + link.search + link.hash);
  }
  function followOutline(event: React.MouseEvent<HTMLAnchorElement>, path: string) {
    follow(event, path, { keepSidebar: event.detail === 0 });
  }
  function jumpToAyah(event: React.MouseEvent<HTMLAnchorElement>, id: string) {
    if (!ordinaryClick(event)) return;
    const container = scroller.current;
    const target = document.getElementById(`quran-ayah-${id}`);
    if (!container || !target || !container.contains(target)) return;
    event.preventDefault();
    // Native fragment navigation fires popstate and reloads the chapter through our router.
    // Keep the target in this history entry while displaying the chapter address.
    window.history.replaceState({ ...window.history.state, readerFragment: `#quran-ayah-${id}` }, '', window.location.pathname + window.location.search);
    const inset = parseFloat(window.getComputedStyle(container).scrollPaddingTop) || 0;
    container.scrollTo({ top: container.scrollTop + target.getBoundingClientRect().top - container.getBoundingClientRect().top - inset, behavior: 'instant' });
    checkDown();
  }
  useEffect(() => {
    const pop = () => {
      if (window.history.state?.readerResourceTitle) {
        navRequest.current?.abort();
        setLoading(false); setError('');
        setSiteResource({ href: location.pathname + location.search + location.hash, title: window.history.state.readerResourceTitle });
        return;
      }
      const fragment = window.location.hash || window.history.state?.readerFragment || '';
      void navigate(window.location.pathname + window.location.search + fragment, { push: false });
    };
    window.addEventListener('popstate', pop);
    const fragment = window.location.hash || window.history.state?.readerFragment;
    const target = fragment && targetForFragment(initialView, fragment);
    if (target) {
      window.history.replaceState({ ...window.history.state, readerFragment: fragment }, '', window.location.pathname + window.location.search);
      setView({ ...initialView, target });
    }
    openLinkedSearch(new URL(window.location.href), initialView.collection);
    return () => { window.removeEventListener('popstate', pop); navRequest.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!expanded || expanded === 'quran' || expanded === 'saadi' || expanded === hadithTopicsId || openBook === undefined) return;
    const key = `${expanded}/${openBook}`;
    if (chapters[key]) return;
    const controller = new AbortController();
    setChapterLoading(key); setChapterError('');
    api<Chapter[]>({ action: 'chapters', collection: expanded, book: String(openBook) }, controller.signal)
      .then(data => setChapters(prev => ({ ...prev, [key]: data })))
      .catch(err => { if (!controller.signal.aborted) setChapterError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setChapterLoading(''); });
    return () => controller.abort();
  }, [expanded, openBook, chapters]);
  useEffect(() => {
    const tree = treeScroller.current;
    if (!tree) return;
    const collectionRow = tree.querySelector('.reader-collection-row[aria-expanded="true"]');
    const bookRow = tree.querySelector('.reader-book-row[aria-expanded="true"]');
    const updateOffsets = () => {
      tree.style.setProperty('--reader-collection-height', `${collectionRow?.getBoundingClientRect().height ?? 0}px`);
      tree.style.setProperty('--reader-book-height', `${bookRow?.getBoundingClientRect().height ?? 0}px`);
    };
    updateOffsets();
    const observer = new ResizeObserver(updateOffsets);
    if (collectionRow) observer.observe(collectionRow);
    if (bookRow) observer.observe(bookRow);
    return () => observer.disconnect();
  }, [sidebar, expanded, openBook]);
  useEffect(() => {
    if (!expanded) treeScroller.current?.scrollTo({ top: 0 });
  }, [expanded]);
  useEffect(() => {
    if (!sidebar || expanded !== view.collection || openBook !== view.book || !view.chapter) return;
    const tree = treeScroller.current;
    const active = tree?.querySelector<HTMLElement>('[aria-current="page"]') ?? tree?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!tree || !active) return;
    const positionChapter = () => {
      // Leave enough trailing room to position even the final chapter near the upper third.
      tree.style.setProperty('--reader-tree-tail', `${Math.ceil(tree.clientHeight * 2 / 3)}px`);
      if (document.activeElement !== active && tree.contains(document.activeElement)) return;
      const offset = active.getBoundingClientRect().top - tree.getBoundingClientRect().top;
      tree.scrollTop = Math.max(0, tree.scrollTop + offset - tree.clientHeight / 3);
    };
    const frame = requestAnimationFrame(positionChapter);
    window.addEventListener('resize', positionChapter);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', positionChapter); };
  }, [sidebar, expanded, openBook, chapters, view.collection, view.book, view.chapter, view.target]);
  useEffect(() => {
    const q = submitted.trim().slice(0, 200);
    if (!q) {
      setSearchPhase('idle');
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const params = { action: 'search', q, scope: searchScope,
      page: String(page), grade: gradeFilter, group: searchGroup, hadithField };
    const refine = enableHybrid && (shouldRefineTopics(params.scope, q, searchGroup)
      || hybridHadithScope(params.scope, q, gradeFilter, searchGroup)
      || canShowCatalog(params.scope, searchGroup, page, gradeFilter, hadithField, q));
    setSearchPhase('text');
    setSearchError('');

    async function runSearch() {
      let textResults: SearchResults | undefined;
      try {
        textResults = await api<SearchResults>(params, signal);
        if (signal.aborted) return;
        setResults(textResults);
        if (!refine) {
          if (textResults.page !== page) setPage(textResults.page);
          return;
        }

        setSearchPhase('refining');
        const combined = await api<SearchResults>({ ...params, hybrid: '1' }, signal);
        if (!signal.aborted) {
          setResults(combined);
          if (combined.page !== page) setPage(combined.page);
        }
      } catch (err) {
        if (signal.aborted) return;
        if (textResults) {
          setResults({ ...textResults, hybridUnavailable: true });
          if (textResults.page !== page) setPage(textResults.page);
        }
        else setSearchError(err instanceof Error ? err.message : 'Не удалось загрузить данные. Повторите попытку.');
      } finally {
        if (!signal.aborted) setSearchPhase('idle');
      }
    }

    void runSearch();
    return () => controller.abort();
  }, [submitted, searchScope, page, searchAttempt, gradeFilter, searchGroup, hadithField, enableHybrid]);
  useEffect(() => {
    if (resultsScroller.current) resultsScroller.current.scrollTop = 0;
  }, [submitted, searchScope, page, searchAttempt, gradeFilter, searchGroup, hadithField]);
  function checkDown() {
    const el = inlineResults ? resultsScroller.current : scroller.current;
    setShowDown(!!el && el.scrollHeight - el.clientHeight - el.scrollTop > 80);
  }
  function scrollDown() {
    const el = inlineResults ? resultsScroller.current : scroller.current;
    el?.scrollTo({ top: el.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = 0;
    if (view.target) {
      const href = view.records.find(record => record.id === view.target)?.href;
      const id = href ? decodeURIComponent(href.split('#')[1]) : `${isQuran ? 'quran-ayah' : 'hadith'}-${view.target}`;
      document.getElementById(id)?.scrollIntoView({ block: 'start' });
    }
    checkDown();
  }, [view]);
  useEffect(() => {
    const observer = new ResizeObserver(checkDown);
    if (content.current) observer.observe(content.current);
    if (scroller.current) observer.observe(scroller.current);
    if (resultsScroller.current) observer.observe(resultsScroller.current);
    return () => observer.disconnect();
  }, [inlineResults, siteResource, showResults]);
  useEffect(() => {
    setHeadingAbove(false);
    const root = scroller.current;
    const heading = chapterHeading.current;
    if (!root || !heading || !hasChapter) return;
    const observer = new IntersectionObserver(([entry]) => {
      setHeadingAbove(entry.boundingClientRect.bottom <= (entry.rootBounds?.top ?? root.getBoundingClientRect().top));
    }, { root, threshold: [0, 1] });
    observer.observe(heading);
    return () => observer.disconnect();
  }, [view, hasChapter]);
  useEffect(checkDown, [results, sidebar, resultsOpen]);
  useEffect(() => {
    document.title = `${siteResource?.title ?? view.title} | Библиотека | HUTBA`;
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (canonical) canonical.href = new URL(siteResource?.href ?? view.canonicalPath ?? window.location.pathname, canonical.href).href;
    let robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (view.noindex || new URLSearchParams(window.location.search).has('q')) {
      if (!robots) { robots = document.createElement('meta'); robots.name = 'robots'; document.head.appendChild(robots); }
      robots.content = 'noindex,follow';
    } else robots?.remove();
  }, [view, siteResource]);
  function search(event: React.FormEvent) {
    event.preventDefault();
    if (!query.trim()) return;
    setPage(1); setSubmitted(query.trim()); setResultsOpen(true); setGradeFilter(''); setSearchGroup('all');
    setSearchAttempt(value => value + 1);
  }
  function renderResults() {
    return <>
      <div className="reader-results-heading">
        <div><h2>Результаты поиска</h2><p>{submitted}</p></div>
        <button type="button" className="reader-icon" title="Скрыть результаты поиска" aria-label="Скрыть результаты поиска" aria-expanded={true} aria-controls="reader-search-results" onClick={() => setResultsOpen(false)}><PanelRight size={18} aria-hidden="true" /></button>
      </div>
      {showHadithFilters && (searchGroup === 'all' || searchGroup === 'hadith') && <label className="reader-search-filter">
        <span>Искать в хадисах</span>
        <select value={hadithField} onChange={event => { setHadithField(event.target.value as HadithSearchField); setPage(1); }}>
          <option value="all">В тексте и пояснениях</option>
          <option value="text">В тексте хадиса</option>
          <option value="explanation">В пояснениях</option>
        </select>
      </label>}
      {showHadithFilters && <label className="reader-search-filter">
        <span>Достоверность хадисов</span>
        <select value={gradeFilter} onChange={event => { setGradeFilter(event.target.value); setPage(1); }}>
          <option value="">Все оценки</option>
          {searchGradeOptions.map(option => <option key={option.id} value={option.id}>{option.label}{results && !searching ? ` (${results.gradeCounts[option.id] ?? 0})` : ''}</option>)}
        </select>
        <small>Фильтр применяется к хадисам. «Из двух Сахихов» - по принадлежности к сборнику; оговорки сохранены в тексте.</small>
      </label>}
      {searching ? <p className="reader-status" role="status"><LoaderCircle className="reader-spin" size={16} /> Поиск…</p> : searchError ? <p role="alert" className="reader-status">{searchError}</p> : results && <>
        {refining && <p className="reader-search-progress" role="status">
          <LoaderCircle className="reader-spin" size={16} aria-hidden="true" />
          Уточняем результаты поиска…
        </p>}
        {!indexSearch && <div className="reader-search-groups" role="group" aria-label="Группы результатов">
          {([['all', 'Все результаты'], ['topic', 'Темы'], ['ayah', 'Аяты'], ['tafsir', 'Тафсир'], ['hadith', 'Хадисы']] as const)
            .map(([id, title]) => {
              const pendingTopicCount = id === 'topic' && !results.counts.topic
                && enableHybrid && shouldRefineTopics(searchScope, submitted, 'topic')
                && (refining || !shouldRefineTopics(searchScope, submitted, searchGroup));
              return <button key={id} aria-pressed={searchGroup === id} onClick={() => { setSearchGroup(id); setPage(1); }}>
                {title}{id !== 'all' && !pendingTopicCount ? ` (${results.counts[id]})` : ''}
              </button>;
            })}
        </div>}
        {results.catalogCard && <section key={results.catalogCard.id} className="reader-catalog-card" aria-label="Подборка по теме">
          <small>Подборка · {results.catalogCard.topicLabel}</small>
          <h3>{results.catalogCard.title}</h3>
          {!!results.catalogCard.choices.length && <div className="reader-catalog-choices" role="group" aria-label="Уточнить тему">
            {results.catalogCard.choices.map(choice => <button type="button" key={choice} onClick={() => {
              setQuery(choice); setSubmitted(choice); setPage(1);
            }}>{choice}</button>)}
          </div>}
          <ul>{results.catalogCard.links.slice(0, 3).map(link => <li key={link.href}><a href={link.href} onClick={event => followCatalogLink(event, link)}>{link.source} · {link.title}</a></li>)}</ul>
          {results.catalogCard.links.length > 3 && <details><summary>Ещё источники ({results.catalogCard.links.length - 3})</summary>
            <ul>{results.catalogCard.links.slice(3).map(link => <li key={link.href}><a href={link.href} onClick={event => followCatalogLink(event, link)}>{link.source} · {link.title}</a></li>)}</ul>
          </details>}
        </section>}
        <p className="reader-status" role="status">{results.catalogCard ? 'Другие результаты поиска' : 'Найдено в выбранной группе'}: {results.total}</p>
        {results.hybridUnavailable && <p className="reader-status" role="status">Не удалось завершить уточнение результатов поиска.</p>}
        {results.expandedQuery && results.total > 0 && <p className="reader-status">Показаны совпадения с учётом вариантов слов.</p>}
        {(searchGroup === 'all' || searchGroup === 'topic') && results.topics.length > 0 && <section className="reader-topic-results" aria-label="Найденные темы">
          <h3>Темы и описания указателя</h3>
          {results.topics.map(topic => 'kind' in topic ? <a className="reader-hit" href={topic.href} key={`${topic.kind}:${topic.id}`} onClick={event => follow(event, topic.href)}>
            <span className="reader-hit-reference">{topic.title}</span>
            <p className="arab" lang="ar" dir="rtl">{topic.titleAr}</p>
            {topic.semantic && <small className="reader-match-label">По смыслу</small>}
            <small>Указатель хадисов · Джами’ аль-Усуль{topic.draftTranslation ? ' · рабочий перевод заголовка' : ''}</small>
          </a> : <a className="reader-hit" href={topic.href} key={topic.id} onClick={event => follow(event, topic.href)}>
            <span className="reader-hit-reference">{topic.title} · аятов: {topic.verseCount}</span>
            <p><Highlight value={topic.description} query={submitted} /></p>
            {topic.matched_field === 'alias' && <small>По поисковому варианту формулировки</small>}
            {!!topic.via_topic_ids.length && <small>По перекрёстной ссылке указателя</small>}
          </a>)}
          {searchGroup === 'all' && results.counts.topic > results.topics.length && <button onClick={() => { setSearchGroup('topic'); setPage(1); }}>Все темы ({results.counts.topic})</button>}
        </section>}
        {!results.total && !results.catalogCard && !(searchGroup === 'all' && results.topics.length) && !refining && <p className="reader-status">{indexSearch ? 'Рубрики не найдены.' : 'Попробуйте другое слово или номер аята либо хадиса.'}</p>}
        <div className="reader-hits">{results.hits.map(hit => hit.kind === 'surah' ? <a className="reader-hit" key={hit.id} href={hit.href} onClick={event => follow(event, hit.href)}>
          <strong>{hit.snippet}</strong>
        </a> : <article className="reader-hit" key={`${hit.collection}:${hit.id}`}>
          <a href={hit.href} onClick={event => follow(event, hit.href, { revealArabic: hit.language === 'ar' })}>
          <span className="reader-hit-reference">{hit.collectionTitle} · {hit.kind === 'ayah' || hit.kind === 'tafsir' ? '' : '№ '}{hit.numbers}</span>
          {hit.membership && <span className="reader-membership">{hit.membership}</span>}
          {hit.grade && hit.grade !== 'ungraded' && <span className="reader-hit-grade" data-grade={hit.grade}>{gradeLabel(hit.grade)}</span>}
          <p className={hit.language === 'ar' ? 'arab reader-hit-arabic' : undefined} lang={hit.language} dir={hit.language === 'ar' ? 'rtl' : undefined}><Highlight value={hit.snippet} query={hit.highlightQuery ?? results.expandedQuery ?? submitted} expanded={!!results.expandedQuery} /></p>
          </a>
          {hit.kind === 'ayah' && <small className="reader-match-label">{hit.matched_field === 'address' ? 'Точный адрес аята' : hit.matched_field === 'translation' ? 'Совпадение в переводе' : hit.matched_field === 'arabic' ? 'Совпадение в арабском тексте' : 'По тематическому указателю'}</small>}
          {hit.kind === 'hadith' && <small className="reader-match-label">{hit.matched_field === 'number' ? 'По номеру хадиса'
            : `${hit.semantic ? 'Совпадение по смыслу' : 'Совпадение'} ${hit.matched_field === 'explanation' ? 'в пояснении' : 'в тексте хадиса'}`}</small>}
          {hit.reasons?.map(reason => <div className="reader-topic-reason" key={reason.item_id}>
            <a href={reason.href} onClick={event => follow(event, reason.href)}><strong>{reason.title}: {reason.description}</strong></a>
            <p>{reason.explanation}</p>
            <small>{reason.basis_label}</small>
            {reason.key_phrase.text && <p>Ключевая цитата: «{clean(reason.key_phrase.text)}»</p>}
            {reason.qualification && <p>Оговорка: {reason.qualification}</p>}
            {reason.usage_note && <p>{reason.usage_note}</p>}
            {!!reason.context_verse_keys?.length && <p>Контекст: {reason.context_verse_keys.join(', ')}</p>}
            <small>Основание: {reason.sources.map(source => source.title).join('; ')}</small>
          </div>)}
          {!!hit.reasonCount && hit.reasonCount > (hit.reasons?.length ?? 0) && <small>Связей в указателе: {hit.reasonCount}. Остальные доступны при чтении аята.</small>}
        </article>)}</div>
        {results.total > 30 && <nav className="reader-pagination" aria-label="Страницы поиска">
          <button disabled={page === 1} onClick={() => setPage(p => p - 1)}>Назад</button>
          <span>{page} / {Math.ceil(results.total / 30)}</span>
          <button disabled={page * 30 >= results.total} onClick={() => setPage(p => p + 1)}>Далее</button>
        </nav>}
      </>}
    </>;
  }
  return <div className={`hadith-reader ${sidebar ? 'with-sidebar' : ''} ${showRight ? 'with-results' : ''}`} style={{ '--reader-translation-size': `${translationSize}px`, '--reader-arabic-size': `${arabicSize}px` } as React.CSSProperties}>
    {sidebar && <aside className="reader-sidebar" aria-label="Оглавление библиотеки">
      <div className="reader-sidebar-top"><a href={base} onClick={e => follow(e, base)}><Library size={21} /><span>Библиотека</span></a><button className="reader-icon" aria-label="Скрыть оглавление" onClick={() => setSidebar(false)}><PanelLeftClose size={19} /></button></div>
      <nav className="reader-tree" ref={treeScroller} onKeyDown={handleOutlineKeyDown}>
        {outlineGroups.map(group => <section key={group.id} className="reader-collection-group" aria-labelledby={`reader-group-${group.id}`}>
          <h2 id={`reader-group-${group.id}`} className="reader-collection-heading">{group.title}</h2>
          {catalog.filter(c => c.group === group.id).map(c => <div key={c.id} className="reader-collection">
            <button className="reader-tree-row reader-collection-row" aria-expanded={expanded === c.id} onClick={() => {
              if (expanded === c.id) { setExpanded(''); setOpenBook(undefined); }
              else { void navigate(c.href); }
            }}>{expanded === c.id ? <ChevronDown size={16} /> : <ChevronRight size={16} />}{(c.group === 'quran' || c.id === hadithTopicsId) && <BookOpen className="reader-quran-icon" size={21} aria-hidden="true" />}{collectionSymbols[c.id] && <span className="reader-collection-symbol" aria-hidden="true" title={`Обозначение сборника: ${collectionSymbols[c.id]}`}><CollectionBookIcon symbol={collectionSymbols[c.id]} /></span>}<span>{c.title}</span></button>
            {expanded === c.id && <div className="reader-books">{c.books.map(book => {
              const isOpen = openBook === book.id;
              if (c.id === hadithTopicsId) {
                const isCurrent = view.collection === c.id && view.book === book.id;
                const isCurrentPage = isCurrent && view.hadithIndex?.topic?.href === book.href;
                const current = isCurrentPage ? 'page' : isCurrent ? 'location' : undefined;
                const row = `reader-tree-row reader-book-row reader-index-row${isCurrent ? ' is-selected' : ''}`;
                if (!('hasSubtopics' in book && book.hasSubtopics)) return <a key={book.id} className={row} aria-current={current}
                  href={book.href} onClick={event => followOutline(event, book.href)}><span>{clean(book.title_ru)}</span></a>;
                return <div className="reader-book" key={book.id}>
                  <button type="button" className={row} aria-current={current} aria-expanded={isOpen} onClick={() => {
                    if (isOpen) setOpenBook(undefined);
                    else if (isCurrent) setOpenBook(book.id);
                    else void navigate(book.href, { keepSidebar: true });
                  }}>
                    {isOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}<span>{clean(book.title_ru)}</span>
                  </button>
                  {isOpen && view.hadithIndex && <HadithTopicsTree nodes={view.hadithIndex.outline} activeId={view.chapter}
                    openTopicIds={view.hadithIndex.openTopicIds} openTopic={href => void navigate(href, { keepSidebar: true })} follow={followOutline} />}
                </div>;
              }
              const key = `${c.id}/${book.id}`;
              const isSurah = c.id === 'quran' || c.id === 'saadi';
              const isCurrentSurah = isSurah && view.collection === c.id && view.book === book.id;
              return <div className="reader-book" key={book.id}>
                <button className={`reader-tree-row reader-book-row ${isCurrentSurah ? 'is-selected' : ''}`} aria-current={isCurrentSurah ? 'page' : undefined} aria-expanded={isSurah ? undefined : isOpen} onClick={event => {
                  if (!isSurah && isOpen) setOpenBook(undefined);
                  else void navigate(book.href, { keepSidebar: event.detail === 0 });
                }}>{!isSurah && (isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}<span>{clean(book.title_ru)}</span>{isSurah && <small className="reader-surah-count">{book.count}</small>}</button>
                {isOpen && !isSurah && <div className="reader-chapters">
                  {chapterLoading === key && <p className="reader-tree-status" role="status">Загрузка глав…</p>}
                  {chapterError && <p className="reader-tree-status" role="alert">{chapterError} <button onClick={() => { setOpenBook(undefined); }}>Закрыть</button></p>}
                  {chapters[key]?.map(chapter => { const href = chapter.href; return <a key={chapter.id} href={href} onClick={e => followOutline(e, href)} className={`reader-chapter-row ${view.collection === c.id && view.chapter === chapter.id ? 'is-selected' : ''}`} aria-current={view.collection === c.id && view.chapter === chapter.id ? 'page' : undefined}>
                    <span>{clean(chapter.title_ru || chapter.title_ar)}</span><small>{chapter.count}</small>
                  </a>; })}
                </div>}
              </div>;
            })}</div>}
          </div>)}
        </section>)}
      </nav>
      <details className="reader-settings" ref={settingsPanel}>
        <summary><Settings size={19} aria-hidden="true" /><span>Настройки</span><ChevronDown size={15} className="reader-settings-chevron" aria-hidden="true" /></summary>
        <div className="reader-settings-content">
          <label htmlFor="reader-show-arabic" className="reader-settings-toggle"><span>Показывать арабский текст</span><input id="reader-show-arabic" type="checkbox" role="switch" checked={showArabic} onChange={event => { setShowArabic(event.target.checked); setTemporaryArabicTarget(''); }} /></label>
          {!isSaadi && <label htmlFor="reader-always-tafsir" className="reader-settings-toggle"><span>Всегда показывать тафсир Саади</span><input id="reader-always-tafsir" type="checkbox" role="switch" checked={alwaysTafsir} onChange={event => setAlwaysTafsir(event.target.checked)} /></label>}
          <label htmlFor="reader-translation-size">Размер перевода <span>{translationSize} px</span></label>
          <input id="reader-translation-size" type="range" min="12" max="24" value={translationSize} onChange={event => setTranslationSize(Number(event.target.value))} />
          <label htmlFor="reader-arabic-size">Размер арабского текста <span>{arabicSize} px</span></label>
          <input id="reader-arabic-size" type="range" min="20" max="40" value={arabicSize} onChange={event => setArabicSize(Number(event.target.value))} />
          <button type="button" onClick={() => { setTranslationSize(16); setArabicSize(24); }}>Сбросить размеры</button>
        </div>
      </details>
    </aside>}
    <section className={`reader-main${centeredSearch ? ' reader-main-centered-search' : ''}`} aria-label={siteResource?.title ?? (isHadithIndex ? selectedCollection?.title : isSaadi ? 'Тафсир Саади' : isQuran ? 'Чтение Корана' : 'Чтение хадисов')}>
      <div className="reader-toolbar">
        {!sidebar && <button className="reader-icon" aria-label="Показать оглавление" onClick={() => setSidebar(true)}><PanelLeftOpen size={19} /></button>}
        <div className="reader-toolbar-breadcrumbs">
          <span className="reader-toolbar-book">{siteResource?.title ?? selectedCollection?.title ?? 'Библиотека'}</span>
          {!siteResource && hasChapter && headingAbove && <><ChevronRight size={14} aria-hidden="true" /><span className="reader-toolbar-chapter" title={clean(view.title)}>{clean(view.title)}</span></>}
        </div>
        {submitted && !resultsOpen && <button type="button" className="reader-icon reader-toolbar-search" title="Показать результаты поиска" aria-label="Показать результаты поиска" aria-expanded={false} onClick={() => setResultsOpen(true)}><PanelRight size={18} aria-hidden="true" /></button>}
      </div>
      <div className="reader-scroll" hidden={inlineResults} ref={scroller} onScroll={checkDown} tabIndex={0} aria-label={siteResource?.title ?? view.title}>
        {siteResource ? <iframe key={siteResource.href} className="reader-site-resource" src={siteResource.href} title={siteResource.title} /> :
        <div className={`reader-content${isQuran ? ' reader-content-quran' : ''}`} ref={content} onClick={followContentLink}>
          {isSaadi && !hasChapter && !submitted && <header className="reader-chapter-heading"><h1>Тафсир Саади</h1><p>Выберите суру в оглавлении. Под каждым арабским аятом показано толкование Саади, затем перевод Кулиева и толкование на русском.</p></header>}
          {view.collection === 'quran-topics' && !view.book && !submitted && <QuranTopicsIntro />}
          {!hasChapter && view.collection === 'quran-topics' && view.book && !submitted && <header className="reader-chapter-heading"><h1>{view.title}</h1>{view.topicNote && <p className="reader-source">{clean(view.topicNote)}</p>}{view.topicLinks?.map(link => <p key={link.href}><a href={link.href} onClick={event => follow(event, link.href)}>См. {link.title}</a></p>)}</header>}
          {view.hadithIndex && (hasChapter || !(submitted && resultsOpen)) && <HadithTopicsChapter index={view.hadithIndex}
            chapters={selectedCollection?.books ?? []} title={view.title} arabic={view.arabic} showArabic={showArabic} heading={chapterHeading} follow={follow} />}
          {hasChapter && isQuran ? <>
            <header className="reader-chapter-heading">{view.topicTitle && <p className="reader-source">{view.topicTitle}</p>}<h1 ref={chapterHeading}>{view.title}</h1>{showArabic && view.arabic && <p className="arab" lang="ar" dir="rtl">{view.arabic}</p>}<p className="reader-source">Аятов: {view.ayahs?.length ?? 0}</p>{view.collection === 'quran-topics' && <div className="reader-topic-ayah-links">{view.ayahs?.map(ayah => 'thematic' in ayah && <a key={ayah.id} href={`#quran-ayah-${ayah.id}`} onClick={event => jumpToAyah(event, ayah.id)}>{ayah.thematic.referenceLabel}</a>)}</div>}</header>
            {showArabic && view.basmalaHtml && <div className="qcf-ayah reader-quran-arabic reader-basmala" lang="ar" dir="rtl" dangerouslySetInnerHTML={{ __html: view.basmalaHtml }} />}
            {view.ayahs?.map(ayah => <QuranAyah key={ayah.id} ayah={ayah} showArabic={showArabic || temporaryArabicTarget === ayah.id} alwaysTafsir={alwaysTafsir} audio={quranAudio.state} onJump={jumpToAyah} />)}
          </> : hasChapter && !isHadithIndex ? <>
            <header className="reader-chapter-heading"><h1 ref={chapterHeading}>{view.title}</h1>{showArabic && view.arabic && <p className="arab" lang="ar" dir="rtl">{clean(view.arabic)}</p>}{!!view.records.length && <p className="reader-source">Хадисов: {view.records.length}</p>}</header>
            {view.chapterIntro?.map((part, i) => part.afterNumber === undefined &&
              <ChapterIntro key={part.id ?? i} part={part} showArabic={showArabic || !!part.id && part.id === view.target} />
            )}
            {!showArabic && view.chapterIntro?.some(part => !part.ru && !(part.id && part.id === view.target)) && <p className="reader-status">Часть вступления доступна на арабском.</p>}
            {view.records.map(record => <React.Fragment key={record.id}>
              <Hadith record={record} collectionTitle={selectedCollection?.title ?? ''} collectionId={view.collection ?? ''} showArabic={showArabic || temporaryArabicTarget === record.id} />
              {view.chapterIntro?.filter(part => part.afterNumber !== undefined && record.hadith_numbers.includes(part.afterNumber))
                .map(part => <ChapterIntro key={part.id} part={part} showArabic={showArabic || !!part.id && part.id === view.target} />)}
            </React.Fragment>)}
            {!view.records.length && !view.chapterIntro?.length && <p className="reader-status">В этой главе пока нет хадисов.</p>}
          </> : null}
        </div>}
      </div>
      {showResults && <aside id="reader-search-results" className={showRight ? 'reader-results' : 'reader-results-inline'} ref={resultsScroller} onScroll={inlineResults ? checkDown : undefined} aria-label="Результаты поиска">{renderResults()}</aside>}
      <div className="reader-composer-area">
        {loading && <p className="reader-status" role="status"><LoaderCircle className="reader-spin" size={16} /> Загрузка…</p>}
        {error && <p className="reader-status" role="alert">{error}</p>}
        {showDown && !siteResource && <button className="reader-down" aria-label="Прокрутить вниз" onClick={scrollDown}><ArrowDown size={20} /></button>}
        <form className="reader-composer" onSubmit={search} role="search">
          <label htmlFor="library-search" className="reader-sr-only">{indexSearch ? 'Поиск по рубрикам' : 'Поиск аятов и хадисов'}</label>
          <div className="reader-input-row"><Search size={19} aria-hidden="true" /><input id="library-search" type="search" value={query} maxLength={200} onChange={e => setQuery(e.target.value)} placeholder={indexSearch ? 'Поиск рубрик на русском и арабском' : 'Найти аят или хадис, например 2:255'} autoComplete="off" /><button type="submit" disabled={!query.trim() || searching} aria-label={indexSearch ? 'Найти в указателе' : 'Найти в библиотеке'}>{searching ? <LoaderCircle className="reader-spin" size={19} /> : <ArrowUp size={20} />}</button></div>
          <div className="reader-scope" role="group" aria-label="Область поиска">
            <button type="button" aria-pressed={!searchScope} onClick={() => { setSearchScope(''); setPage(1); }}>Вся библиотека</button>
            {catalog.filter(book => book.id === searchScope || (!siteResource && book.id === view.collection)).map(book =>
              <button key={book.id} type="button" aria-pressed={searchScope === book.id} onClick={() => {
                setSearchScope(book.id); setPage(1);
                if (book.group === 'quran' || book.id === hadithTopicsId) setGradeFilter('');
                if (book.id === hadithTopicsId) setSearchGroup('all');
              }}>{book.title}</button>)}
          </div>
        </form>
      </div>
    </section>
  </div>;
}
