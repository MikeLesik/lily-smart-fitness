import { checkUnsubscribe } from '../email-chains';
import { PAGE_SECURITY_HEADERS } from '../security-headers';
import { esc } from './html';
import { SITE, STRINGS, fmt, telegramLink, type Lang } from './i18n';
import { renderDocument } from './layout';
import type { PagesEnv } from './handlers';

/**
 * Страница отписки от писем-цепочек: /unsubscribe/?u=<id>&t=<подпись> (EN /en/unsubscribe/), ссылка из подвала письма.
 * По GET только показывает почту со звёздочками и кнопку: обычная форма POST на /api/unsubscribe, без скрипта
 * (почтовые сканеры открывают ссылки из писем, и отписать человека они не должны). Базу меняет только POST.
 * ?done=1: «Готово». Подпись не подошла: 404 и ссылка на Telegram.
 * Не индексируется, не кешируется, адрес с подписью дальше не передаётся.
 */

export type UnsubscribeView = { kind: 'confirm'; email: string; u: string; t: string } | { kind: 'done' } | { kind: 'invalid' };

/** a***@gmail.com */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at < 1) return '***';
  return `${email[0]}***${email.slice(at)}`;
}

export function renderUnsubscribePage(lang: Lang, view: UnsubscribeView): string {
  const t = STRINGS[lang];
  const prefix = t.prefix;
  let body: string;
  if (view.kind === 'confirm') {
    body =
      `<section class="prg-intro" aria-labelledby="unsub-title">` +
      `<h1 class="prg-title" id="unsub-title">${esc(t.unsubTitle)}</h1>` +
      `<p class="prg-lead">${esc(fmt(t.unsubText, { email: maskEmail(view.email) }))}</p>` +
      `<form method="post" action="/api/unsubscribe">` +
      `<input type="hidden" name="u" value="${esc(view.u)}">` +
      `<input type="hidden" name="t" value="${esc(view.t)}">` +
      `<input type="hidden" name="lang" value="${lang}">` +
      `<button type="submit" class="btn-primary">${esc(t.unsubButton)}</button>` +
      `</form>` +
      `<p class="prg-pay-note">${esc(t.unsubNotYou)}</p>` +
      `<p class="prg-pay-note">${esc(t.unsubNote)}</p>` +
      `</section>`;
  } else if (view.kind === 'done') {
    body =
      `<section class="prg-intro" aria-labelledby="unsub-title">` +
      `<h1 class="prg-title" id="unsub-title">${esc(t.unsubDoneTitle)}</h1>` +
      `<p class="prg-lead">${esc(t.unsubDoneText)}</p>` +
      `<p class="prg-pay-note"><a href="${prefix}/">${esc(t.unsubHome)}</a></p>` +
      `</section>`;
  } else {
    body =
      `<section class="prg-intro" aria-labelledby="unsub-title">` +
      `<h1 class="prg-title" id="unsub-title">${esc(t.unsubBadTitle)}</h1>` +
      `<p class="prg-lead">${esc(t.unsubBadText)}</p>` +
      `<p class="prg-pay-note"><a href="${esc(telegramLink(t.unsubTelegramText))}" target="_blank" rel="noopener">${esc(t.unsubBadLink)}</a></p>` +
      `</section>`;
  }
  return renderDocument({
    lang,
    title: t.unsubDocTitle,
    description: t.unsubDescription,
    path: '/unsubscribe/',
    ogType: 'website',
    image: { url: `${SITE}/assets/images/og-image.jpg`, width: 1200, height: 630, alt: t.unsubTitle },
    head: '<meta name="robots" content="noindex, nofollow">',
    structuredData: { '@context': 'https://schema.org', '@type': 'WebPage', name: t.unsubTitle },
    current: 'other',
    body,
    // Пары на другом языке нет: переключатель языка ведёт на главную
    ruOnly: true,
    telegramText: t.unsubTelegramText,
  });
}

function page(request: Request, html: string, lang: Lang, status: number): Response {
  return new Response(request.method === 'HEAD' ? null : html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-language': lang,
      'cache-control': 'no-store',
      ...PAGE_SECURITY_HEADERS,
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex, nofollow',
    },
  });
}

/** /unsubscribe/ и /en/unsubscribe/. */
export function unsubscribePage(lang: Lang): PagesFunction<PagesEnv> {
  return async ({ request, env }) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
    }
    const url = new URL(request.url);
    const base = `${STRINGS[lang].prefix}/unsubscribe/`;
    if (url.pathname !== base) {
      return new Response(null, { status: 301, headers: { location: base + url.search, 'cache-control': 'no-store' } });
    }
    if (url.searchParams.get('done') === '1') return page(request, renderUnsubscribePage(lang, { kind: 'done' }), lang, 200);

    const u = url.searchParams.get('u') ?? '';
    const t = url.searchParams.get('t') ?? '';
    const user = (await checkUnsubscribe(env, u, t))
      ? await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(u).first<{ email: string }>()
      : null;
    if (!user) return page(request, renderUnsubscribePage(lang, { kind: 'invalid' }), lang, 404);
    return page(request, renderUnsubscribePage(lang, { kind: 'confirm', email: user.email, u, t }), lang, 200);
  };
}
