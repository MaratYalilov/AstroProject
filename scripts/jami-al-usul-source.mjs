import fs from 'node:fs';

export const volumeEnds = [468, 1264, 1971, 2978, 4063, 4976, 5822, 6515, 7452, 8465, 9523];
export const fastingRange = [4377, 4621];
export const editionUrl = 'https://arabic-keyboard.info/books/ar/read-book/%D8%AC%D8%A7%D9%85%D8%B9-%D8%A7%D9%84%D8%A3%D8%B5%D9%88%D9%84';

export const foldArabic = text => text.normalize('NFKD').replace(/\p{M}|ـ/gu, '').replace(/ى/gu, 'ي');

export function readJamiAlUsul(file) {
  const html = fs.readFileSync(file, 'utf8');
  const opening = html.indexOf('<h3>[الركن الثاني: في المقاصد]</h3>');
  const closing = html.indexOf('<h3>[الركن الثالث: في الخواتم]</h3>', opening);
  if (opening < 0 || closing < 0) throw new Error('The topical part of Jami al-Usul was not found');
  const document = html.slice(opening, closing);
  const maskedNotes = document.replace(/<div style="font-size: small;">[\s\S]*?<\/div>/gu, note => note.replace(/[^\r\n]/g, ' '));
  const markers = [];
  for (const match of maskedNotes.matchAll(/^[\t ]*(\d{1,4})[\t ]*[-\u2013\u2014][\t ]*\[?[\t ]*(?:\(([^)\r\n]*)\))?/gmu)) {
    const number = Number(match[1]);
    if (number !== markers.length + 1) continue;
    markers.push({ index: match.index, number, tags: match[2]?.split(/\s+/u) ?? [] });
    if (number === volumeEnds.at(-1)) break;
  }
  if (markers.length !== volumeEnds.at(-1)) throw new Error(`Expected 9523 consecutive records, found ${markers.length}`);
  return { document, maskedNotes, markers };
}
