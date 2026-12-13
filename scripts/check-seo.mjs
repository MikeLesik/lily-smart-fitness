#!/usr/bin/env node
// Проверка того, что поиск видит сайт как надо: robots.txt, карта сайта и каждая страница из неё
// (ответ 200 без перенаправления, нет noindex, canonical на себя, заголовок и описание, язык, разметка товара с ценой),
// закрытые от поиска страницы, перенаправление служебного адреса pages.dev, llms.txt, 404.
// Только чтение. Запуск: npm run check:seo [-- https://lily.coach]
// Печатает OK или FAIL по каждой проверке; код выхода 1, если был хоть один FAIL.

const origin = (process.argv[2] || 'https://lily.coach').replace(/\/$/, '');
const PAGES_DEV = 'https://lily-smart-fitness.pages.dev';
const UA = 'lily-seo-check/1.0';
const CONCURRENCY = 6;

let failed = 0;
const ok = (what) => console.log(`OK    ${what}`);
const fail = (what, why) => {
  failed++;
  console.log(`FAIL  ${what}: ${why}`);
};
const info = (what) => console.log(`INFO  ${what}`);

async function get(url, redirect = 'manual') {
  const res = await fetch(url, { redirect, headers: { 'user-agent': UA } });
  const body = res.status >= 300 && res.status < 400 ? '' : await res.text();
  return { status: res.status, headers: res.headers, body };
}

const decode = (s) =>
  s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** Атрибут content у <meta name="…"> или href у <link rel="…">, в любом порядке атрибутов. */
function tagAttr(html, tag, keyAttr, keyValue, wantAttr) {
  const re = new RegExp(`<${tag}\\b[^>]*>`, 'gi');
  for (const m of html.match(re) || []) {
    const key = m.match(new RegExp(`\\b${keyAttr}\\s*=\\s*"([^"]*)"`, 'i'));
    if (!key || key[1].toLowerCase() !== keyValue) continue;
    const val = m.match(new RegExp(`\\b${wantAttr}\\s*=\\s*"([^"]*)"`, 'i'));
    return val ? decode(val[1]) : '';
  }
  return null;
}

/** Все объекты разметки schema.org указанного типа на странице, вложенные тоже. Сломанный JSON возвращает null. */
function structuredOfType(html, type) {
  const found = [];
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    if ([].concat(node['@type'] || []).includes(type)) found.push(node);
    Object.values(node).forEach(walk);
  };
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)) {
    try {
      walk(JSON.parse(m[1]));
    } catch {
      return null;
    }
  }
  return found;
}

function noindexOf(res) {
  const header = res.headers.get('x-robots-tag') || '';
  const meta = tagAttr(res.body, 'meta', 'name', 'robots', 'content') || '';
  return /noindex/i.test(header) || /noindex/i.test(meta);
}

async function checkPage(loc) {
  const path = loc.replace(/^https?:\/\/[^/]+/, '');
  const url = origin + path;
  let res;
  try {
    res = await get(url);
  } catch (err) {
    return fail(path, `нет ответа (${err.message})`);
  }
  const problems = [];
  if (res.status !== 200) {
    problems.push(`ответ ${res.status}${res.headers.get('location') ? ' → ' + res.headers.get('location') : ''}`);
    return fail(path, problems.join('; '));
  }
  if (noindexOf(res)) problems.push('noindex');
  const canonical = tagAttr(res.body, 'link', 'rel', 'canonical', 'href');
  if (canonical === null) problems.push('нет canonical');
  else if (canonical !== loc) problems.push(`canonical ${canonical}`);
  const title = (res.body.match(/<title>([^<]*)<\/title>/i) || [])[1] || '';
  if (!title.trim()) problems.push('пустой title');
  const description = tagAttr(res.body, 'meta', 'name', 'description', 'content');
  if (!description || !description.trim()) problems.push('нет description');
  // Bing считает ошибкой описание короче 25 и длиннее 160 знаков
  else if (description.trim().length < 25 || description.trim().length > 160) problems.push(`description ${description.trim().length} знаков, нужно 25–160`);
  // Картинка без атрибута alt (пустой alt="" у украшения годится)
  const noAlt = (res.body.match(/<img\b[^>]*>/gi) || []).filter((tag) => !/\balt\s*=/i.test(tag));
  if (noAlt.length) problems.push(`img без alt: ${noAlt.length} (${(noAlt[0].match(/src="([^"]+)"/) || [])[1] || '?'})`);
  const lang = (res.body.match(/<html\b[^>]*\blang="([^"]+)"/i) || [])[1] || '';
  const wantLang = path.startsWith('/en/') ? 'en' : 'ru';
  if (lang !== wantLang) problems.push(`lang="${lang}", ожидался ${wantLang}`);
  // Google: товар без offers, review и aggregateRating это критическая ошибка «Описания товара» (Search Console, 12.12.2026)
  const products = structuredOfType(res.body, 'Product');
  if (products === null) problems.push('разметка ld+json не читается как JSON');
  else if (products.some((p) => !p.offers && !p.review && !p.aggregateRating)) problems.push('Product без offers, review и aggregateRating');
  if (problems.length) fail(path, problems.join('; '));
  else ok(`${path}  ${title.trim().slice(0, 60)}`);
}

async function pool(items, fn) {
  let i = 0;
  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (i < items.length) await fn(items[i++]);
  });
  await Promise.all(workers);
}

async function main() {
  console.log(`Проверка ${origin}\n`);

  // robots.txt
  const robots = await get(`${origin}/robots.txt`);
  if (robots.status !== 200) fail('/robots.txt', `ответ ${robots.status}`);
  else {
    const lines = robots.body.split('\n').map((l) => l.trim());
    const hasSitemap = lines.some((l) => /^sitemap:\s*https:\/\/lily\.coach\/sitemap\.xml$/i.test(l));
    let agentAll = false;
    let blocksAll = false;
    for (const l of lines) {
      if (/^user-agent:/i.test(l)) agentAll = /^user-agent:\s*\*$/i.test(l);
      else if (agentAll && /^disallow:\s*\/\s*$/i.test(l)) blocksAll = true;
    }
    if (!hasSitemap) fail('/robots.txt', 'нет строки Sitemap: https://lily.coach/sitemap.xml');
    else if (blocksAll) fail('/robots.txt', 'Disallow: / для всех роботов');
    else ok('/robots.txt');
  }

  // Карта сайта
  const sitemap = await get(`${origin}/sitemap.xml`);
  let locs = [];
  if (sitemap.status !== 200) fail('/sitemap.xml', `ответ ${sitemap.status}`);
  else {
    locs = [...sitemap.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => decode(m[1].trim()));
    const foreign = locs.filter((l) => !l.startsWith('https://lily.coach/'));
    if (!locs.length) fail('/sitemap.xml', 'нет ни одного адреса');
    else if (foreign.length) fail('/sitemap.xml', `чужие адреса: ${foreign.slice(0, 3).join(', ')}`);
    else ok(`/sitemap.xml: ${locs.length} адресов`);
    const dupes = locs.filter((l, i) => locs.indexOf(l) !== i);
    if (dupes.length) fail('/sitemap.xml', `повторы: ${[...new Set(dupes)].slice(0, 3).join(', ')}`);
  }

  console.log('\nСтраницы из карты сайта');
  await pool(locs, checkPage);

  console.log('\nЗакрытые от поиска страницы');
  for (const path of ['/account/', '/login/', '/admin/', '/checkout/success/', '/gift/certificate/?t=x', '/en/account/', '/en/login/']) {
    try {
      const res = await get(origin + path);
      if (res.status === 404) ok(`${path}  404`);
      else if (res.status === 200 && noindexOf(res)) ok(`${path}  noindex`);
      else if (res.status >= 300 && res.status < 400) info(`${path}  перенаправление ${res.status} → ${res.headers.get('location')}`);
      else fail(path, `ответ ${res.status} без noindex`);
    } catch (err) {
      fail(path, `нет ответа (${err.message})`);
    }
  }

  console.log('\nАдреса вокруг');
  try {
    const res = await get(`${PAGES_DEV}/programs/`);
    const loc = res.headers.get('location') || '';
    if (res.status === 301 && loc.startsWith('https://lily.coach/programs/')) ok(`pages.dev/programs/ → ${loc}`);
    else fail('pages.dev/programs/', `ответ ${res.status}${loc ? ' → ' + loc : ''}, ожидался 301 на lily.coach`);
  } catch (err) {
    fail('pages.dev', `нет ответа (${err.message})`);
  }
  for (const [path, want] of [['/llms.txt', 200], ['/net-takoy-stranicy-xyz/', 404], ['/en/net-takoy-stranicy-xyz/', 404]]) {
    try {
      const res = await get(origin + path);
      if (res.status === want) ok(`${path}  ${res.status}`);
      else fail(path, `ответ ${res.status}, ожидался ${want}`);
    } catch (err) {
      fail(path, `нет ответа (${err.message})`);
    }
  }
  if (origin.startsWith('https://')) {
    const host = new URL(origin).host;
    try {
      const res = await get(`http://${host}/`);
      const loc = res.headers.get('location') || '';
      if (res.status >= 300 && res.status < 400 && loc.startsWith('https://')) ok(`http://${host}/ → ${loc}`);
      else fail(`http://${host}/`, `ответ ${res.status}, ожидалось перенаправление на https`);
    } catch (err) {
      fail(`http://${host}/`, `нет ответа (${err.message})`);
    }
    try {
      const res = await get(`https://www.${host}/`);
      info(`https://www.${host}/  ответ ${res.status}${res.headers.get('location') ? ' → ' + res.headers.get('location') : ''}`);
    } catch (err) {
      info(`https://www.${host}/  нет ответа (${err.cause?.code || err.message})`);
    }
  }

  console.log(failed ? `\nОшибок: ${failed}` : '\nВсё в порядке');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
