import type { ReaderView } from './reader';

export function targetForFragment(view: ReaderView, hash: string) {
  if (!hash) return;
  return view.records.find(record => record.href.endsWith(hash))?.id
    ?? view.ayahs?.find(ayah => `#quran-ayah-${ayah.id}` === hash)?.id
    ?? view.chapterIntro?.find(part => part.id && `#hadith-${part.id}` === hash)?.id;
}

export function readerRedirect(url: URL, view: ReaderView | null) {
  if (!view?.canonicalPath || view.hadithIndex) return;
  const intro = view.target && view.chapterIntro?.find(part => part.id === view.target && part.id === url.searchParams.get('intro'));
  if (!intro && view.canonicalPath === url.pathname.replace(/\/$/, '')) return;
  const record = view.records.find(record => record.id === view.target);
  const ayah = view.ayahs?.find(ayah => ayah.id === view.target);
  const destination = new URL(record?.href ?? ayah?.href ?? view.canonicalPath, url);
  destination.search = url.search;
  if (intro) {
    destination.searchParams.delete('intro');
    destination.hash = `hadith-${intro.id}`;
  }
  return destination.pathname + destination.search + destination.hash;
}
