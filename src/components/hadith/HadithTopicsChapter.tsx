import type { MouseEvent, Ref } from 'react';
import type { ReaderCatalog, ReaderView } from '../../lib/hadith/reader';
import { hadithTopicsPath } from '../../lib/library-search/paths';

type TopicIndex = NonNullable<ReaderView['hadithIndex']>;

function TopicHadithText({ arabicText, russianText, showArabic }: { arabicText: string; russianText: string; showArabic: boolean }) {
  return <>
    {showArabic && arabicText && <p className="arab reader-arabic" lang="ar" dir="rtl">{arabicText}</p>}
    <p className="reader-translation" lang="ru">{russianText || 'Русский перевод пока не добавлен.'}</p>
  </>;
}

export default function HadithTopicsChapter({ index, chapters, title, arabic, showArabic, heading, follow }: {
  index: TopicIndex;
  chapters: ReaderCatalog[number]['books'];
  title: string;
  arabic?: string;
  showArabic: boolean;
  heading: Ref<HTMLHeadingElement>;
  follow: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
}) {
  const { source, topic } = index;
  const pagination = topic?.pagination;
  const { previous, next } = pagination ?? {};
  const range = topic && (topic.firstNumber === topic.lastNumber ? topic.firstNumber : `${topic.firstNumber}-${topic.lastNumber}`);
  const hasChapterReference = topic?.sourceReferences.some(reference => reference.sources.some(source => source.href));
  const hasEditionExcerpts = topic?.sourceReferences.some(reference => reference.sources.some(source => source.excerpt));
  const onlySubtopics = topic?.hasSubtopics && !topic.hasOwnReferences;

  return <article className="reader-hadith-index">
    <header className="reader-chapter-heading">
      {topic && <a className="reader-reference" href={hadithTopicsPath} onClick={event => follow(event, hadithTopicsPath)}>К оглавлению</a>}
      {topic?.breadcrumb && <p className="reader-source">{topic.breadcrumb}</p>}
      <h1 ref={heading}>{title}</h1>
      {showArabic && arabic && <p className="arab" lang="ar" dir="rtl">{arabic}</p>}
      <p className="reader-source">«{source.title}» · {source.author} · <a href={source.href}>Арабский текст</a></p>
      {topic?.draftTranslation && <p className="reader-source">Рабочий перевод заголовка</p>}
      {topic && <p className="reader-source">{topic.hasSubtopics ? 'Диапазон рубрики у Ибн аль-Асира' : 'Записи у Ибн аль-Асира'} · № {range}</p>}
      {!!topic?.volumes.length && <ul className="reader-topic-ayah-links" aria-label="Тома издания">
        {topic.volumes.map(volume => <li key={volume.number}><a href={volume.href}>Том {volume.number}</a></li>)}
      </ul>}
    </header>

    {!topic && <ul className="reader-index-chapters" aria-label="Главы">
      {chapters.map(chapter => <li key={chapter.id}>
        <a href={chapter.href} onClick={event => follow(event, chapter.href)}>{chapter.title_ru}</a>
        {showArabic && <bdi className="arab" lang="ar" dir="rtl">{chapter.title_ar}</bdi>}
      </li>)}
    </ul>}

    {onlySubtopics && <p className="reader-status">Выберите подраздел в оглавлении, чтобы прочитать хадисы.</p>}

    {topic && !onlySubtopics && <div className="reader-index-collections">
      {topic.scoped && <a className="reader-reference" href={topic.href} onClick={event => follow(event, topic.href)}>Все сборники по этой рубрике</a>}
      {topic.collections.length ? topic.collections.map(({ id, title, count, rows, allHref }) => <section key={id}>
        <h2>{title} ({count})</h2>
        <ul className="reader-index-hadiths">
          {rows.map(row => <li key={row.href}>
            <a className="reader-reference" href={row.href} onClick={event => follow(event, row.href)} aria-label={`${title} · № ${row.number}`}>№ {row.number}</a>
            <TopicHadithText arabicText={row.arabicText} russianText={row.russianText} showArabic={showArabic} />
            {row.reviewedSourceNumbers.length > 0 && <p className="reader-index-source">Джами’ аль-Усуль · № {row.reviewedSourceNumbers.join(', ')}</p>}
            {row.preliminarySourceNumbers.length > 0 && <p className="reader-index-source">Предварительная привязка · Джами’ аль-Усуль · № {row.preliminarySourceNumbers.join(', ')}</p>}
            {row.notes?.map(note => <p className="reader-index-source" key={note}>{note}</p>)}
          </li>)}
        </ul>
        {allHref && <a className="reader-reference" href={allHref} onClick={event => follow(event, allHref)}>Все хадисы сборника ({count})</a>}
      </section>) : !topic.additionalHadiths.length && <p className="reader-status">{hasEditionExcerpts
        ? 'Ниже приведены тексты из изданий.'
        : hasChapterReference
          ? 'К этой рубрике есть ссылки на вступления к главам сборников.'
          : 'Для этой рубрики пока нет привязок к хадисам библиотеки.'}</p>}
      {topic.sourceReferences.length > 0 && <details className="reader-index-source-references" key={topic.href} open={topic.sourceReferences.length <= 12}>
        <summary>{hasEditionExcerpts
          ? 'Тексты изданий и примечания'
          : hasChapterReference ? 'Примечания к источникам и вступления' : 'Записи без привязки к библиотеке'} ({topic.sourceReferences.length})</summary>
        <ul className="reader-index-hadiths" aria-label="Источники записей у Ибн аль-Асира">
          {topic.sourceReferences.map(reference => <li key={reference.number}>
            {!reference.sources.length && <p>Сведения о сборнике не указаны.</p>}
            {reference.sources.map(({ title, locator, href, note, excerpt, introArabic }) => <div key={title}>
              <p>{title}{locator && ` · ${locator}`}</p>
              {href && <a className="reader-reference" href={href} onClick={event => follow(event, href)}>
                {introArabic ? 'Открыть цитату во вступлении' : 'Открыть вступление к главе'}
              </a>}
              {showArabic && introArabic && <p className="arab reader-arabic" lang="ar" dir="rtl">{introArabic}</p>}
              {note && <p className="reader-index-source">{note}</p>}
              {excerpt && <>
                {showArabic && <p className="arab reader-arabic" lang="ar" dir="rtl">{excerpt.arabic}</p>}
                <p className="reader-translation" lang="ru">{excerpt.russian}</p>
                {excerpt.commentary && <p className="reader-index-source">{excerpt.commentary}</p>}
                <a className="reader-reference" href={excerpt.href}>{excerpt.edition_label}</a>
              </>}
            </div>)}
            <p className="reader-index-source">Джами’ аль-Усуль · № {reference.number}</p>
          </li>)}
        </ul>
      </details>}
      {pagination && <nav className="reader-pagination" aria-label="Страницы хадисов">
        {previous && <a href={previous} onClick={event => follow(event, previous)}>Назад</a>}
        <span>{pagination.page} / {pagination.lastPage}</span>
        {next && <a href={next} onClick={event => follow(event, next)}>Далее</a>}
      </nav>}
    </div>}

    {!!topic?.additionalHadiths.length && <section className="reader-index-collections">
      <h2>Дополнительно из сборников библиотеки</h2>
      {topic.additionalHadiths.map(group => <section key={group.title}>
        <h3>{group.title}</h3>
        <ul className="reader-index-hadiths">
          {group.rows.map(row => <li key={row.href}>
            <a className="reader-reference" href={row.href} onClick={event => follow(event, row.href)}>{row.label}</a>
            <TopicHadithText arabicText={row.arabicText} russianText={row.russianText} showArabic={showArabic} />
            <p className="reader-index-source">{row.note}</p>
          </li>)}
        </ul>
      </section>)}
    </section>}
  </article>;
}
