import hadithIndex from '../../data/hadith-index/hadith-index.json';
import { collections, hadithTextAndNotes, recordPath, text, type HadithRecord } from './collections';
import { chapterPath } from './paths';
import { collectionIconPresets } from './symbols';
import { hadithTopicOutline, hadithTopicSource, hadithsForTopic } from '../library-search/hadithTopics';
import { hadithTopicsId, hadithTopicsPath, hadithTopicSlug } from '../library-search/paths';

type Section = typeof hadithTopicOutline[number];
type TopicAdditionGroup = { title: string; references: { collection: string; record_id: string; note: string }[] };
const additionsByTopic: Partial<Record<string, TopicAdditionGroup[]>> = hadithIndex.topic_additions;
const collectionTitles: Record<string, string> = {
  ...Object.fromEntries(Object.entries(collectionIconPresets).map(([id, collection]) => [id, collection.title])),
  muwatta: 'Аль-Муватта имама Малика',
  razin: 'Сборник Разина аль-Абдари',
};
type SourceExcerpt = { arabic: string; russian: string; commentary?: string; href: string; edition_label: string };
type ReferenceAnnotation = {
  collection: string;
  basis: string;
  chapter_id?: string;
  intro_id?: string;
  excerpt_id?: string;
};
type SourceReference = {
  number: number;
  topic_id: string;
  sources: { collection: string; locator?: string }[];
  annotations?: ReferenceAnnotation[];
};
const sourceExcerpts: Partial<Record<string, SourceExcerpt>> = hadithIndex.source_excerpts;
const referencesByTopic = new Map<string, SourceReference[]>();
for (const reference of hadithIndex.source_records) {
  const references = referencesByTopic.get(reference.topic_id);
  if (references) references.push(reference);
  else referencesByTopic.set(reference.topic_id, [reference]);
}

function referenceNote(annotation: ReferenceAnnotation) {
  const { collection, basis, chapter_id, intro_id, excerpt_id } = annotation;
  const corpus = collections.find(item => item.collection === collection);
  const chapter = chapter_id ? corpus?.chapters.find(item => item.id === chapter_id) : undefined;
  const fragment = intro_id ? chapter?.intro?.find(part => part.id === intro_id) : undefined;
  const href = corpus && chapter && (intro_id ? fragment : chapter.intro?.length)
    ? chapterPath(corpus, chapter) + (intro_id ? `#hadith-${intro_id}` : '')
    : undefined;
  return { note: basis, href, introArabic: fragment?.ar, excerpt: excerpt_id ? sourceExcerpts[excerpt_id] : undefined };
}

export interface HadithTopicNode {
  id: string;
  title: string;
  href: string;
  children: HadithTopicNode[];
}

const sectionsById = new Map(hadithTopicOutline.map(section => [section.id, section]));
const sectionsBySlug = new Map(hadithTopicOutline.map(section => [hadithTopicSlug(section), section]));
const childrenByParent = new Map<string, Section[]>();
for (const section of hadithTopicOutline) {
  const parent = section.parent_id;
  if (!parent) continue;
  const siblings = childrenByParent.get(parent);
  if (siblings) siblings.push(section);
  else childrenByParent.set(parent, [section]);
}

function outlineChildren(id: string): HadithTopicNode[] {
  return (childrenByParent.get(id) ?? []).map(section => ({
    id: section.id, title: section.title_ru, href: section.href, children: outlineChildren(section.id),
  }));
}

const russian = new Intl.Collator('ru', { ignorePunctuation: true });
const chapters = hadithTopicOutline.filter(section => section.kind === 'book')
  .sort((a, b) => russian.compare(a.title_ru, b.title_ru));

export const hadithTopicsCatalog = {
  id: hadithTopicsId, title: 'Тематический указатель хадисов', arabic: '', href: hadithTopicsPath,
  books: chapters.map(({ id, first_number, last_number, title_ru, title_ar, href }) => ({
    id: first_number, title_ru, title_ar, href, count: last_number - first_number + 1, hasSubtopics: childrenByParent.has(id),
  })),
};

function hadithPreview(record: HadithRecord) {
  const { arabicText, russianText } = hadithTextAndNotes(record);
  return { arabicText: text(arabicText).trim(), russianText: text(russianText).trim() };
}

function topicDetails(selected: Section, params: URLSearchParams) {
  const { id, first_number, last_number, breadcrumb, draftTranslation, href } = selected;
  const children = childrenByParent.get(id) ?? [];
  const references = referencesByTopic.get(id) ?? [];
  const collectionId = params.get('collection');
  const scope = references.length ? collections.find(collection => collection.collection === collectionId) : undefined;
  const links = references.length ? hadithsForTopic(id, new Set(references.map(reference => reference.number))) : [];
  const additionalHadiths = (additionsByTopic[id] ?? []).flatMap(({ title, references }) => {
    const rows = references.flatMap(({ collection, record_id, note }) => {
      const source = collections.find(item => item.collection === collection);
      if (!source || (scope && scope !== source) || links.some(link => link.record.id === record_id)) return [];
      const record = source.records.find(item => item.id === record_id);
      return record ? [{
        href: recordPath(source, record), label: `${source.title_ru} · № ${record.hadith_numbers.join(', ')}`,
        ...hadithPreview(record), note,
      }] : [];
    });
    return rows.length ? [{ title, rows }] : [];
  });
  const linkedSourceNumbers = new Map<number, Set<string>>();
  for (const link of links) {
    for (const number of [...link.reviewedSourceNumbers, ...link.preliminarySourceNumbers]) {
      const linked = linkedSourceNumbers.get(number);
      if (linked) linked.add(link.collection);
      else linkedSourceNumbers.set(number, new Set([link.collection]));
    }
  }
  const linkedCollections = collections.flatMap(collection => {
    if (scope && scope !== collection) return [];
    const rows = links.filter(link => link.collection === collection.collection);
    return rows.length ? [{ id: collection.collection, title: collection.title_ru, rows }] : [];
  });
  const lastPage = Math.max(1, Math.ceil((linkedCollections[0]?.rows.length ?? 0) / 30));
  const requestedPage = Number(params.get('page'));
  const page = Number.isInteger(requestedPage) ? Math.min(lastPage, Math.max(1, requestedPage)) : 1;
  const start = scope ? (page - 1) * 30 : 0;
  const pageParams = new URLSearchParams();
  if (scope) pageParams.set('collection', scope.collection);
  const pageHref = (number: number) => {
    pageParams.set('page', String(number));
    return `${href}?${pageParams}`;
  };

  return {
    href, firstNumber: first_number, lastNumber: last_number, breadcrumb, draftTranslation,
    hasSubtopics: children.length > 0,
    hasOwnReferences: references.length > 0,
    additionalHadiths,
    volumes: hadithTopicSource.volumes.filter(volume => volume.first_number <= last_number && volume.last_number >= first_number)
      .map(volume => ({ number: volume.number, href: volume.scan_url })),
    collections: linkedCollections.map(({ id, title, rows }) => ({
      id, title, count: rows.length,
      rows: rows.slice(start, start + (scope ? 30 : 12)).map(({ record, ...row }) => ({ ...row, ...hadithPreview(record) })),
      allHref: !scope && rows.length > 12 ? `${href}?collection=${id}` : undefined,
    })),
    sourceReferences: !scope ? references
      .flatMap(reference => {
        const linked = linkedSourceNumbers.get(reference.number);
        const sources = reference.sources.flatMap(source => {
          const annotation = reference.annotations?.findLast(item => item.collection === source.collection);
          return linked?.has(source.collection) && !annotation ? [] : [{
            title: collectionTitles[source.collection], locator: source.locator,
            ...(annotation && referenceNote(annotation)),
          }];
        });
        return sources.length || !linked ? [{ number: reference.number, sources }] : [];
      }) : [],
    scoped: !!scope,
    pagination: scope && lastPage > 1 ? { page, lastPage,
      previous: page > 1 ? pageHref(page - 1) : undefined, next: page < lastPage ? pageHref(page + 1) : undefined,
    } : undefined,
  };
}

export function readHadithTopicsView(params: URLSearchParams, topicSlug?: string) {
  const selected = topicSlug
    ? sectionsBySlug.get(topicSlug)
    : sectionsById.get(params.get('topic') ?? '');
  let parent = selected;
  const openTopicIds: string[] = [];
  while (parent && parent.kind !== 'book') {
    openTopicIds.unshift(parent.id);
    parent = sectionsById.get(parent.parent_id ?? '');
  }

  return {
    collection: hadithTopicsId, book: parent?.first_number, chapter: selected?.id,
    title: selected?.title_ru ?? hadithTopicsCatalog.title, arabic: selected?.title_ar,
    records: [], canonicalPath: selected?.href ?? hadithTopicsPath, noindex: !!selected,
    hadithIndex: {
      source: { title: hadithTopicSource.title, author: hadithTopicSource.author, href: hadithTopicSource.text_url },
      topic: selected ? topicDetails(selected, params) : undefined,
      outline: parent ? outlineChildren(parent.id) : [], openTopicIds,
    },
  };
}
