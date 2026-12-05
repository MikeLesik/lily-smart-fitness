import { articles, type Article, type ArticleBlock, type ArticleItem } from '../articles';
import { esc, picture } from './html';
import { SITE, dayMonthYear } from './i18n';
import { pageUrl, renderDocument } from './layout';

/**
 * Страницы статей: /articles/ (список) и /articles/<slug>/ (статья). Только русская версия (content/articles.json).
 * Тексты Лили; подписи страницы (заголовок раздела, блок «Бесплатный урок») взяты с главной.
 */

const T = {
  indexTitle: 'Статьи',
  indexDocTitle: 'Статьи Лили Лесик о теле после родов, тренировках и питании · Lily',
  indexDescription:
    'Статьи Лили Лесик, нутрициолога и интегративного тренера: почему живот не уходит после родов, диастаз, ягодицы, поясница, питание.',
  indexLead: 'Лиля Лесик отвечает на частые вопросы о теле после родов, тренировках дома и питании.',
  all: 'Все статьи',
  read: 'Читать',
  author: 'Лиля Лесик',
  authorRole: 'нутрициолог и интегративный персональный тренер (Gray Institute USA, FPA)',
  ctaTitle: 'Бесплатный урок',
  ctaText: 'Короткий урок про диастаз: три причины и что с этим делать. Оставь email, и урок откроется в твоём кабинете.',
  ctaButton: 'Получить урок',
  ctaPrograms: 'Программы для дома',
  telegramText: 'Привет, Лиля! Прочитала статью на сайте, у меня вопрос.',
};

const AUTHOR_PHOTO = '/assets/images/lily-about-480.jpg?v=4';

function href(a: Article): string {
  return `/articles/${a.slug}/`;
}

function item([lead, text]: ArticleItem): string {
  return `<li><strong>${esc(lead)}</strong> ${esc(text)}</li>`;
}

function block(b: ArticleBlock, i: number): string {
  if ('h2' in b) return `<h2 class="prg-h2 art-h2" id="art-s${i}">${esc(b.h2)}</h2>`;
  if ('p' in b) return `<p class="art-p">${esc(b.p)}</p>`;
  if ('ul' in b) return `<ul class="prg-list art-list">${b.ul.map(item).join('')}</ul>`;
  return `<ol class="rcp-steps art-steps">${b.ol.map(item).join('')}</ol>`;
}

/** Текст статьи без разметки: для подсчёта слов и описания в разметке. */
function plain(a: Article): string {
  return [a.lead, ...a.blocks.map((b) => ('h2' in b ? b.h2 : 'p' in b ? b.p : ('ul' in b ? b.ul : b.ol).map((x) => x.join(' ')).join(' ')))].join(' ');
}

/** Фото статьи с подписью: на телефоне уменьшенная копия, рядом webp. */
function figure(a: Article): string {
  const img = a.image;
  if (!img) return '';
  return (
    `<figure class="art-figure">` +
    picture({
      src: img.src,
      phoneSrc: img.phone,
      alt: img.alt,
      width: img.width,
      height: img.height,
      className: 'art-img',
      pictureClass: 'art-photo',
    }) +
    `<figcaption class="prg-meta art-caption">${esc(img.caption)}</figcaption>` +
    `</figure>`
  );
}

function cta(): string {
  return (
    `<section class="prg-section rcp-cta art-cta" aria-labelledby="art-cta-title">` +
    `<h2 class="prg-h2" id="art-cta-title">${esc(T.ctaTitle)}</h2>` +
    `<p class="prg-lead">${esc(T.ctaText)}</p>` +
    `<div class="prg-actions rcp-actions">` +
    `<a class="btn-primary" href="/free/">${esc(T.ctaButton)}</a>` +
    `<a class="cab-secondary" href="/programs/">${esc(T.ctaPrograms)}</a>` +
    `</div>` +
    `</section>`
  );
}

/** Фото статьи в карточке списка: уменьшенная копия, без подписи; alt пустой, имя ссылке даёт заголовок. */
function cardPhoto(a: Article): string {
  const img = a.image;
  if (!img) return '';
  const src = img.phone ?? img.src;
  const scale = img.phone ? 720 / img.width : 1;
  return picture({
    src,
    alt: '',
    width: Math.round(img.width * scale),
    height: Math.round(img.height * scale),
    className: 'art-card-img',
    pictureClass: 'art-card-photo',
  });
}

/** /articles/: список статей, новые сверху. */
export function renderArticlesIndex(): string {
  const list = articles
    .map(
      (a) =>
        `<li class="art-card">` +
        `<a class="art-card-link${a.image ? ' art-card-link--photo' : ''}" href="${href(a)}">` +
        cardPhoto(a) +
        `<span class="prg-meta art-card-date">${esc(dayMonthYear(a.date, 'ru'))}</span>` +
        `<span class="art-card-title">${esc(a.title)}</span>` +
        `<span class="art-card-text">${esc(a.description)}</span>` +
        `</a>` +
        `</li>`,
    )
    .join('');
  const body =
    `<section class="prg-intro" aria-labelledby="art-index-title">` +
    `<h1 class="prg-title prg-title--index" id="art-index-title">${esc(T.indexTitle)}</h1>` +
    `<p class="prg-lead">${esc(T.indexLead)}</p>` +
    `</section>` +
    `<section class="prg-section"><ul class="art-cards">${list}</ul></section>` +
    cta();
  return renderDocument({
    lang: 'ru',
    ruOnly: true,
    title: T.indexDocTitle,
    description: T.indexDescription,
    path: '/articles/',
    ogType: 'website',
    image: { url: `${SITE}/assets/images/og-image.jpg`, width: 1200, height: 630, alt: T.indexTitle },
    structuredData: {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: T.indexTitle,
      url: pageUrl('ru', '/articles/'),
      itemListElement: articles.map((a, i) => ({ '@type': 'ListItem', position: i + 1, url: pageUrl('ru', href(a)), name: a.title })),
    },
    current: 'articles',
    body,
    telegramText: T.telegramText,
  });
}

/** /articles/<slug>/: заголовок, автор и дата, ответ первым абзацем, разделы, блок «Бесплатный урок». */
export function renderArticlePage(a: Article): string {
  const date = dayMonthYear(a.date, 'ru');
  const body =
    `<article class="art">` +
    `<p class="rcp-crumbs"><a class="cab-link" href="/articles/">${esc(T.all)}</a></p>` +
    `<header class="art-head">` +
    `<h1 class="prg-title art-title">${esc(a.title)}</h1>` +
    `<div class="art-byline">` +
    picture({ src: AUTHOR_PHOTO, alt: '', width: 480, height: 600, className: 'art-author-img', pictureClass: 'art-author-photo' }) +
    `<p class="prg-meta art-author"><span class="art-author-name">${esc(T.author)}</span>, ${esc(T.authorRole)}<br>` +
    `<time datetime="${esc(a.date)}">${esc(date)}</time></p>` +
    `</div>` +
    `<p class="art-lead">${esc(a.lead)}</p>` +
    figure(a) +
    `</header>` +
    `<div class="prg-section art-body">${a.blocks.map(block).join('')}</div>` +
    cta() +
    `</article>`;
  const url = pageUrl('ru', href(a));
  return renderDocument({
    lang: 'ru',
    ruOnly: true,
    title: `${a.title} · Лиля Лесик`,
    description: a.description,
    path: href(a),
    ogType: 'article',
    image: a.image
      ? { url: `${SITE}${a.image.src}`, width: a.image.width, height: a.image.height, alt: a.image.alt }
      : { url: `${SITE}/assets/images/og-image.jpg`, width: 1200, height: 630, alt: a.title },
    structuredData: {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: a.title,
      description: a.description,
      // Тот же человек, что в разметке главной (@id): поиск и ИИ связывают статью с Лилей
      author: { '@type': 'Person', '@id': `${SITE}/#lily`, name: T.author, url: `${SITE}/` },
      publisher: { '@id': `${SITE}/#lily` },
      datePublished: a.date,
      inLanguage: 'ru',
      url,
      mainEntityOfPage: url,
      image: [a.image ? `${SITE}${a.image.src}` : `${SITE}/assets/images/og-image.jpg`],
      wordCount: plain(a).split(/\s+/).filter(Boolean).length,
    },
    current: 'articles',
    body,
    telegramText: T.telegramText,
  });
}
