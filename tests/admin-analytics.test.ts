// Раздел «Аналитика» в админке: functions/api/admin/analytics.ts и server/posthog-query.ts (с 05.12.2026).
// PostHog подменён: проверяем, что уходит в него (ключ, проект, запросы) и как ответ раскладывается для админки.
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as analytics, funnelQuery, madridDate, shiftDate, NOT_PEOPLE, META_REFERRER, FB_APP, VISITORS_SINCE } from '../functions/api/admin/analytics';
import { resetPosthogCache } from '../server/posthog-query';
import { call, freshEmail, loginAs } from './helpers';

const KEY = { POSTHOG_API_KEY: 'phx_test_reading_key_000000000000', POSTHOG_KEY: 'phc_site_key' };

interface Body {
  configured: boolean;
  error?: string;
  days: number;
  from: string;
  sales: { count: number; sum: number };
  daily: { day: string; visitors: number | null; sales: number; sum: number }[];
  visitorsSince: string;
  visitors?: { total: number; previous: number | null };
  funnel?: { visitors: number; program: number; preview: number; buy: number; checkout: number; bought: number };
  sources?: { source: string; visitors: number; program: number; preview: number; buy: number; checkout: number; bought: number }[];
  countries?: { country: string; visitors: number; program: number; preview: number; buy: number; checkout: number; bought: number }[];
  chat?: { opens: number; people: number; messages: number; leads: number };
}

interface Sent {
  path: string;
  auth: string | null;
  json: any;
}

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
  vi.useRealTimers();
});

/** Сдвиг «сейчас» (только Date): посетители считаются с VISITORS_SINCE, поэтому проверки периода идут на заданной дате. */
function at(iso: string): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
}
beforeEach(() => resetPosthogCache());

/** Подменяет eu.posthog.com: список проектов и ответы на запросы по их имени. fail: код ответа на запросы. */
function mockPosthog(fail = 0): Sent[] {
  const sent: Sent[] = [];
  const original = globalThis.fetch;
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init);
    const url = new URL(req.url);
    if (url.hostname !== 'eu.posthog.com') return original(input as RequestInfo, init);
    const raw = req.method === 'POST' ? await req.text() : '';
    const json = raw ? JSON.parse(raw) : null;
    sent.push({ path: url.pathname, auth: req.headers.get('authorization'), json });
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (url.pathname === '/api/projects/') {
      return reply({ results: [{ id: 999, api_token: 'phc_other' }, { id: 4242, api_token: 'phc_site_key' }] });
    }
    if (fail) return reply({ detail: 'boom' }, fail);
    const name: string = json?.name ?? '';
    if (name.includes('funnel')) {
      return reply({
        results: [
          ['instagram', 30, 12, 6, 5, 3, 1],
          ['direct', 15, 5, 1, 2, 1, 0],
          ['google', 5, 2, 0, 0, 0, 0],
        ],
      });
    }
    if (name.includes('countries')) {
      return reply({
        results: [
          ['ES', 28, 11, 4, 4, 2, 1],
          ['DE', 14, 6, 3, 3, 2, 0],
          ['', 6, 2, 0, 0, 0, 0],
          ['not a code', 2, 0, 0, 0, 0, 0],
        ],
      });
    }
    if (name.includes('by day')) return reply({ results: [[madridDate(Math.floor(Date.now() / 1000)), 17]] });
    return reply({ results: [[40, 9, 7, 12, 2]] });
  });
  restore = () => spy.mockRestore();
  return sent;
}

async function read(cookie: string, days?: number, extra: Record<string, string> = KEY): Promise<Body> {
  const res = await call(analytics, { cookie, path: '/api/admin/analytics' + (days ? `?days=${days}` : ''), env: extra });
  expect(res.status).toBe(200);
  return (await res.json()) as Body;
}

describe('GET /api/admin/analytics', () => {
  it('гостю 401, не админу 403', async () => {
    expect((await call(analytics, { path: '/api/admin/analytics' })).status).toBe(401);
    const { cookie } = await loginAs();
    expect((await call(analytics, { cookie, path: '/api/admin/analytics' })).status).toBe(403);
  });

  it('без ключа PostHog: только продажи по дням из базы, последний день сегодня', async () => {
    const { cookie } = await loginAs('boss@example.com');
    const before = await read(cookie, 7, {});
    const buyer = await loginAs(freshEmail('buyer'));
    await env.DB.prepare(
      `INSERT INTO orders (id, user_id, email, stripe_session_id, amount, currency, items, status, created_at)
       VALUES (?, ?, ?, ?, 6900, 'eur', '["glutes"]', 'paid', ?)`,
    )
      .bind(crypto.randomUUID(), buyer.userId, buyer.email, 'cs_test_' + crypto.randomUUID(), Math.floor(Date.now() / 1000) - 5)
      .run();
    const after = await read(cookie, 7, {});

    expect(after.configured).toBe(false);
    expect(after.funnel).toBeUndefined();
    expect(after.days).toBe(7);
    expect(after.daily).toHaveLength(7);
    const today = madridDate(Math.floor(Date.now() / 1000));
    expect(after.daily[6].day).toBe(today);
    expect(after.from).toBe(shiftDate(today, -6));
    expect(after.daily.every((d) => d.visitors === null)).toBe(true);
    expect(after.daily[6].sales - before.daily[6].sales).toBe(1);
    expect(after.daily[6].sum - before.daily[6].sum).toBe(6900);
    expect(after.sales.count - before.sales.count).toBe(1);
  });

  it('с ключом: проект по публичному ключу сайта, воронка и источники, посетители по дням, чат', async () => {
    at('2027-03-15T12:00:00Z');
    const sent = mockPosthog();
    const { cookie } = await loginAs('boss@example.com');
    const body = await read(cookie, 30);

    expect(body.configured).toBe(true);
    expect(body.error).toBeUndefined();
    expect(body.daily).toHaveLength(30);
    // Ключ уходит заголовком, проект найден по POSTHOG_KEY среди проектов ключа
    expect(sent[0]).toMatchObject({ path: '/api/projects/', auth: 'Bearer phx_test_reading_key_000000000000' });
    const queries = sent.filter((s) => s.path === '/api/projects/4242/query/');
    expect(queries).toHaveLength(4);
    expect(queries.every((q) => q.json.query.kind === 'HogQLQuery')).toBe(true);
    // Только боевой сайт и без людей, заходивших админом
    expect(queries.every((q) => q.json.query.query.includes("properties.environment = 'production'"))).toBe(true);
    expect(queries.every((q) => q.json.query.query.includes("toString(properties.internal) = 'true'"))).toBe(true);
    // и без роботов и встроенного браузера Claude
    expect(queries.every((q) => q.json.query.query.includes(`'${NOT_PEOPLE}'`))).toBe(true);
    // и без проверок ссылок Meta: по переходу с facebook.com без приложения Facebook и по отметке сети Meta
    expect(queries.every((q) => q.json.query.query.includes(`'${META_REFERRER}'`) && q.json.query.query.includes(`'${FB_APP}'`))).toBe(true);
    expect(queries.every((q) => q.json.query.query.includes("toString(properties.robot) = 'meta'"))).toBe(true);

    expect(body.funnel).toEqual({ visitors: 50, program: 19, preview: 7, buy: 7, checkout: 4, bought: 1 });
    expect(body.visitors).toEqual({ total: 50, previous: 40 });
    expect(body.sources?.[0]).toEqual({ source: 'instagram', visitors: 30, program: 12, preview: 6, buy: 5, checkout: 3, bought: 1 });
    // Шаг «Нажали Купить»: событие buy_open в запросе
    expect(queries.some((q) => q.json.query.query.includes("event = 'buy_open'"))).toBe(true);
    expect(body.chat).toEqual({ opens: 9, people: 7, messages: 12, leads: 2 });
    // Страны: код из двух букв, всё остальное «не определена» (пустая строка)
    expect(body.countries?.[0]).toEqual({ country: 'ES', visitors: 28, program: 11, preview: 4, buy: 4, checkout: 2, bought: 1 });
    expect(body.countries?.map((c) => c.country)).toEqual(['ES', 'DE', '', '']);
    expect(queries.filter((q) => q.json.query.query.includes('geoip_country_code'))).toHaveLength(1);
    expect(body.daily[29].visitors).toBe(17);
    expect(body.daily[0].visitors).toBe(0);
  });

  it('посетители только с VISITORS_SINCE: раньше дни без числа, сравнения нет, запросы с этой минуты', async () => {
    at('2026-12-05T15:00:00Z');
    const sent = mockPosthog();
    const { cookie } = await loginAs('boss@example.com');
    const body = await read(cookie, 7);

    expect(body.visitorsSince).toBe('2026-12-02');
    expect(VISITORS_SINCE).toBe(Date.UTC(2026, 11, 2, 12, 52) / 1000);
    expect(body.daily.map((d) => d.day)).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
    expect(body.daily.map((d) => d.visitors)).toEqual([null, null, null, 0, 0, 0, 17]);
    expect(body.visitors).toEqual({ total: 50, previous: null });
    const queries = sent.filter((q) => q.path === '/api/projects/4242/query/').map((q) => q.json.query.query as string);
    expect(queries).toHaveLength(4);
    expect(queries.every((q) => q.includes(`timestamp >= fromUnixTimestamp(${VISITORS_SINCE})`))).toBe(true);
  });

  it('период только 7, 30 или 90 дней; номер проекта из настроек без поиска', async () => {
    const sent = mockPosthog();
    const { cookie } = await loginAs('boss@example.com');
    expect((await read(cookie, 12, { ...KEY, POSTHOG_PROJECT_ID: '77' })).days).toBe(7);
    expect((await read(cookie, 90, { ...KEY, POSTHOG_PROJECT_ID: '77' })).daily).toHaveLength(90);
    expect(sent.some((s) => s.path === '/api/projects/')).toBe(false);
    expect(sent.every((s) => s.path === '/api/projects/77/query/')).toBe(true);
  });

  it('PostHog не ответил: продажи остаются, в ответе error', async () => {
    mockPosthog(500);
    const { cookie } = await loginAs('boss@example.com');
    const body = await read(cookie, 7);
    expect(body.configured).toBe(true);
    expect(body.error).toBe('posthog');
    expect(body.funnel).toBeUndefined();
    expect(body.daily).toHaveLength(7);
  });

  it('проверки ссылок Meta: переход с www/m.facebook.com без приложения Facebook; люди из приложений и через l.facebook.com остаются', () => {
    // Те же правила, что в base(): строка браузера сверяется строчными буквами
    const isCheck = (ref: string, ua: string) => new RegExp(META_REFERRER).test(ref) && !new RegExp(FB_APP).test(ua.toLowerCase());
    // Настоящие заходы с lily.coach 28.11–06.12.2026: дата-центры Meta, одна страница, 0 секунд
    const checks: [string, string][] = [
      ['www.facebook.com', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36'],
      ['m.facebook.com', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36'],
      ['m.facebook.com', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'],
      ['m.facebook.com', 'Instagram 457.0.0.34.70 (iPhone18,2; iOS 27_2_1; es_LA; es; scale=3.00; 1320x2868; 1120547232) AppleWebKit/420+'],
    ];
    const people: [string, string][] = [
      ['m.facebook.com', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/500.0.0.0;FBBV/1;FBDV/iPhone16,2;FBMD/iPhone;FBSN/iOS;FBSV/18.7;FBSS/3;FBCR/;FBID/phone;FBLC/ru_RU;FBOP/5]'],
      ['m.facebook.com', 'Mozilla/5.0 (Linux; Android 14; SM-A546B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/156.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/500.0.0.0;]'],
      ['l.facebook.com', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36'],
      ['l.instagram.com', 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/24B15 Instagram 457.1.0.40.70 (iPhone16,2; iOS 27_2_1; ru_RU; ru)'],
      ['notfacebook.com', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36'],
    ];
    for (const [ref, ua] of checks) expect(isCheck(ref, ua), `${ref} ${ua}`).toBe(true);
    for (const [ref, ua] of people) expect(isCheck(ref, ua), `${ref} ${ua}`).toBe(false);
  });

  it('не люди: встроенный браузер Claude и роботы; телефоны и браузер Instagram остаются', () => {
    const re = new RegExp(NOT_PEOPLE);
    const notPeople = [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Claude/7.37095.0 Chrome/156.0.8078.100 Safari/537.36',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/136.0.0.0 Safari/537.36',
      'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)',
      'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/156.0.0.0 Safari/537.36',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 (compatible; meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))',
      'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    ];
    const people = [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/24B15 Instagram 400.0.0.0.0 (iPhone16,2; iOS 27_2_1; ru_RU; ru)',
      'Mozilla/5.0 (Linux; Android 12; LM-K520 Build/SKQ1.211103.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/156.0.0.0 Mobile Safari/537.36 Instagram 400.0.0.0.0 Android',
      'Mozilla/5.0 (Linux; Android 11; CUBOT_X30 Build/RP1A.200720.011) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36',
      'Mozilla/5.0 (Linux; arm_64; Android 17; SM-S731B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.8037.62 YaBrowser/26.10.1 Mobile Safari/537.36',
    ];
    for (const ua of notPeople) expect(re.test(ua.toLowerCase()), ua).toBe(true);
    for (const ua of people) expect(re.test(ua.toLowerCase()), ua).toBe(false);
  });

  it('страна: по первому заходу на страницу, из geoip_country_code, без меток источника', () => {
    const q = funnelQuery(1764370800, 'country');
    expect(q).toContain('fromUnixTimestamp(1764370800)');
    expect(q).toContain('geoip_country_code');
    expect(q).toContain('argMinIf(src, timestamp, event =');
    expect(q).not.toContain('utm_source');
    expect(funnelQuery(1764370800)).not.toContain('geoip_country_code');
  });

  it('источник: метка utm, браузер Instagram, сайт перехода, прямой заход', () => {
    const q = funnelQuery(1764370800);
    expect(q).toContain('fromUnixTimestamp(1764370800)');
    for (const part of ["'instagram'", "'telegram'", "'google'", "'direct'", 'utm_source', '$raw_user_agent', '$referring_domain', "'%stripe.com%'", "'tiktok'"]) {
      expect(q).toContain(part);
    }
  });
});
