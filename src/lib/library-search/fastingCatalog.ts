import catalog from '../../data/library-search/fasting-catalog.json';
import { normalizeSearch } from '../hadith/searchText';

type CatalogLink = typeof catalog.entries[number]['links'][number];
type Entry = typeof catalog.entries[number];
export interface CatalogCard {
  id: number;
  topic: string;
  topicLabel: string;
  title: string;
  links: CatalogLink[];
  choices: string[];
}

const key = (value: string) => normalizeSearch(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const linkPriority = ['hadith', 'verse', 'hadith_topic', 'quran_topic', 'chapter', 'tafsir', 'glossary', 'lesson', 'course', 'bibliography'];
const entries = new Map(catalog.entries.map(entry => [entry.id, entry]));
const exact = new Map<string, Set<number>>();
for (const entry of catalog.entries) {
  for (const phrase of [entry.title, ...entry.aliases]) {
    const phraseKey = key(phrase);
    const ids = exact.get(phraseKey) ?? new Set<number>();
    ids.add(entry.id);
    exact.set(phraseKey, ids);
  }
}

function requestedSource(query: string) {
  const words = key(query).split(' ');
  const has = (pattern: RegExp) => words.some(word => pattern.test(word));
  const collection = has(/^муслим(?:а|у|е|ом)?$/) ? 'muslim' : has(/^бухари$/) ? 'bukhari'
    : has(/^тирмизи$/) ? 'tirmidhi' : /(?:^| )абу да(?:у|ву)д/.test(words.join(' ')) ? 'abudawud' : '';
  let kinds: string[] = [];
  if (has(/^(урок|лекци)/)) kinds = ['lesson'];
  else if (has(/^курс/)) kinds = ['course'];
  else if (has(/^словар/)) kinds = ['glossary'];
  else if (has(/^тафсир/)) kinds = ['tafsir'];
  else if (has(/^аят/)) kinds = ['verse'];
  else if (has(/^коран/)) kinds = ['verse', 'quran_topic'];
  else if (has(/^глав(?:а|ы|е|у|ой|ах|ам)?$/)) kinds = ['chapter', 'hadith_topic', 'quran_topic'];
  else if (has(/^хадис/)) kinds = ['hadith'];
  return { kinds, collection, explicit: !!(kinds.length || collection) };
}

const topicLabels: Partial<Record<string, string>> = catalog.topics;
const topicFor = (entry: Entry | undefined) => entry?.topic ?? 'fasting';
// Older fasting-only exports still carry the hidden prayer control.
const hiddenControl = (entry: Entry | undefined) => entry?.id === 124 && topicFor(entry) === 'fasting';

function cardFor(entry: Entry | undefined, { kinds, collection, explicit }: ReturnType<typeof requestedSource>): CatalogCard | undefined {
  if (!entry || hiddenControl(entry)) return;
  const links = entry.links.filter(link => (!kinds.length || kinds.includes(link.kind))
    && (!collection || link.href.startsWith(`/library/${collection}/`)))
    .sort((a, b) => linkPriority.indexOf(a.kind) - linkPriority.indexOf(b.kind));
  if (!links.length) return;
  const choices = explicit ? [] : entry.choices;
  const title = entry.id === 42 ? 'Еда и питьё по забывчивости во время поста' : entry.title;
  const topic = topicFor(entry);
  return { id: entry.id, topic, topicLabel: topicLabels?.[topic] ?? 'Пост', title, links, choices };
}

export function exactCatalogCard(query: string) {
  const ids = exact.get(key(query));
  if (ids?.size === 1) return cardFor(entries.get([...ids][0]), requestedSource(query));
}

interface RankedRubric {
  id: number;
  score: number;
}

interface SemanticRubric extends RankedRubric {
  terms: string[];
}

function rankedRubric(value: unknown): value is RankedRubric {
  return typeof value === 'object' && value !== null && 'id' in value && Number.isInteger(value.id)
    && 'score' in value && Number.isFinite(value.score);
}

function semanticRubric(value: unknown): value is SemanticRubric {
  return rankedRubric(value) && 'terms' in value && Array.isArray(value.terms)
    && value.terms.every(term => typeof term === 'string');
}

// Unicode boundaries preserve the Python pattern's behavior with Cyrillic words and digits.
const fastingTerm = /(?<![\p{L}\p{N}_])(?:пост(?:а|е|ом|у|ы|ов|иться|ил[\p{L}\p{N}_]*|ящ[\p{L}\p{N}_]*)?|пощусь|ураз[\p{L}\p{N}_]*|рама[дз]ан[\p{L}\p{N}_]*|сухур[\p{L}\p{N}_]*|ифтар[\p{L}\p{N}_]*|разгове[\p{L}\p{N}_]*)(?![\p{L}\p{N}_])/iu;
const prayerTerm = /(?<![\p{L}\p{N}_])(?:намаз|молитв|молитс|молить|рака[а-яё]*т|каср|джам|имам|зухр|аср|магриб|иша|фаджр|кибл|витр)[\p{L}\p{N}_]*/iu;
const travelTerm = /(?:путешест|путник|в пути|в дорог|поездк|мусафир|каср|выезд|выеха|в мине|табук)/iu;
const outsideTravel = /(?:вне (?:поездк|путешест|пут[иь])|не (?:в поездк|в пути|в дорог|будучи в пути)|без (?:поездки|путешествия))/iu;

function selectCatalogCard(query: string, source: ReturnType<typeof requestedSource>, e5: SemanticRubric[], bm25: RankedRubric[]) {
  const mentionsFasting = fastingTerm.test(query);
  const mentionsPrayer = prayerTerm.test(query);
  const prayerInScope = !outsideTravel.test(query) && (!mentionsFasting || (mentionsPrayer && travelTerm.test(query)));
  const candidates = prayerInScope ? e5 : e5.filter(candidate => topicFor(entries.get(candidate.id)) !== 'traveler-prayer');
  const floorFor = (candidate: RankedRubric) => {
    const topic = topicFor(entries.get(candidate.id));
    const matchesTopic = (topic === 'fasting' && mentionsFasting) || (topic === 'traveler-prayer' && mentionsPrayer);
    return matchesTopic ? (source.explicit ? 0.87 : 0.865) : 0.905;
  };
  const confirmed = (candidate: RankedRubric) => candidate.score >= floorFor(candidate)
    && bm25.some(match => match.id === candidate.id && match.score > 0);
  const first = candidates[0];
  if (!first || (hiddenControl(entries.get(first.id)) && confirmed(first))) return;

  const available = candidates.flatMap(candidate => {
    const card = cardFor(entries.get(candidate.id), source);
    return card ? [{ candidate, card }] : [];
  });
  // A source filter must not replace a stronger topic by dropping its matched details.
  const eligible = available[0]?.candidate === first ? available : available.filter(({ candidate }) =>
    candidate.score === first.score || first.terms.every(term => candidate.terms.includes(term)));
  const [leader, ...alternatives] = eligible;
  if (!leader) return;
  if (confirmed(leader.candidate)) return leader.card;

  const leaderTerms = new Set(leader.candidate.terms);
  const promoted = alternatives.filter(({ candidate }) => {
    if (candidate.score < floorFor(candidate)) return false;
    const terms = new Set(candidate.terms);
    if (leader.candidate.terms.some(term => !terms.has(term))) return false;
    return [...terms].filter(term => !leaderTerms.has(term)).length >= 2;
  });
  if (promoted.length === 1) return promoted[0].card;
}

export async function semanticCatalogCard(endpoint: URL, query: string, signal: AbortSignal) {
  const url = new URL('/search/intents', endpoint);
  url.searchParams.set('q', query);
  const source = requestedSource(query);
  if (source.explicit) url.searchParams.set('source', '1');
  try {
    const response = await fetch(url, { signal, redirect: 'error' });
    if (!response.ok) return;
    const match = await response.json();
    if (match?.version === catalog.index && Array.isArray(match.e5) && match.e5.length <= 3
      && match.e5.every(semanticRubric) && Array.isArray(match.bm25) && match.bm25.length <= 3
      && match.bm25.every(rankedRubric)) return selectCatalogCard(query, source, match.e5, match.bm25);
  } catch {
    return;
  }
}
