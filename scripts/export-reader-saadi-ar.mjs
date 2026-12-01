import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const source = new URL('../src/data/tafsir/ksu-databases/sa3dy.sqlite', import.meta.url);
const db = new DatabaseSync(source, { readOnly: true });
const rows = db.prepare('SELECT sura, aya, text FROM sa3dy ORDER BY sura, aya').all();
db.close();
const verses = Object.fromEntries(rows.map(({ sura, aya, text }) => [
  `${sura}:${aya}`, text.replace(/<\/p>\s*<p>/g, '\n\n').replace(/<\/?p>/g, '').trim(),
]));
if (rows.length !== 6236 || Object.keys(verses).length !== 6236) throw new Error('Expected 6236 unique ayahs');
writeFileSync(new URL('../src/data/tafsir/saadi-reader-ar.json', import.meta.url), JSON.stringify({
  source: 'ksu-databases/sa3dy.sqlite', sha256: createHash('sha256').update(readFileSync(source)).digest('hex'), verses,
}, null, 2) + '\n');
