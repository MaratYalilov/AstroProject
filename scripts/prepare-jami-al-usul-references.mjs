import fs from 'node:fs';
import { foldArabic, readJamiAlUsul } from './jami-al-usul-source.mjs';

const [sourcePath, outputPath] = process.argv.slice(2);
if (!sourcePath || !outputPath) {
  throw new Error('Usage: node scripts/prepare-jami-al-usul-references.mjs <edition.html> <new-output.json>');
}

// These are Ibn al-Athir's collection marks, as listed in the introduction.
const sources = {
  خ: { id: 'bukhari', name: 'البخاري' },
  م: { id: 'muslim', name: 'مسلم' },
  ط: { id: 'muwatta', name: 'الموطا' },
  ت: { id: 'tirmidhi', name: 'الترمذي' },
  د: { id: 'abudawud', name: 'اب[ويا] داود' },
  س: { id: 'nasai', name: 'النسايي' },
};
const citationNames = Object.values(sources).map(source => source.name).join('|');
const citations = new RegExp(`(?<!\\p{Script=Arabic})و?(${citationNames})(?!\\p{Script=Arabic})["»”\\s]*`, 'gu');

function readLocator(passage) {
  const numbers = /^\s*رقم\s*((?:\(\s*)?\d{1,4}(?:\s*\))?(?:\s*(?:[،,-]|و)\s*\(?\s*\d{1,4}(?:\s*\))?)*)/u.exec(passage)?.[1];
  if (numbers) return `№ ${numbers.replace(/[()]/gu, '').trim().replace(/\s*-\s*/gu, '-').replace(/\s*[،,و]\s*/gu, ', ')}`;
  const pages = /^\s*\(?\s*(\d{1,2})\s*\/\s*(\d{1,4}(?:\s*(?:[-،,]|و)\s*\d{1,4}(?![\d]|\s*\/))*)/u.exec(passage);
  if (pages) return `т. ${pages[1]}, с. ${pages[2].replace(/\s*-\s*/gu, '-').replace(/\s*[،,و]\s*/gu, ', ')}`;
}

function locatorInCitation(passage) {
  const direct = readLocator(passage);
  if (direct) return direct;
  if (!/^\s*:?\s*(?:فيه?|كتاب|باب|بلاغا)(?!\p{Script=Arabic})/u.test(passage)) return;
  const location = passage.search(/(?:رقم\s*\(?\s*\d|\d{1,2}\s*\/\s*\d)/u);
  return location >= 0 ? readLocator(passage.slice(location)) : undefined;
}

function references(block, tags) {
  const [main, footnotes = ''] = block.split('<div style="font-size: small;">');
  const marks = [...new Set(tags.flatMap(tag => {
    const mark = foldArabic(tag).replace(/[\[\]]/gu, '');
    return mark === 'دت' ? ['د', 'ت'] : Object.hasOwn(sources, mark) ? [mark] : [];
  }))];
  const notes = foldArabic(footnotes.split(/\r?\nM|\rM|<\/div>/u, 1)[0]).replace(/-\[\d+\]-/gu, ' ');
  const annotation = /^[\t ]*\(¬?\d+\)\s*(?:بلاغا\s+)?(?=(?:رقم\s|\d{1,2}\s*\/))/gmu;
  const soleLocator = marks.length === 1
    ? [...notes.matchAll(annotation)].map(match => readLocator(notes.slice(match.index + match[0].length))).find(Boolean)
    : undefined;

  const mentions = [...notes.matchAll(citations)].map((match, index, matches) => ({
    name: match[1],
    passage: notes.slice(match.index + match[0].length, matches[index + 1]?.index)
      .split(/[\r\n]\s*\(¬?\d+\)|[،.]?\s+(?:قال|وانظر|انظر|واخرجه|وقد|كذا)(?!\p{Script=Arabic})/u, 1)[0],
  }));
  const cited = marks.map(mark => {
    const { id, name } = sources[mark];
    const sameName = new RegExp(`^(?:${name})$`, 'u');
    const matchingPassages = mentions.filter(mention => sameName.test(mention.name)).map(mention => mention.passage);
    const locator = soleLocator ?? matchingPassages.map(locatorInCitation).find(Boolean);
    return { collection: id, locator };
  });
  if (!cited.length && /(?:اخرج|روا|ذكر)ها?\s+رزين/u.test(foldArabic(main.split(/(?:\r|\n)S /u, 1)[0]))) {
    cited.push({ collection: 'razin', locator: undefined });
  }
  return cited;
}

const { document, markers } = readJamiAlUsul(sourcePath);
const records = markers.map(({ index, number, tags }, offset) => ({
  number,
  sources: references(document.slice(index, markers[offset + 1]?.index ?? document.length), tags),
}));
const rows = records.map(record => `    ${JSON.stringify(record)}`);
fs.writeFileSync(outputPath, `{
  "schema_version": 1,
  "records": [
${rows.join(',\n')}
  ]
}\n`, { flag: 'wx' });
console.log(`${records.length} records, ${records.filter(record => record.sources.length).length} with source collections`);
