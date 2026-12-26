import { esc, jsonLd } from './html';
import { SITE, STRINGS, telegramLink, type Lang } from './i18n';

/** Версии статики в ссылках: сброс кеша при правке CSS и JS. */
export const ASSET_VERSIONS = {
  variables: 4,
  reset: 3,
  components: 14,
  cabinet: 19,
  fonts: 1,
  buyCss: 10,
  programsCss: 29,
  moreJs: 1,
  buyJs: 15,
  programJs: 8,
  analyticsJs: 6,
  chatCss: 6,
  chatJs: 7,
  waitlistJs: 1,
  navJs: 1,
  giftJs: 4,
};

export interface DocumentOptions {
  lang: Lang;
  title: string;
  description: string;
  /** Путь без языкового префикса: /programs/ или /programs/<slug>/. */
  path: string;
  ogType: 'website' | 'product' | 'article';
  /** Абсолютный адрес картинки для соцсетей. */
  image: { url: string; width: number; height: number; alt: string };
  /** Дополнительные теги в <head> (preload, product:price). */
  head?: string;
  structuredData: unknown;
  /** Раздел для aria-current в шапке; 'other' = страница вне разделов (отписка от писем). */
  current: 'programs' | 'program' | 'recipes' | 'articles' | 'gift' | 'other';
  /**
   * Страница без пары на другом языке (статьи, сертификат подарка): без ссылки на версию на другом языке,
   * переключатель языка в подвале ведёт на главную.
   */
  ruOnly?: boolean;
  body: string;
  /** Подключать program.js (превью-плеер и липкая полоса покупки). */
  withPlayer?: boolean;
  /** Подключать waitlist.js (форма листа ожидания у программы «Скоро»). */
  withWaitlist?: boolean;
  /** Подключать gift.js (страницы подарка: оплата подарка, ввод кода, сертификат). */
  withGift?: boolean;
  /** Текст для ссылки Telegram в подвале. */
  telegramText: string;
}

export function pageUrl(lang: Lang, path: string): string {
  return `${SITE}${STRINGS[lang].prefix}${path}`;
}

/**
 * Светлая шапка. На широком экране разделы стоят ссылками; на телефоне (до 600 px) ссылки не помещаются
 * (с 05.12.2026 их четыре: Программы, Рецепты, Статьи, Войти), поэтому разделы уходят в меню под кнопкой
 * (в меню ещё «Бесплатный урок» и «Подарить программу»; подарок только в меню, на широком экране он в подвале)
 * (details, без JS работает; js/nav.js закрывает его по Esc и по нажатию мимо), а «Войти» остаётся в шапке.
 */
function header(lang: Lang, current: DocumentOptions['current']): string {
  const t = STRINGS[lang];
  const p = t.prefix;
  const here = (c: DocumentOptions['current']) => (current === c ? ' aria-current="page"' : '');
  const programs = { href: `${p}/programs/`, text: t.navPrograms, here: here('programs') };
  const free = { href: `${p}/free/`, text: t.navFree, here: '' };
  const recipes = { href: `${p}/recipes/`, text: t.navRecipes, here: here('recipes') };
  const gift = { href: `${p}/gift/`, text: t.navGift, here: here('gift') };
  // Статьи есть только по-русски
  const articles = lang === 'ru' ? [{ href: '/articles/', text: 'Статьи', here: here('articles') }] : [];
  const link = (l: { href: string; text: string; here: string }, cls: string) =>
    `<a href="${l.href}" class="${cls}"${l.here}>${esc(l.text)}</a>`;
  return (
    `<header class="cab-header prg-header">` +
    `<a href="${p}/" class="cab-logo" aria-label="${esc(t.logoLabel)}"><img src="/assets/images/favicon.png" alt="" width="28" height="28"><span>LILY</span></a>` +
    `<nav class="cab-nav prg-nav" aria-label="${esc(t.navLabel)}">` +
    [programs, recipes, ...articles].map((l) => link(l, 'cab-nav-link prg-nav-wide')).join('') +
    `<a href="${p}/login/" class="cab-nav-link" data-nav-login>${esc(t.navLogin)}</a>` +
    `<details class="prg-menu">` +
    `<summary class="prg-menu-btn" aria-label="${esc(t.navMenu)}"><span></span><span></span><span></span></summary>` +
    `<div class="prg-menu-panel">` +
    [programs, free, gift, recipes, ...articles].map((l) => link(l, 'cab-nav-link prg-menu-link')).join('') +
    `</div>` +
    `</details>` +
    `</nav>` +
    `</header>`
  );
}

function footer(lang: Lang, path: string, telegramText: string, ruOnly = false): string {
  const t = STRINGS[lang];
  const p = t.prefix;
  const other: Lang = lang === 'ru' ? 'en' : 'ru';
  const otherPath = ruOnly ? '/' : path;
  const year = new Date().getUTCFullYear();
  return (
    `<footer class="prg-footer">` +
    `<nav class="prg-footer-links" aria-label="${esc(t.footerLegal)}">` +
    `<a href="${p}/free/">${esc(t.navFree)}</a>` +
    `<a href="${p}/gift/">${esc(t.navGift)}</a>` +
    // Статьи есть только по-русски
    (lang === 'ru' ? `<a href="/articles/">Статьи</a>` : '') +
    `<a href="${p}/legal/terms/">${esc(t.terms)}</a>` +
    `<a href="${p}/legal/privacy/">${esc(t.privacy)}</a>` +
    `<a href="${esc(telegramLink(telegramText))}" target="_blank" rel="noopener">${esc(t.telegram)}</a>` +
    `<a href="${STRINGS[other].prefix}${otherPath}" hreflang="${other}" lang="${other}">${esc(t.switchLang)}</a>` +
    `</nav>` +
    `<p class="prg-footer-copy">© ${year} Lily Lesik</p>` +
    `</footer>`
  );
}

/** Полная HTML-страница: head с SEO, светлая шапка, контент, подвал, скрипты. */
/**
 * Описание для поиска и соцсетей: не длиннее 160 знаков (Bing считает длинное ошибкой, Google обрезает сам).
 * Длинное обрезается по границе слова с многоточием; полный текст остаётся в разметке страницы.
 */
export function metaDescription(text: string, max = 160): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return (space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:!?·-]+$/, '') + '…';
}

export function renderDocument(o: DocumentOptions): string {
  const t = STRINGS[o.lang];
  const v = ASSET_VERSIONS;
  const canonical = pageUrl(o.lang, o.path);
  const ru = pageUrl('ru', o.path);
  const en = pageUrl('en', o.path);
  return `<!DOCTYPE html>
<html lang="${o.lang}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(metaDescription(o.description))}">
<link rel="canonical" href="${esc(canonical)}">
${o.ruOnly ? '' : `<link rel="alternate" hreflang="ru" href="${esc(ru)}">
<link rel="alternate" hreflang="en" href="${esc(en)}">
<link rel="alternate" hreflang="x-default" href="${esc(ru)}">
`}<meta property="og:type" content="${o.ogType}">
<meta property="og:site_name" content="Lily">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:title" content="${esc(o.title)}">
<meta property="og:description" content="${esc(metaDescription(o.description))}">
<meta property="og:locale" content="${t.ogLocale}">
<meta property="og:locale:alternate" content="${t.ogLocaleAlt}">
<meta property="og:image" content="${esc(o.image.url)}">
<meta property="og:image:width" content="${o.image.width}">
<meta property="og:image:height" content="${o.image.height}">
<meta property="og:image:alt" content="${esc(o.image.alt)}">
<meta name="twitter:card" content="summary_large_image">
${o.head ?? ''}
<link rel="icon" type="image/png" sizes="32x32" href="/assets/images/favicon-32.png?v=2">
<link rel="icon" type="image/png" sizes="16x16" href="/assets/images/favicon-16.png?v=2">
<link rel="apple-touch-icon" sizes="180x180" href="/assets/images/apple-touch-icon.png?v=2">
${o.lang === 'en' ? '' : '<link rel="preload" href="/assets/fonts/cormorant-garamond-normal-cyrillic.woff2" as="font" type="font/woff2" crossorigin>\n'}<link rel="preload" href="/assets/fonts/cormorant-garamond-normal-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/css/fonts.css?v=${v.fonts}">
<link rel="stylesheet" href="/css/variables.css?v=${v.variables}">
<link rel="stylesheet" href="/css/reset.css?v=${v.reset}">
<link rel="stylesheet" href="/css/components.css?v=${v.components}">
<link rel="stylesheet" href="/css/cabinet.css?v=${v.cabinet}">
<link rel="stylesheet" href="/css/buy.css?v=${v.buyCss}">
<link rel="stylesheet" href="/css/programs.css?v=${v.programsCss}">
<link rel="stylesheet" href="/css/chat.css?v=${v.chatCss}">
<script type="application/ld+json">${jsonLd(o.structuredData)}</script>
<script src="/js/analytics.js?v=${v.analyticsJs}" defer></script>
</head>
<body class="cab-body prg-body">
${header(o.lang, o.current)}
<main class="prg-main" id="main">
${o.body}
</main>
${footer(o.lang, o.path, o.telegramText, o.ruOnly)}
<script src="/js/buy.js?v=${v.buyJs}" defer></script>
<script src="/js/chat.js?v=${v.chatJs}" defer></script>
<script src="/js/more.js?v=${v.moreJs}" defer></script>
<script src="/js/nav.js?v=${v.navJs}" defer></script>
${o.withPlayer ? `<script src="/js/program.js?v=${v.programJs}" defer></script>` : ''}
${o.withWaitlist ? `<script src="/js/waitlist.js?v=${v.waitlistJs}" defer></script>` : ''}
${o.withGift ? `<script src="/js/gift.js?v=${v.giftJs}" defer></script>` : ''}
</body>
</html>
`;
}
