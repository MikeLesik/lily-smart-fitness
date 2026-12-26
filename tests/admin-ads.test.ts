// Раздел «Реклама» в админке (26.12.2026): functions/api/admin/ads.ts и server/meta-ads.ts.
// Расход, показы и клики по кампаниям читаются из Meta Marketing API (только GET, ключ в заголовке), рядом цифры сайта:
// заявки, начатые оплаты и покупки людей, пришедших с меткой utm_source=meta_ads. Meta в тестах подменена.
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as ads } from '../functions/api/admin/ads';
import type { Env } from '../server/env';
import { call, freshEmail, loginAs } from './helpers';

const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
const admin = () => loginAs('boss@example.com');

interface MetaCall {
  path: string;
  params: URLSearchParams;
  auth: string | null;
  url: string;
}

let calls: MetaCall[] = [];
let restore: (() => void) | null = null;
let tokenCounter = 0;
/** Свой ключ на каждый тест: ответ Meta сайт помнит несколько минут по ключу и периоду. */
const token = () => `test-token-${Date.now()}-${++tokenCounter}`;

const INSIGHTS = {
  data: [
    {
      campaign_id: '111',
      campaign_name: 'Заявки: бесплатная тренировка',
      spend: '4.71',
      impressions: '1520',
      inline_link_clicks: '37',
      account_currency: 'EUR',
      actions: [
        { action_type: 'link_click', value: '37' },
        { action_type: 'lead', value: '2' },
        { action_type: 'offsite_conversion.fb_pixel_lead', value: '2' },
      ],
    },
    { campaign_id: '222', campaign_name: 'Свои: продажа', spend: '2.89', impressions: '2449', inline_link_clicks: '11', account_currency: 'EUR' },
  ],
};
const CAMPAIGNS = {
  data: [
    { id: '111', name: 'Заявки: бесплатная тренировка', effective_status: 'ACTIVE' },
    { id: '222', name: 'Свои: продажа', effective_status: 'ACTIVE' },
    { id: '333', name: 'Покупки', effective_status: 'PAUSED' },
  ],
};
const ADS = {
  data: [
    { campaign_id: '111', creative: { asset_feed_spec: { link_urls: [{ website_url: 'https://lily.coach/free/glutes/?utm_source=meta_ads&utm_medium=paid&utm_campaign=glutes_lead_1_feed&utm_content=free_v1' }] } } },
    { campaign_id: '111', creative: { url_tags: 'utm_source=meta_ads&utm_campaign=glutes_lead_1_reels' } },
    { campaign_id: '222', creative: { object_story_spec: { video_data: { call_to_action: { value: { link: 'https://lily.coach/programs/glutes/?utm_source=meta_ads&utm_campaign=glutes_warm_1' } } } } } },
  ],
};

function mockMeta(routes: Record<string, unknown | (() => Response)> = {}) {
  const table: Record<string, unknown | (() => Response)> = {
    '/me/adaccounts': { data: [{ account_id: '900', name: 'Lily', currency: 'EUR', amount_spent: '3211' }] },
    '/act_900': { name: 'Lily', currency: 'EUR' },
    '/act_900/insights': INSIGHTS,
    '/act_900/campaigns': CAMPAIGNS,
    '/act_900/ads': ADS,
    ...routes,
  };
  const original = globalThis.fetch;
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init);
    const url = new URL(req.url);
    if (url.hostname !== 'graph.facebook.com') return original(input as RequestInfo, init);
    const path = url.pathname.replace(/^\/v[\d.]+/, '');
    calls.push({ path, params: url.searchParams, auth: req.headers.get('authorization'), url: req.url });
    expect(req.method).toBe('GET');
    const answer = table[path];
    if (typeof answer === 'function') return (answer as () => Response)();
    if (!answer) return new Response(JSON.stringify({ error: { message: 'Unknown path', code: 100 } }), { status: 400 });
    return new Response(JSON.stringify(answer), { status: 200 });
  });
  restore = () => spy.mockRestore();
}

beforeEach(async () => {
  calls = [];
  for (const table of ['checkout_starts', 'entitlements', 'gifts', 'orders', 'sessions', 'users']) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
});

afterEach(() => {
  restore?.();
  restore = null;
});

/** Человек с рекламы: метка первого касания, при желании заявка (право на бесплатный урок), начатая оплата и покупка. */
async function fromAds(campaign: string, opts: { lead?: boolean; checkout?: boolean; paid?: number; source?: string; ago?: number; test?: boolean } = {}) {
  const u = await loginAs(freshEmail('ad'));
  const at = now() - (opts.ago ?? 3600);
  await env.DB.prepare('UPDATE users SET utm_source = ?1, utm_campaign = ?2, created_at = ?3, is_test = ?4 WHERE id = ?5')
    .bind(opts.source ?? 'meta_ads', campaign, at, opts.test ? 1 : 0, u.userId)
    .run();
  if (opts.lead) {
    await env.DB.prepare("INSERT INTO entitlements (id, user_id, scope, source, status, created_at) VALUES (?, ?, 'free', 'free', 'active', ?)").bind(crypto.randomUUID(), u.userId, at).run();
  }
  if (opts.checkout) await env.DB.prepare('INSERT INTO checkout_starts (user_id, scope, created_at) VALUES (?, ?, ?)').bind(u.userId, 'yagodicy', at).run();
  if (opts.paid) {
    await env.DB.prepare(
      `INSERT INTO orders (id, user_id, email, stripe_session_id, amount, currency, items, status, utm, created_at)
       VALUES (?, ?, ?, ?, ?, 'eur', '["yagodicy"]', 'paid', ?, ?)`,
    )
      .bind(crypto.randomUUID(), u.userId, u.email, 'cs_test_' + crypto.randomUUID(), opts.paid, JSON.stringify({ utm_source: 'meta_ads', utm_campaign: campaign }), at)
      .run();
  }
  return u;
}

interface Report {
  configured: boolean;
  error?: string;
  detail?: string;
  days: number;
  account?: { name: string; currency: string };
  totals: { spend: number; impressions: number; clicks: number; leads: number; checkouts: number; purchases: number; revenue: number };
  campaigns: {
    id: string;
    name: string;
    status: string;
    spend: number;
    impressions: number;
    clicks: number;
    metaLeads: number;
    metaPurchases: number;
    site: { leads: number; checkouts: number; purchases: number; revenue: number };
  }[];
  other: { utm: string; leads: number; checkouts: number; purchases: number; revenue: number }[];
}

async function read(cookie: string, extra: Partial<Env> = {}, path = '/api/admin/ads?days=7'): Promise<Report> {
  const res = await call(ads, { cookie, path, env: extra });
  expect(res.status).toBe(200);
  return (await res.json()) as Report;
}

describe('GET /api/admin/ads', () => {
  it('гостю 401, не админу 403', async () => {
    expect((await call(ads)).status).toBe(401);
    const { cookie } = await loginAs();
    expect((await call(ads, { cookie })).status).toBe(403);
  });

  it('без ключа Meta: кампаний нет, цифры сайта есть, в Meta запросов нет', async () => {
    mockMeta();
    const { cookie } = await admin();
    await fromAds('glutes_lead_1_feed', { lead: true });
    const r = await read(cookie);
    expect(r.configured).toBe(false);
    expect(r.campaigns).toEqual([]);
    expect(r.totals).toMatchObject({ spend: 0, leads: 1 });
    expect(r.other).toEqual([{ utm: 'glutes_lead_1_feed', leads: 1, checkouts: 0, purchases: 0, revenue: 0 }]);
    expect(calls).toHaveLength(0);
  });

  it('с ключом: расход, показы и клики по кампаниям, рядом цифры сайта по меткам из объявлений', async () => {
    mockMeta();
    const { cookie } = await admin();
    await fromAds('glutes_lead_1_feed', { lead: true });
    await fromAds('glutes_lead_1_reels', { lead: true, checkout: true });
    await fromAds('glutes_warm_1', { checkout: true, paid: 6900 });
    await fromAds('glutes_old_test', { lead: true });
    await fromAds('glutes_lead_1_feed', { lead: true, source: 'instagram' });

    const r = await read(cookie, { META_ADS_TOKEN: token() });
    expect(r.configured).toBe(true);
    expect(r.error).toBeUndefined();
    expect(r.account).toEqual({ name: 'Lily', currency: 'EUR' });
    expect(r.campaigns.map((c) => c.id)).toEqual(['111', '222']);
    expect(r.campaigns[0]).toEqual({
      id: '111',
      name: 'Заявки: бесплатная тренировка',
      status: 'ACTIVE',
      spend: 471,
      impressions: 1520,
      clicks: 37,
      metaLeads: 2,
      metaPurchases: 0,
      site: { leads: 2, checkouts: 1, purchases: 0, revenue: 0 },
    });
    expect(r.campaigns[1]).toMatchObject({ id: '222', spend: 289, clicks: 11, metaLeads: 0, site: { leads: 0, checkouts: 1, purchases: 1, revenue: 6900 } });
    // Метка, которой нет ни в одном объявлении, идёт отдельной строкой; человек с другим источником не считается
    expect(r.other).toEqual([{ utm: 'glutes_old_test', leads: 1, checkouts: 0, purchases: 0, revenue: 0 }]);
    expect(r.totals).toEqual({ spend: 760, impressions: 3969, clicks: 48, leads: 3, checkouts: 2, purchases: 1, revenue: 6900 });
  });

  it('ключ уходит только в заголовке, запросы только на чтение, период передан датами', async () => {
    mockMeta();
    const { cookie } = await admin();
    const t = token();
    await read(cookie, { META_ADS_TOKEN: t });
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.auth).toBe('Bearer ' + t);
      expect(c.url).not.toContain(t);
    }
    const insights = calls.find((c) => c.path === '/act_900/insights')!;
    expect(insights.params.get('level')).toBe('campaign');
    const range = JSON.parse(insights.params.get('time_range')!) as { since: string; until: string };
    expect(range.since).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((Date.parse(range.until) - Date.parse(range.since)) / 86400000).toBe(6);
  });

  it('номер кабинета из настройки: кабинет не ищется, подходит и «act_900», и «900»', async () => {
    mockMeta();
    const { cookie } = await admin();
    await read(cookie, { META_ADS_TOKEN: token(), META_AD_ACCOUNT: '900' });
    expect(calls.map((c) => c.path)).not.toContain('/me/adaccounts');
    expect(calls.map((c) => c.path)).toContain('/act_900/insights');
    calls = [];
    await read(cookie, { META_ADS_TOKEN: token(), META_AD_ACCOUNT: 'act_900' });
    expect(calls.map((c) => c.path)).toContain('/act_900/insights');
  });

  it('у ключа несколько кабинетов, а номер не задан: чужой кабинет не читается, сайт просит записать номер', async () => {
    mockMeta({
      '/me/adaccounts': { data: [{ account_id: '5', name: 'Чужой', currency: 'EUR', amount_spent: '17108' }, { account_id: '900', name: 'Lily', currency: 'EUR', amount_spent: '2451' }] },
    });
    const { cookie } = await admin();
    await fromAds('glutes_lead_1_feed', { lead: true });
    const r = await read(cookie, { META_ADS_TOKEN: token() });
    expect(r.configured).toBe(true);
    expect(r.error).toBe('account');
    expect(r.account).toBeUndefined();
    expect(r.campaigns).toEqual([]);
    expect(r.totals.leads).toBe(1);
    // Ни отчёт, ни кампании, ни объявления ни одного из кабинетов не запрошены
    expect(calls.map((c) => c.path)).toEqual(['/me/adaccounts']);
  });

  it('Meta ответила ошибкой: строка об этом без ключа, цифры сайта на месте', async () => {
    const t = token();
    mockMeta({ '/act_900/insights': () => new Response(JSON.stringify({ error: { message: `Error validating access token ${t}: session expired`, code: 190 } }), { status: 400 }) });
    const { cookie } = await admin();
    await fromAds('glutes_lead_1_feed', { lead: true });
    const r = await read(cookie, { META_ADS_TOKEN: t });
    expect(r.configured).toBe(true);
    expect(r.error).toBe('meta');
    expect(r.detail).toContain('190');
    expect(r.detail).not.toContain(t);
    expect(r.campaigns).toEqual([]);
    expect(r.totals.leads).toBe(1);
  });

  it('тестовые учётки и люди раньше периода в цифры сайта не идут', async () => {
    mockMeta();
    const { cookie } = await admin();
    await fromAds('glutes_lead_1_feed', { lead: true, test: true });
    await fromAds('glutes_lead_1_feed', { lead: true, ago: 10 * DAY });
    const week = await read(cookie, { META_ADS_TOKEN: token() });
    expect(week.totals.leads).toBe(0);
    const month = await read(cookie, { META_ADS_TOKEN: token() }, '/api/admin/ads?days=30');
    expect(month.days).toBe(30);
    expect(month.totals.leads).toBe(1);
  });

  it('повторный запрос за тот же период в течение нескольких минут Meta не дёргает', async () => {
    mockMeta();
    const { cookie } = await admin();
    const t = token();
    await read(cookie, { META_ADS_TOKEN: t });
    const first = calls.length;
    await read(cookie, { META_ADS_TOKEN: t });
    expect(calls.length).toBe(first);
  });
});
