import hadithIndex from '../../data/hadith-index/hadith-index.json';
import { collections, indexes, recordPath, type HadithRecord } from '../hadith/collections';
import { canonicalizeNameTokens, matchesSearchTerm, normalizeSearch } from '../hadith/searchText';
import { hadithTopicsPath, hadithTopicPath } from './paths';

interface HadithSection {
  id: string;
  parent_id: string | null;
  title_ru: string;
  title_ar: string;
  first_number: number;
  last_number: number;
  aliases?: string[];
  kind?: string;
  search_depth_offset?: number;
  draftTranslation: boolean;
}

interface HadithLink {
  collection: string;
  number: string;
  record_id: string;
  source_number: number;
  preliminary?: boolean;
  note?: string;
}

interface HadithTopicRecord {
  collection: string;
  number: string;
  href: string;
  record: HadithRecord;
  reviewedSourceNumbers: number[];
  preliminarySourceNumbers: number[];
  notes?: string[];
}

export interface HadithTopicHit {
  kind: 'hadith-topic';
  id: string;
  title: string;
  titleAr: string;
  href: string;
  breadcrumb: string;
  firstNumber: number;
  lastNumber: number;
  draftTranslation: boolean;
  semantic?: true;
}

export const hadithTopicSource = hadithIndex.source;
const sections: HadithSection[] = hadithIndex.sections.map(({ draft_translation, ...section }) => ({
  ...section, draftTranslation: draft_translation === true,
}));
const byId = new Map(sections.map(section => [section.id, section]));

const links: HadithLink[] = [...hadithIndex.links].sort((a, b) => a.source_number - b.source_number);
const linkedRecords = new Map<string, { href: string; record: HadithRecord }>();

function hadithTopicTrail(id: string): HadithSection[] {
  const trail = [];
  for (let section = byId.get(id); section; section = byId.get(section.parent_id ?? '')) trail.unshift(section);
  return trail;
}

const nameTokens = (value: string) => canonicalizeNameTokens(normalizeSearch(value).match(/[\p{L}\p{N}]+(?:'\p{L}+)*/gu) ?? []);
const normalize = (value: string) => nameTokens(value).join(' ');

export const hadithTopicOutline = sections.map(section => {
  const trail = hadithTopicTrail(section.id);
  return { ...section, depth: trail.length - 1, href: hadithTopicPath(section),
    breadcrumb: trail.slice(0, -1).map(parent => parent.title_ru).join(' / ') };
});

const outlineById = new Map(hadithTopicOutline.map(section => [section.id, section]));
function topicHit(section: typeof hadithTopicOutline[number]): HadithTopicHit {
  return { kind: 'hadith-topic', id: section.id, title: section.title_ru, titleAr: section.title_ar,
    href: section.href, breadcrumb: section.breadcrumb, firstNumber: section.first_number,
    lastNumber: section.last_number, draftTranslation: section.draftTranslation };
}

export function additionalHadithTopics(ids: readonly string[], seen: ReadonlySet<string>): HadithTopicHit[] {
  const hits: HadithTopicHit[] = [];
  for (const id of new Set(ids)) {
    const section = outlineById.get(id);
    if (!section || section.draftTranslation || seen.has(id)) continue;
    hits.push({ ...topicHit(section), semantic: true });
    if (hits.length === 2) break;
  }
  return hits;
}

const searchable = hadithTopicOutline.map(section => {
  const names = [section.title_ru, section.title_ar, ...(section.aliases ?? [])];
  const bookTitle = section.kind === 'book' && /^(.+?)\s+\(([^()]+)\)$/u.exec(section.title_ru);
  if (bookTitle) names.push(bookTitle[1], bookTitle[2]);
  const ownTitles = names.map(normalize);
  const trail = hadithTopicTrail(section.id);
  // The unlettered supplement was one level shallower in the source outline.
  const depth = section.depth + (trail[0].search_depth_offset ?? 0);
  return { section, depth, ownTitles, fields: [
    normalize(trail.map(parent => parent.title_ru).join(' ')),
    normalize(trail.map(parent => parent.title_ar).join(' ')),
    ...ownTitles,
  ] };
});

export function searchHadithTopics(query: string): HadithTopicHit[] {
  const tokens = nameTokens(query.trim().slice(0, 200));
  const normalized = tokens.join(' ');
  const terms = tokens.filter(term => term.length >= 2);
  if (!terms.length || !/\p{L}/u.test(normalized)) return [];
  return searchable.flatMap(({ section, depth, ownTitles, fields }) => {
    const exact = ownTitles.includes(normalized);
    const ownMatch = ownTitles.some(title => terms.every(term => matchesSearchTerm(title, term)));
    const contextualMatch = terms.length > 1
      && ownTitles.some(title => terms.some(term => matchesSearchTerm(title, term)))
      && fields.some(field => terms.every(term => matchesSearchTerm(field, term)));
    if (!ownMatch && !contextualMatch) return [];
    const score = (exact ? 3 : ownMatch ? 2 : 1) + (section.kind === 'book' ? 0.25 : 0);
    return [{ hit: topicHit(section), score, depth }];
  }).sort((a, b) => b.score - a.score || a.depth - b.depth).map(({ hit }) => hit);
}

export function hadithsForTopic(id: string, sourceNumbers?: ReadonlySet<number>) {
  const section = byId.get(id);
  if (!section) return [];
  const results = new Map<string, HadithTopicRecord>();
  for (const link of links) {
    if (link.source_number < section.first_number || link.source_number > section.last_number) continue;
    if (sourceNumbers && !sourceNumbers.has(link.source_number)) continue;
    let result = results.get(link.record_id);
    if (!result) {
      let entry = linkedRecords.get(link.record_id);
      if (!entry) {
        const collection = collections.find(collection => collection.collection === link.collection);
        if (!collection) continue;
        const candidate = indexes.get(link.collection)?.numbers.get(link.number);
        const record = candidate?.id === link.record_id ? candidate : collection.records.find(record => record.id === link.record_id);
        if (!record || !record.hadith_numbers.some(number => String(number) === link.number)) continue;
        entry = { href: recordPath(collection, record), record };
        linkedRecords.set(link.record_id, entry);
      }
      result = { collection: link.collection, number: link.number, ...entry,
        reviewedSourceNumbers: [], preliminarySourceNumbers: [] };
      results.set(link.record_id, result);
    }
    const numbers = link.preliminary ? result.preliminarySourceNumbers : result.reviewedSourceNumbers;
    if (!numbers.includes(link.source_number)) numbers.push(link.source_number);
    if (link.note && !result.notes?.includes(link.note)) (result.notes ??= []).push(link.note);
  }
  return [...results.values()];
}
