import type { SearchGroup } from './reader';
import { hadithQuestionVariant, normalizeSearch, verseAddressKey } from './searchText';

const hybridCollections = ['tirmidhi', 'abudawud', 'muslim', 'bukhari'] as const;
export type HybridCollection = typeof hybridCollections[number];
export type HybridScope = HybridCollection | 'all';
export const isHybridCollection = (value: string | undefined): value is HybridCollection =>
  hybridCollections.some(collection => collection === value);
const numberQuery = /^(?:(?:хадис|номер|№|#)\s*)*\d+[a-z]*[.!?]?$/iu;

export function canShowCatalog(scope: string, group: SearchGroup, page: number, grade: string, field: string, query: string) {
  return !scope && group === 'all' && page === 1 && !grade && field === 'all'
    && /\p{Script=Cyrillic}/u.test(query) && !verseAddressKey(query) && !numberQuery.test(query)
    && !/(?:№|номер)\s*\d|\d+\s*:\s*\d+|(?:муслим[ау]?|бухари|тирмизи|абу да(?:у|ву)д[ау]?)\s+\d+[a-z]*[.!?]?$/iu.test(query);
}

export function shouldRefineTopics(scope: string, query: string, group: SearchGroup) {
  return !scope && (group === 'all' || group === 'topic') && !verseAddressKey(query) && !numberQuery.test(query)
    && /(?:\p{Script=Cyrillic}|\p{Script=Arabic}){2}/u.test(normalizeSearch(query));
}

export function hybridHadithScope(scope: string, query: string, grade: string, group: SearchGroup): HybridScope | undefined {
  if (group !== 'all' && group !== 'hadith') return;
  if (scope && !isHybridCollection(scope)) return;
  if (grade === 'two-sahihs' && (scope === 'tirmidhi' || scope === 'abudawud')) return;
  if (/\p{Script=Cyrillic}/u.test(query) && !/\p{Script=Arabic}/u.test(query)
    && !verseAddressKey(query) && !numberQuery.test(query) && !hadithQuestionVariant(query)) {
    return isHybridCollection(scope) ? scope : 'all';
  }
}
