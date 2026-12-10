import assert from 'node:assert/strict';
import { load } from './load-project-module.mjs';

const { collections, indexes, recordPath } = load('src/lib/hadith/collections.ts');
const { readerRedirect, targetForFragment } = load('src/lib/hadith/readerLocation.ts');
const { bookSlug, chapterPath, chapterSlug, unassignedChapter } = load('src/lib/hadith/paths.ts');
const { chaptersFor, readerCatalog, readView } = load('src/lib/hadith/reader.ts');
const { isBookNoindex } = load('src/lib/hadith/indexing.ts');

let chapters = 0, books = 0, hadiths = 0;
for (const collection of collections) {
  const paths = new Set();
  const records = new Set();
  for (const book of collection.books) {
    const slug = bookSlug(book);
    assert.match(slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    const rows = chaptersFor(collection.collection, book.id);
    for (const chapter of rows) {
      const href = chapterPath(collection, chapter);
      assert.ok(!paths.has(href), `Duplicate path: ${href}`);
      paths.add(href);
      assert.equal(href.split('/')[3], slug);
      const view = readView(href);
      assert.equal(view?.book, book.id, href);
      assert.equal(view?.chapter, chapter.id, href);
      assert.equal(view?.canonicalPath, href);
      assert.equal(view?.noindex, isBookNoindex(collection.collection, book.id));
      for (const record of view.records) {
        const link = new URL(record.href, 'http://localhost');
        assert.equal(link.pathname, href);
        assert.equal(targetForFragment(view, link.hash), record.id);
        const number = decodeURIComponent(link.hash.slice('#hadith-'.length));
        assert.equal(indexes.get(collection.collection).aliases.get(number)?.id, record.id);
        assert.ok(!records.has(record.href));
        records.add(record.href);
      }
      assert.equal(readView(href.replace(`/${slug}/`, '/wrong-book/')), null);
      assert.equal(readView(`/library/${collection.collection}/chapter/${chapterSlug(chapter)}`), null);
      chapters++;
    }
    if (rows.length) {
      const catalog = readerCatalog.find(c => c.id === collection.collection);
      const href = catalog.books.find(b => b.id === book.id).href;
      assert.equal(href, rows[0].href);
      assert.equal(readView(`/library/${collection.collection}/book/${book.id}`)?.chapter, rows[0].id);
    }
    books++;
  }
  assert.equal(records.size, collection.records.length);
  hadiths += records.size;
  const record = collection.records.find(record => record.chapter_id);
  const recordView = readView(recordPath(collection, record));
  assert.equal(recordView?.target, record.id);
  assert.ok(recordView.records.some(row => row.id === record.id));
  const intro = collection.chapters.find(chapter => chapter.intro?.some(part => part.id));
  if (intro) {
    const target = intro.intro.find(part => part.id).id;
    assert.equal(readView(`${chapterPath(collection, intro)}?intro=${encodeURIComponent(target)}`)?.target, target);
  }
}
const bukhari = collections.find(c => c.collection === 'bukhari');
assert.equal(chapterPath(bukhari, bukhari.chapters.find(ch => ch.id === 'C3')),
  '/library/bukhari/kniga-nachalo-otkroveniy/c3-o-tom-kak-nachali-nisposylatsya-otkroveniya-poslanniku-allakha');
assert.equal(bookSlug({ id: 0, title_ru: 'Вступление' }), 'vstuplenie');
assert.equal(bookSlug({ id: 2, title_ru: '2. Книга о вере' }), 'kniga-o-vere');
assert.equal(bookSlug({ id: 5, title_ru: '' }), 'kniga-5');
assert.ok(chapterPath(bukhari, unassignedChapter(1)).includes('/kniga-nachalo-otkroveniy/'));
assert.equal(readView('/library/bukhari/%E0%A4%A/test'), null);
assert.equal(readView('/hadith-sbornik'), null);
const sourcePage = readView('/quran/topics/allakh/topic-0026-item-019-kursi-prestol-i-tron-allakha');
const source = sourcePage.ayahs.flatMap(ayah => ayah.thematic.sources).find(source => source.id === 'bukhari-5010');
const chapter5010 = '/library/bukhari/kniga-o-dostoinstvakh-korana/c2674-dostoinstvo-sury-al-bakara';
assert.equal(source.href, chapter5010 + '#hadith-5010');
const oldLink = new URL('http://localhost/library/bukhari/5010');
assert.equal(readerRedirect(oldLink, readView(oldLink.pathname)), source.href);
assert.equal(readView(source.href).target, readView(oldLink.pathname).target);
assert.equal(readView(source.href).canonicalPath, chapter5010);
for (const collection of readerCatalog.filter(c => ['quran', 'saadi'].includes(c.id))) {
  for (const surah of collection.books) {
    const view = readView(surah.href);
    for (const ayah of view.ayahs) {
      assert.equal(ayah.href, surah.href + '#quran-ayah-' + ayah.id);
      assert.equal(targetForFragment(view, '#quran-ayah-' + ayah.id), ayah.id);
    }
  }
  const old = new URL(collection.href + '/ayah/2-255?q=2%3A255', 'http://localhost');
  assert.equal(readerRedirect(old, readView(old.pathname)), collection.href + '/surah/2-al-bakara?q=2%3A255#quran-ayah-2-255');
}
console.log(`PASS: ${hadiths} hadith links, ${chapters} chapters, ${books} books, Quran and Saadi ayahs, source links, redirects and noindex.`);
