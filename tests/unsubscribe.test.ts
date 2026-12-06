// Отписка от писем-цепочек (этап B1 плана docs/PLAN-DEC-2026.md): страница /unsubscribe/ (EN /en/unsubscribe/)
// и POST /api/unsubscribe (форма страницы и отписка в один клик из почтовой программы, RFC 8058).
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { onRequest as pageRu } from '../functions/unsubscribe/index';
import { onRequest as pageEn } from '../functions/en/unsubscribe/index';
import { onRequestPost as unsubscribeApi, UNSUBSCRIBE_PER_IP_HOUR } from '../functions/api/unsubscribe';
import { onRequest as apiMiddleware } from '../functions/api/_middleware';
import { unsubscribe, unsubscribeUrl } from '../server/email-chains';
import type { Env } from '../server/env';
import { call, freshEmail, freshIp } from './helpers';

const E = env as unknown as Env;
const SITE = 'https://cabinet.lily-smart-fitness.pages.dev';

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM rate_limits').run();
});

async function subscriber(locale: 'ru' | 'en' = 'ru') {
  const id = crypto.randomUUID();
  const email = freshEmail('anna');
  await env.DB.prepare("INSERT INTO users (id, email, locale, marketing_consent, consent_at, consent_source, created_at) VALUES (?, ?, ?, 1, 100, 'free', 0)")
    .bind(id, email, locale)
    .run();
  const url = new URL(await unsubscribeUrl(E, SITE, { id, locale }));
  return { id, email, url, u: url.searchParams.get('u')!, t: url.searchParams.get('t')! };
}

async function state(id: string) {
  return env.DB.prepare('SELECT marketing_consent, unsubscribed_at FROM users WHERE id = ?').bind(id).first<{
    marketing_consent: number;
    unsubscribed_at: number | null;
  }>();
}

/** POST на /api/... через общий middleware /api, как на сайте: проверка Origin, затем обработчик. */
async function apiPost(path: string, body: string, headers: Record<string, string> = {}, ip = freshIp()): Promise<Response> {
  const request = new Request(`${SITE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': ip, ...headers },
    body,
  });
  const ctx: any = { request, env: E, params: {}, data: {}, functionPath: '', waitUntil() {}, passThroughOnException() {} };
  ctx.next = async () => unsubscribeApi({ ...ctx });
  return apiMiddleware(ctx);
}

function form(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString();
}

describe('страница /unsubscribe/', () => {
  it('GET с верной подписью показывает кнопку и базу не меняет', async () => {
    const s = await subscriber();
    const res = await call(pageRu, { path: `/unsubscribe/${s.url.search}` });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<form method="post" action="/api/unsubscribe"');
    expect(html).toContain(`<input type="hidden" name="u" value="${s.u}">`);
    expect(html).toContain(`<input type="hidden" name="t" value="${s.t}">`);
    expect(html).toContain('<input type="hidden" name="lang" value="ru">');
    expect(html).toMatch(/<button type="submit" class="btn-primary">Отписаться<\/button>/);
    // Почта со звёздочками, целиком её на странице нет
    expect(html).toContain(`a***@${s.email.split('@')[1]}`);
    expect(html).not.toContain(s.email);
    expect(await state(s.id)).toEqual({ marketing_consent: 1, unsubscribed_at: null });
  });

  it('английская страница на английском и с языком в форме', async () => {
    const s = await subscriber('en');
    expect(s.url.pathname).toBe('/en/unsubscribe/');
    const res = await call(pageEn, { path: `/en/unsubscribe/${s.url.search}` });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<input type="hidden" name="lang" value="en">');
    expect(html).toContain('>Unsubscribe</button>');
  });

  it('?done=1: готово, код входа и письмо о покупке приходить будут', async () => {
    const res = await call(pageRu, { path: '/unsubscribe/?done=1' });
    expect(res.status).toBe(200);
    const html = (await res.text()).replace(/ /g, ' ');
    expect(html).toContain('Готово');
    expect(html).toContain('Код входа и письмо о покупке приходить будут');
    expect(html).not.toContain('<form method="post"');
  });

  it('страница отдаёт noindex, без кеша и без передачи адреса дальше', async () => {
    const s = await subscriber();
    for (const path of [`/unsubscribe/${s.url.search}`, '/unsubscribe/?done=1', '/unsubscribe/?u=x&t=y']) {
      const res = await call(pageRu, { path });
      expect(res.headers.get('x-robots-tag'), path).toBe('noindex, nofollow');
      expect(res.headers.get('cache-control'), path).toBe('no-store');
      expect(res.headers.get('referrer-policy'), path).toBe('no-referrer');
      expect(res.headers.get('content-security-policy'), path).toContain("form-action 'self'");
      expect(await res.text(), path).toContain('<meta name="robots" content="noindex, nofollow">');
    }
  });

  it('не GET: 405; адрес без косой черты: 301 с теми же параметрами', async () => {
    expect((await call(pageRu, { path: '/unsubscribe/', method: 'POST', body: {} })).status).toBe(405);
    const res = await call(pageRu, { path: '/unsubscribe?u=a&t=b' });
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/unsubscribe/?u=a&t=b');
  });
});

describe('POST /api/unsubscribe', () => {
  it('POST формы отписывает и отвечает 303', async () => {
    const s = await subscriber();
    const res = await apiPost('/api/unsubscribe', form({ u: s.u, t: s.t, lang: 'ru' }), { origin: SITE });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/unsubscribe/?done=1');
    const after = await state(s.id);
    expect(after!.marketing_consent).toBe(0);
    expect(after!.unsubscribed_at).toBeGreaterThan(0);

    const en = await subscriber('en');
    const resEn = await apiPost('/api/unsubscribe', form({ u: en.u, t: en.t, lang: 'en' }), { origin: SITE });
    expect(resEn.headers.get('location')).toBe('/en/unsubscribe/?done=1');
  });

  it('POST без Origin с параметрами в адресе отписывает и отвечает 200', async () => {
    const s = await subscriber();
    // Так приходит отписка в один клик от почтовых служб (RFC 8058): тело List-Unsubscribe=One-Click, без Origin
    const res = await apiPost(`/api/unsubscribe?u=${s.u}&t=${s.t}`, 'List-Unsubscribe=One-Click');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const first = await state(s.id);
    expect(first!.marketing_consent).toBe(0);
    expect(first!.unsubscribed_at).toBeGreaterThan(0);

    // Повтор ничего не ломает
    await env.DB.prepare('UPDATE users SET unsubscribed_at = 123 WHERE id = ?').bind(s.id).run();
    const again = await apiPost(`/api/unsubscribe?u=${s.u}&t=${s.t}`, 'List-Unsubscribe=One-Click');
    expect(again.status).toBe(200);
    expect(await state(s.id)).toEqual({ marketing_consent: 0, unsubscribed_at: 123 });
  });

  it('форма со страницы с Origin: null отписывает (страница без передачи адреса, браузер шлёт null)', async () => {
    // Страница /unsubscribe/ идёт с referrer-policy: no-referrer (ключ в адресе не уходит дальше),
    // при такой политике браузер ставит у POST формы Origin: null. Нашлось в браузере 06.12.2026: было 403.
    const s = await subscriber();
    const res = await apiPost('/api/unsubscribe', form({ u: s.u, t: s.t, lang: 'ru' }), { origin: 'null' });
    expect(res.status).toBe(303);
    expect((await state(s.id))!.marketing_consent).toBe(0);
  });

  it('Origin: null пропускается только для отписки, остальные адреса API его не принимают', async () => {
    const request = new Request(`${SITE}/api/leads`, { method: 'POST', headers: { origin: 'null', 'content-type': 'application/json' }, body: '{}' });
    const ctx: any = { request, env: E, params: {}, data: {}, functionPath: '', waitUntil() {}, passThroughOnException() {} };
    ctx.next = async () => new Response('reached handler');
    const res = await apiMiddleware(ctx);
    expect(res.status).toBe(403);
  });

  it('с чужого сайта форма не проходит (общая проверка Origin)', async () => {
    const s = await subscriber();
    const res = await apiPost('/api/unsubscribe', form({ u: s.u, t: s.t }), { origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(await state(s.id)).toEqual({ marketing_consent: 1, unsubscribed_at: null });
  });

  it('неверная подпись: 404 страница, 400 API, база не тронута', async () => {
    const s = await subscriber();
    const other = await subscriber();
    const bad = [
      `?u=${s.u}&t=${'0'.repeat(32)}`,
      `?u=${s.u}&t=${other.t}`,
      `?u=${s.u}`,
      `?t=${s.t}`,
      '',
    ];
    for (const q of bad) {
      const page = await call(pageRu, { path: `/unsubscribe/${q}` });
      expect(page.status, q).toBe(404);
      const html = await page.text();
      expect(html, q).toContain('https://t.me/LilyLesik');
      expect(html, q).not.toContain('<form method="post"');
      const api = await apiPost(`/api/unsubscribe${q}`, 'List-Unsubscribe=One-Click');
      expect(api.status, q).toBe(400);
      expect(await api.json()).toEqual({ error: 'invalid_link' });
    }
    expect(await state(s.id)).toEqual({ marketing_consent: 1, unsubscribed_at: null });
    expect(await unsubscribe(E, s.id, other.t)).toBe(false);
    expect(await unsubscribe(E, s.id, s.t.toUpperCase())).toBe(false);
    expect(await state(s.id)).toEqual({ marketing_consent: 1, unsubscribed_at: null });
  });

  it(`с одного адреса не больше ${UNSUBSCRIBE_PER_IP_HOUR} запросов в час`, async () => {
    const s = await subscriber();
    const ip = freshIp();
    for (let i = 0; i < UNSUBSCRIBE_PER_IP_HOUR; i++) {
      expect((await apiPost(`/api/unsubscribe?u=${s.u}&t=${s.t}`, '', {}, ip)).status).toBe(200);
    }
    const res = await apiPost(`/api/unsubscribe?u=${s.u}&t=${s.t}`, '', {}, ip);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'limit' });
  });
});
