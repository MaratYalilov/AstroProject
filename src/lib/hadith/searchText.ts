import { descriptionAliases, hadithQuestionVariants, nameVariants, questionWordForms } from '../library-search/synonyms';

export const normalizeSearch = (value: string) => value.toLocaleLowerCase('ru').normalize('NFKD')
  .replace(/[\u0300-\u036f\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ё/g, 'е').replace(/[\u2010-\u2014]/g, '-')
  .replace(/[‘’ʼʻʿ]/g, "'");

export function verseAddressKey(query: string) {
  const normalized = normalizeSearch(query).replace(/^[\s,.!?]+|[\s,.!?]+$/g, '');
  const unquoted = normalized.replace(/^(?:"([^"]*)"|'([^']*)'|«([^»]*)»|“([^”]*)”)$/, '$1$2$3$4').trim();
  const address = /^(\d+)(?:\s+|\s*[:;,./\-\u2010-\u2014]\s*)(\d+)$/.exec(unquoted);
  return address ? `${Number(address[1])}:${Number(address[2])}` : undefined;
}

export function matchesHadithNumber(number: number | string, query: string) {
  const value = normalizeSearch(String(number));
  const q = normalizeSearch(query.trim());
  if (value === q) return true;
  // A bare number includes its lettered variants, never longer numeric prefixes.
  return /^\d+$/.test(q) && /^(\d+)[a-z]+$/.exec(value)?.[1] === q;
}

export function hadithQuestionVariant(query: string) {
  const words = normalizeSearch(query).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return hadithQuestionVariants.find(variant => variant.queryTerms.every(patterns => patterns.some(pattern => pattern.test(words))));
}

const nameKey = (value: string) => (value.match(/\p{L}+(?:'\p{L}+)*/gu) ?? []).join(' ');
const nameAlternatives = new Map<string, { canonical: string; forms: readonly string[] }>();
const nameForms = new Set<string>();
const nameLengths = new Map<string, number>();
for (const group of nameVariants) {
  const forms = [...new Set(group.flatMap(spelling => {
    const normalized = normalizeSearch(spelling);
    return [normalized, normalized.replace(/[-\s]+/g, ' ')];
  }))];
  const name = { canonical: nameKey(forms[0]), forms };
  for (const form of forms) {
    nameForms.add(form);
    const key = nameKey(form);
    nameAlternatives.set(key, name);
    const words = key.split(' ');
    nameLengths.set(words[0], Math.max(nameLengths.get(words[0]) ?? 0, words.length));
  }
}
for (const name of new Set(nameAlternatives.values())) {
  // Keep the canonical spellings of the individual names searchable within a compound.
  name.canonical = name.canonical.split(' ').map(word => {
    const singleName = nameAlternatives.get(word);
    return singleName && singleName !== name && !singleName.canonical.includes(' ') ? singleName.canonical : word;
  }).join(' ');
  nameForms.add(name.canonical);
}

function nameAt(words: readonly string[], index: number) {
  let key = nameKey(words[index]);
  if (!key) return;
  const length = nameLengths.get(key.split(' ', 1)[0]) ?? 0;
  let matched;
  // A full name takes precedence over an alias of its first word.
  for (let size = 1; size <= length && index + size <= words.length; size++) {
    const name = nameAlternatives.get(key);
    if (name) matched = { name, size };
    if (size === length || index + size === words.length) break;
    const next = nameKey(words[index + size]);
    if (!next) break;
    key += ` ${next}`;
  }
  return matched;
}

export function canonicalizeNameTokens(words: readonly string[]) {
  const canonical: string[] = [];
  for (let index = 0; index < words.length;) {
    const match = nameAt(words, index);
    canonical.push(match?.name.canonical ?? words[index]);
    index += match?.size ?? 1;
  }
  return canonical;
}

// These terms have verified false matches inside other words in the library.
const wholeWordTerms = new Set(['вуду', 'بسم']);
const questionAlternatives = new Map(questionWordForms.flatMap(group => {
  const forms = group.map(normalizeSearch);
  return forms.map(form => [form, forms] as const);
}));
const queryAlternatives = new Map(descriptionAliases.flatMap(alias => {
  if (!('textTerms' in alias)) return [];
  const groups = alias.textTerms.map(group => group.map(normalizeSearch));
  return alias.queries.map(query => [normalizeSearch(query), groups] as const);
}));
const queryAlternativeTerms = new Set([...queryAlternatives.values()].flat(2));
const textTermsForQuery = (normalized: string) => queryAlternatives.get(normalized.trim().replace(/[,.!?]+$/u, '').replace(/\s+/gu, ' '));
const singleLetter = /^\p{L}$/u;
const cyrillicWord = /^\p{Script=Cyrillic}+(?:['-]\p{Script=Cyrillic}+)*$/u;
const requiresExactTerm = (term: string, expanded: boolean) => nameForms.has(term) || wholeWordTerms.has(term)
  || queryAlternativeTerms.has(term) || singleLetter.test(term) || (expanded && (questionAlternatives.has(term) || term.includes(' ')));

export function simplifiedQuestion(query: string) {
  const folded = normalizeSearch(query).trim();
  if (!/^[а-я\s,?!]+$/u.test(folded)) return;
  const words = folded.match(/[а-я]+/gu) ?? [];
  if (words.some(word => ['не', 'ни', 'нет', 'без', 'нельзя', 'кроме', 'только'].includes(word))) return;
  const simplified = words.join(' ').replace(/^(?:что делать если|как) /u, '');
  const terms = simplified.split(' ');
  if (terms.length < 2 || (words.length === terms.length && !terms.some(term => questionAlternatives.has(term)))) return;
  return simplified;
}

export function searchTermGroups(query: string, expanded = false) {
  const normalized = normalizeSearch(query);
  const alternative = textTermsForQuery(normalized);
  if (alternative) return alternative;
  const terms = normalized.match(expanded ? /(?<!\S)в пути(?!\S)|\S+/gu : /\S+/gu) ?? [];
  const groups: (readonly string[])[] = [];
  for (let index = 0; index < terms.length;) {
    const match = nameAt(terms, index);
    if (match) {
      groups.push(match.name.forms);
      index += match.size;
      continue;
    }
    const term = terms[index++];
    const bare = term.replace(/^\p{P}+|\p{P}+$/gu, '');
    groups.push((expanded ? questionAlternatives.get(bare) : undefined) ?? [wholeWordTerms.has(bare) || cyrillicWord.test(bare) ? bare : term]);
  }
  return groups;
}

const wordCharacter = /[\p{L}\p{M}\p{N}]/u;
const russianNounBase = /^[а-я]{2,}[бвгджзйклмнпрстфхцчшщь]$/u;
const russianNounEnding = /^(?:ами|ями|ою|ею|ом|ем|ов|ев|ей|ам|ям|ах|ях|[аеёиоуыяю])(?![\p{L}\p{M}\p{N}])/u;

function matchingEnd(text: string, start: number, term: string, expanded: boolean) {
  const end = start + term.length;
  const exact = requiresExactTerm(term, expanded);
  if (!exact && !cyrillicWord.test(term)) return end;
  if (wordCharacter.test(text[start - 1] ?? '')) return;
  if (!wordCharacter.test(text[end] ?? '')) return end;
  if (!exact && russianNounBase.test(term)) {
    const ending = russianNounEnding.exec(text.slice(end, end + 4));
    if (ending) return end + ending[0].length;
  }
}

export function matchesSearchTerm(normalizedText: string, term: string, expanded = false) {
  for (let position = normalizedText.indexOf(term); position >= 0; position = normalizedText.indexOf(term, position + term.length)) {
    if (matchingEnd(normalizedText, position, term, expanded) !== undefined) return true;
  }
  return false;
}

export function matchesSearchTerms(normalizedText: string, groups: readonly (readonly string[])[], expanded = false) {
  return groups.every(forms => forms.some(form => matchesSearchTerm(normalizedText, form, expanded)));
}

export type SearchPassage = { start: number; end: number; exact: boolean };

export function createPassageFinder(groups: readonly (readonly string[])[], expanded = false): (normalized: string) => SearchPassage | undefined {
  if (groups.length < 2) return () => undefined;
  const phrase = groups.map(forms => `(?:${forms.map(form => form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`).join('\\s+');
  const exactPhrase = new RegExp(`(?<!${wordCharacter.source})${phrase}(?!${wordCharacter.source})`, 'u');

  return (normalized: string): SearchPassage | undefined => {
    const exact = exactPhrase.exec(normalized);
    if (exact) return { start: exact.index, end: exact.index + exact[0].length, exact: true };

    const occurrences: { start: number; end: number; group: number }[] = [];
    for (const [group, forms] of groups.entries()) {
      const count = occurrences.length;
      for (const form of forms) {
        for (let start = normalized.indexOf(form); start >= 0; start = normalized.indexOf(form, start + 1)) {
          const end = matchingEnd(normalized, start, form, expanded);
          if (end !== undefined) occurrences.push({ start, end, group });
        }
      }
      if (occurrences.length === count) return undefined;
    }

    // Walking right to left keeps the nearest ending occurrence of each word to the right of a candidate start.
    occurrences.sort((a, b) => b.start - a.start);
    const nearestEnds = new Array<number>(groups.length).fill(Infinity);
    let missing = groups.length;
    let best: SearchPassage | undefined;
    for (const occurrence of occurrences) {
      if (nearestEnds[occurrence.group] === Infinity) missing--;
      nearestEnds[occurrence.group] = Math.min(nearestEnds[occurrence.group], occurrence.end);
      if (missing) continue;
      const end = Math.max(...nearestEnds);
      if (!best || end - occurrence.start <= best.end - best.start) best = { start: occurrence.start, end, exact: false };
    }
    return best;
  };
}

export function compareSearchPassages(a?: SearchPassage, b?: SearchPassage) {
  if (a?.exact || b?.exact) return Number(!!b?.exact) - Number(!!a?.exact);
  if (!a || !b) return Number(!!b) - Number(!!a);
  return (a.end - a.start) - (b.end - b.start);
}

const searchTerms = (query: string, expanded: boolean) => [...new Set(searchTermGroups(query, expanded).flat())];

// Keep original UTF-16 positions so matching without vowel marks preserves the displayed text.
function normalizeWithOffsets(value: string) {
  let normalized = '';
  const starts: number[] = [], ends: number[] = [];
  let offset = 0;
  for (const character of value) {
    const folded = normalizeSearch(character);
    if (!folded && ends.length) ends[ends.length - 1] = offset + character.length;
    for (let i = 0; i < folded.length; i++) { starts.push(offset); ends.push(offset + character.length); }
    normalized += folded;
    offset += character.length;
  }
  return { normalized, starts, ends };
}

function rangesForTerms(value: string, terms: string[], expanded = false): [number, number][] {
  const { normalized, starts, ends } = normalizeWithOffsets(value);
  const ranges: [number, number][] = [];
  for (const term of terms) {
    let position = normalized.indexOf(term);
    while (position >= 0) {
      const end = matchingEnd(normalized, position, term, expanded);
      if (end !== undefined) ranges.push([starts[position], ends[end - 1]]);
      position = normalized.indexOf(term, end ?? position + term.length);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}

export function searchRanges(value: string, query: string, expanded = false) {
  return rangesForTerms(value, searchTerms(query, expanded), expanded);
}

export const searchSnippetLength = 260;
function renderSearchSnippet(value: string, matchStart: number, matchEnd: number) {
  const start = Math.max(0, matchStart - Math.min(70, Math.max(0, searchSnippetLength - (matchEnd - matchStart))));
  let end = Math.min(value.length, Math.max(start + searchSnippetLength, matchEnd));
  while (end < value.length && /\p{M}/u.test(value[end])) end++;
  return `${start ? '…' : ''}${value.slice(start, end)}${end < value.length ? '…' : ''}`;
}

export function searchSnippet(value: string, query: string, passage?: SearchPassage, expanded = false) {
  const alternative = textTermsForQuery(normalizeSearch(query));
  // Keep the opening in view when it already covers all parts of a checked query.
  if (alternative && matchesSearchTerms(normalizeSearch(value.slice(0, searchSnippetLength)), alternative)) {
    return renderSearchSnippet(value, 0, 0);
  }
  let rankedSnippet: string | undefined;
  if (passage) {
    const { starts, ends } = normalizeWithOffsets(value);
    const start = starts[passage.start];
    const end = ends[passage.end - 1];
    if (start !== undefined && end !== undefined) {
      if (passage.end - passage.start <= searchSnippetLength) return renderSearchSnippet(value, start, end);
      rankedSnippet = renderSearchSnippet(value, start, Math.min(end, start + searchSnippetLength));
    }
  }
  if (!query) return renderSearchSnippet(value, 0, 0);
  const groups = searchTermGroups(query, expanded);
  const terms = [...new Set(groups.flat())];
  const longerTerms = terms.filter(term => !/^\p{L}$/u.test(term));
  const first = rangesForTerms(value, longerTerms.length ? longerTerms : terms, expanded)[0];
  const firstSnippet = renderSearchSnippet(value, first?.[0] ?? 0, first?.[1] ?? 0);
  if (rankedSnippet === undefined) return firstSnippet;

  // A wide match cannot fit in a card. Keep the excerpt that shows more of the query.
  const matchingGroups = (snippet: string) => {
    const normalized = normalizeSearch(snippet);
    return groups.filter(forms => forms.some(form => matchesSearchTerm(normalized, form, expanded))).length;
  };
  return matchingGroups(rankedSnippet) >= matchingGroups(firstSnippet) ? rankedSnippet : firstSnippet;
}
