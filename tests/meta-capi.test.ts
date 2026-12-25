// События для Meta (Conversions API, server/meta-capi.ts): что уходит, кому и когда не уходит ничего.
// Метку рекламного клика в браузере проверяет tests/ui/analytics.test.ts.
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestPost as events } from '../functions/api/events';
import { onRequestPost as checkout } from '../functions/api/checkout/index';
import { onRequestPost as webhook } from '../functions/api/stripe/webhook';
import { FBC_MAX_AGE_MS, metaConfig, sendMetaEvents, validFbc } from '../server/meta-capi';
import type { Env } from '../server/env';
import { call, freshEmail, loginAs } from './helpers';
import { checkoutSession, stripeEvent, stripeSignature } from './stripe-mock';

afterEach(() => vi.restoreAllMocks());

const PIXEL = '1832385264653661';
const META = { APP_ENV: 'production', META_PIXEL_ID: PIXEL, META_CAPI_TOKEN: 'capi-test-token' };
const PH = { POSTHOG_KEY: 'phc_test', POSTHOG_HOST: 'https://eu.i.posthog.com' };
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) Instagram 400.0';
const CLICK = 'IwY2xjawAbCdEf_123-xyz';
const DAY = 24 * 60 * 60 * 1000;

/** Метка рекламного клика, как её собирает analytics.js: fb.1.<время клика, мс>.<fbclid>. */
const fbc = (ageMs = 60_000, id = CLICK) => `fb.1.${Date.now() - ageMs}.${id}`;

interface MetaCall {
  url: string;
  auth: string | null;
  body: { data: any[]; [k: string]: unknown };
}

/** Подмена сети: Meta, PostHog и Stripe. meta: что ответит Meta ('throw' = обрыв связи). */
function network(meta: { status?: number; body?: unknown } | 'throw' = {}) {
  const sent: MetaCall[] = [];
  const posthog: any[] = [];
  const stripe: URLSearchParams[] = [];
  const original = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init);
    const url = new URL(req.url);
    if (url.hostname === 'graph.facebook.com') {
      sent.push({ url: req.url, auth: req.headers.get('authorization'), body: await req.json() });
      if (meta === 'throw') throw new TypeError('network down');
      return new Response(JSON.stringify(meta.body ?? { events_received: 1, messages: [], fbtrace_id: 'x' }), { status: meta.status ?? 200 });
    }
    if (url.hostname === 'eu.i.posthog.com') {
      posthog.push(await req.json());
      return new Response('{"status":"Ok"}');
    }
    if (url.hostname === 'api.stripe.com') {
      if (req.method === 'GET' && url.pathname === '/v1/prices') return new Response(JSON.stringify({ data: [{ id: 'price_x', active: true }] }));
      if (req.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
        stripe.push(new URLSearchParams(await req.text()));
        return new Response(JSON.stringify({ id: 'cs_test_new', url: 'https://checkout.stripe.com/c/pay/cs_test_new' }));
      }
      return new Response('{}', { status: 404 });
    }
    return original(input as RequestInfo, init);
  });
  return { sent, posthog, stripe };
}

function pageView(path: string, extra: Record<string, unknown> = {}) {
  return { event: 'page_view', props: { path, locale: 'ru', utm_source: 'meta_ads', utm_medium: 'paid', utm_campaign: 'glutes_sales', fbc: fbc(), ...extra } };
}

async function webhookPurchase(session: ReturnType<typeof checkoutSession>, extraEnv: Partial<Env> = {}) {
  const raw = JSON.stringify(stripeEvent('checkout.session.completed', session));
  return call(webhook, { rawBody: raw, headers: { 'stripe-signature': await stripeSignature(raw) }, env: extraEnv });
}

describe('настройка', () => {
  const base = env as unknown as Env;

  it('без пикселя или ключа выключено', () => {
    expect(metaConfig({ ...base, APP_ENV: 'production' })).toBeNull();
    expect(metaConfig({ ...base, APP_ENV: 'production', META_PIXEL_ID: PIXEL })).toBeNull();
    expect(metaConfig({ ...base, APP_ENV: 'production', META_CAPI_TOKEN: 'capi-test-token' })).toBeNull();
  });

  it('на предпросмотре, локально и в тестах выключено даже с пикселем и ключом', () => {
    for (const APP_ENV of ['preview', 'local', 'test', undefined]) {
      expect(metaConfig({ ...base, ...META, APP_ENV })).toBeNull();
    }
  });

  it('на боевом сайте с пикселем и ключом включено', () => {
    expect(metaConfig({ ...base, ...META })).toEqual({ pixelId: PIXEL, token: 'capi-test-token' });
    expect(metaConfig({ ...base, ...META, META_CAPI_TOKEN: '  capi-test-token\n' })).toEqual({ pixelId: PIXEL, token: 'capi-test-token' });
  });

  it('номер пикселя не из цифр: выключено', () => {
    expect(metaConfig({ ...base, ...META, META_PIXEL_ID: 'act_123/../x' })).toBeNull();
  });
});

describe('метка рекламного клика', () => {
  const now = Date.UTC(2026, 11, 25, 12);

  it('свежая метка годится', () => {
    const v = `fb.1.${now - 60_000}.${CLICK}`;
    expect(validFbc(v, now)).toBe(v);
  });

  it('семь дней годится, старше нет', () => {
    expect(validFbc(`fb.1.${now - FBC_MAX_AGE_MS + 1000}.${CLICK}`, now)).not.toBeNull();
    expect(validFbc(`fb.1.${now - FBC_MAX_AGE_MS - 1000}.${CLICK}`, now)).toBeNull();
  });

  it('из будущего дальше пяти минут не годится', () => {
    expect(validFbc(`fb.1.${now + 4 * 60_000}.${CLICK}`, now)).not.toBeNull();
    expect(validFbc(`fb.1.${now + 6 * 60_000}.${CLICK}`, now)).toBeNull();
  });

  it('не тот вид: не годится', () => {
    for (const v of [null, undefined, 42, {}, '', CLICK, `fb.2.${now}.${CLICK}`, `fb.1.${Math.floor(now / 1000)}.${CLICK}`, `fb.1.${now}.`, `fb.1.${now}.a b`, `fb.1.${now}.<script>`, `fb.1.${now}.${'a'.repeat(481)}`]) {
      expect(validFbc(v, now)).toBeNull();
    }
  });
});

describe('POST /api/events → Meta', () => {
  it('не настроено: в Meta ничего не уходит', async () => {
    const net = network();
    const res = await call(events, { env: PH, headers: { 'user-agent': UA }, body: pageView('/programs/yagodicy/') });
    expect(res.status).toBe(204);
    expect(net.sent).toEqual([]);
  });

  it('предпросмотр с пикселем и ключом: в Meta ничего не уходит', async () => {
    const net = network();
    await call(events, { env: { ...PH, ...META, APP_ENV: 'preview' }, headers: { 'user-agent': UA }, body: pageView('/programs/yagodicy/') });
    expect(net.sent).toEqual([]);
  });

  it('просмотр страницы с годной меткой: один запрос с PageView, меткой, браузером, IP и адресом', async () => {
    const net = network();
    const mark = fbc();
    const before = Math.floor(Date.now() / 1000);
    const res = await call(events, { env: { ...PH, ...META }, ip: '198.51.100.7', headers: { 'user-agent': UA }, body: pageView('/', { fbc: mark, vid: 'a3f09c1d5e7b42688d0c1f2e3a4b5c6d' }) });
    expect(res.status).toBe(204);
    expect(net.sent).toHaveLength(1);
    const c = net.sent[0];
    expect(c.url).toBe(`https://graph.facebook.com/v27.0/${PIXEL}/events`);
    expect(c.auth).toBe('Bearer capi-test-token');
    expect(c.body.data).toHaveLength(1);
    const e = c.body.data[0];
    expect(e.event_name).toBe('PageView');
    expect(e.action_source).toBe('website');
    expect(e.event_source_url).toBe('https://cabinet.lily-smart-fitness.pages.dev/');
    expect(e.user_data).toEqual({ client_user_agent: UA, client_ip_address: '198.51.100.7', fbc: mark });
    expect(typeof e.event_id).toBe('string');
    expect(e.event_id.length).toBeGreaterThan(8);
    expect(e.event_time).toBeGreaterThanOrEqual(before);
    expect(e.event_time).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 1);
    expect(e.custom_data).toBeUndefined();
    // Ни ключа в адресе, ни номера посетителя, ни меток UTM: только то, что перечислено выше
    expect(c.url).not.toContain('capi-test-token');
    expect(JSON.stringify(c.body)).not.toContain('a3f09c1d5e7b42688d0c1f2e3a4b5c6d');
    expect(JSON.stringify(c.body)).not.toContain('capi-test-token');
  });

  it('страница программы: PageView и ViewContent с программой и ценой', async () => {
    const net = network();
    await call(events, { env: { ...PH, ...META }, headers: { 'user-agent': UA }, body: pageView('/en/programs/yagodicy/') });
    expect(net.sent).toHaveLength(1);
    const data = net.sent[0].body.data;
    expect(data.map((e) => e.event_name)).toEqual(['PageView', 'ViewContent']);
    expect(data[0].custom_data).toBeUndefined();
    expect(data[1].custom_data).toEqual({ currency: 'EUR', value: 39, content_ids: ['yagodicy'], content_type: 'product' });
    expect(data[1].event_source_url).toBe('https://cabinet.lily-smart-fitness.pages.dev/en/programs/yagodicy/');
    expect(data[0].event_id).not.toBe(data[1].event_id);
  });

  it('«Купить» → AddToCart, начало оплаты → InitiateCheckout, с программой и ценой', async () => {
    const net = network();
    const props = { path: '/programs/yagodicy/', slug: 'yagodicy', fbc: fbc() };
    await call(events, { env: { ...PH, ...META }, headers: { 'user-agent': UA }, body: { event: 'buy_open', props } });
    await call(events, { env: { ...PH, ...META }, headers: { 'user-agent': UA }, body: { event: 'checkout_start', props } });
    expect(net.sent.map((c) => c.body.data.map((e) => e.event_name))).toEqual([['AddToCart'], ['InitiateCheckout']]);
    for (const c of net.sent) {
      expect(c.body.data[0].custom_data).toEqual({ currency: 'EUR', value: 39, content_ids: ['yagodicy'], content_type: 'product' });
    }
  });

  it('остальные события в Meta не идут', async () => {
    const net = network();
    const mark = fbc();
    await call(events, { env: { ...PH, ...META }, headers: { 'user-agent': UA }, body: { event: 'preview_play', props: { path: '/programs/yagodicy/', video_id: 'yagodicy-01-preview', fbc: mark } } });
    await call(events, { env: { ...PH, ...META }, headers: { 'user-agent': UA }, body: { event: 'page_time', props: { path: '/programs/yagodicy/', seconds: 15, fbc: mark } } });
    await call(events, { env: { ...PH, ...META }, headers: { 'user-agent': UA }, body: { event: 'login_code_sent', props: { path: '/free/', fbc: mark } } });
    expect(net.sent).toEqual([]);
    expect(net.posthog).toHaveLength(3);
  });

  it('заявка на бесплатную тренировку → Lead: без товара и суммы, с адресом страницы', async () => {
    const net = network();
    const props = { path: '/free/glutes/?utm_source=meta_ads', slug: 'free', fbc: fbc() };
    await call(events, { env: { ...PH, ...META }, headers: { 'user-agent': UA }, body: { event: 'lead_submit', props } });
    expect(net.sent.map((c) => c.body.data.map((e) => e.event_name))).toEqual([['Lead']]);
    const lead = net.sent[0].body.data[0];
    expect(lead.custom_data).toBeUndefined();
    expect(lead.event_source_url).toBe('https://cabinet.lily-smart-fitness.pages.dev/free/glutes/');
    expect(lead.action_source).toBe('website');
    expect(net.posthog).toHaveLength(1);
  });

  it('нет метки, кривая или старше семи дней: в Meta ничего не уходит', async () => {
    const net = network();
    for (const mark of [undefined, 'fb.1.abc', CLICK, fbc(8 * DAY)]) {
      await call(events, { env: { ...PH, ...META }, headers: { 'user-agent': UA }, body: pageView('/programs/yagodicy/', { fbc: mark }) });
    }
    expect(net.sent).toEqual([]);
    expect(net.posthog).toHaveLength(4);
  });

  it('проверка ссылки из сети Meta: не человек, в Meta не уходит', async () => {
    const net = network();
    await call(events, { env: { ...PH, ...META }, headers: { 'user-agent': UA }, cf: { asn: 32934 }, body: pageView('/programs/yagodicy/') });
    expect(net.sent).toEqual([]);
  });

  it('заход админа в Meta не уходит', async () => {
    const net = network();
    const { cookie } = await loginAs('boss@example.com');
    await call(events, { env: { ...PH, ...META }, cookie, headers: { 'user-agent': UA }, body: pageView('/programs/yagodicy/') });
    expect(net.sent).toEqual([]);
  });

  it('без браузера в запросе событие для Meta не собрать: не уходит', async () => {
    const net = network();
    await call(events, { env: { ...PH, ...META }, body: pageView('/') });
    expect(net.sent).toEqual([]);
  });

  it('в PostHog метка клика не попадает', async () => {
    const net = network();
    await call(events, { env: { ...PH, ...META }, headers: { 'user-agent': UA }, body: pageView('/programs/yagodicy/') });
    expect(net.posthog).toHaveLength(1);
    expect(net.posthog[0].properties.fbc).toBeUndefined();
    expect(JSON.stringify(net.posthog[0])).not.toContain('fb.1.');
    expect(JSON.stringify(net.posthog[0])).not.toContain(CLICK);
  });

  it('без ключа PostHog событие в Meta всё равно уходит', async () => {
    const net = network();
    const res = await call(events, { env: { ...META, POSTHOG_KEY: undefined }, headers: { 'user-agent': UA }, body: pageView('/') });
    expect(res.status).toBe(204);
    expect(net.sent).toHaveLength(1);
    expect(net.posthog).toEqual([]);
  });

  it('Meta отвечает ошибкой или недоступна: событие сайта принято как обычно', async () => {
    for (const fail of [{ status: 500, body: { error: { message: 'boom' } } }, 'throw' as const]) {
      vi.restoreAllMocks();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const net = network(fail);
      const res = await call(events, { env: { ...PH, ...META }, headers: { 'user-agent': UA }, body: pageView('/programs/yagodicy/') });
      expect(res.status).toBe(204);
      expect(net.sent).toHaveLength(1);
      expect(net.posthog).toHaveLength(1);
    }
  });
});

describe('sendMetaEvents', () => {
  const base = env as unknown as Env;
  const one = () => [{ name: 'PageView' as const, id: 'e1', url: 'https://lily.coach/', userAgent: UA, fbc: fbc() }];

  it('пустой список: запроса нет', async () => {
    const net = network();
    expect(await sendMetaEvents({ ...base, ...META }, [])).toBe(false);
    expect(net.sent).toEqual([]);
  });

  it('принято: true; ошибка Meta или обрыв связи: false и без исключения', async () => {
    network();
    expect(await sendMetaEvents({ ...base, ...META }, one())).toBe(true);
    for (const fail of [{ status: 400, body: { error: { message: 'Invalid parameter' } } }, 'throw' as const]) {
      vi.restoreAllMocks();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      network(fail);
      expect(await sendMetaEvents({ ...base, ...META }, one())).toBe(false);
    }
  });

  it('без IP поле адреса не ставится', async () => {
    const net = network();
    await sendMetaEvents({ ...base, ...META }, one());
    expect(net.sent[0].body.data[0].user_data).not.toHaveProperty('client_ip_address');
  });
});

describe('POST /api/checkout: метка в метаданных Stripe', () => {
  const STRIPE = { STRIPE_SECRET_KEY: 'rk_test_capi' };

  it('годная метка уходит в метаданные вместе с браузером', async () => {
    const net = network();
    const mark = fbc();
    const res = await call(checkout, {
      env: { ...META, ...STRIPE },
      headers: { 'user-agent': UA },
      body: { scope: 'yagodicy', email: freshEmail('capi'), utm: { utm_source: 'meta_ads', utm_medium: 'paid', utm_campaign: 'glutes_sales', fbc: mark } },
    });
    expect(res.status).toBe(200);
    const s = net.stripe[0];
    expect(s.get('metadata[fbc]')).toBe(mark);
    expect(s.get('metadata[ua]')).toBe(UA);
    expect(s.get('metadata[utm_source]')).toBe('meta_ads');
  });

  it('длинная строка браузера обрезается до 400 знаков', async () => {
    const net = network();
    await call(checkout, {
      env: { ...META, ...STRIPE },
      headers: { 'user-agent': 'A'.repeat(900) },
      body: { scope: 'yagodicy', email: freshEmail('capi'), utm: { fbc: fbc() } },
    });
    expect(net.stripe[0].get('metadata[ua]')).toHaveLength(400);
  });

  it('нет метки, кривая или старая: ни метки, ни браузера в метаданных', async () => {
    const net = network();
    for (const mark of [undefined, 'fb.1.abc', fbc(8 * DAY)]) {
      await call(checkout, {
        env: { ...META, ...STRIPE },
        headers: { 'user-agent': UA },
        body: { scope: 'yagodicy', email: freshEmail('capi'), utm: { utm_source: 'meta_ads', fbc: mark } },
      });
    }
    expect(net.stripe).toHaveLength(3);
    for (const s of net.stripe) {
      expect(s.get('metadata[fbc]')).toBeNull();
      expect(s.get('metadata[ua]')).toBeNull();
      expect(s.get('metadata[utm_source]')).toBe('meta_ads');
    }
  });

  it('отправка в Meta не настроена: метка и браузер в Stripe не пишутся', async () => {
    const net = network();
    await call(checkout, {
      env: STRIPE,
      headers: { 'user-agent': UA },
      body: { scope: 'yagodicy', email: freshEmail('capi'), utm: { utm_source: 'meta_ads', fbc: fbc() } },
    });
    expect(net.stripe[0].get('metadata[fbc]')).toBeNull();
    expect(net.stripe[0].get('metadata[ua]')).toBeNull();
  });
});

describe('покупка → Meta', () => {
  it('оплата с меткой: Purchase с суммой, валютой, программой и номером заказа', async () => {
    const net = network();
    const mark = fbc(20 * 60_000);
    const s = checkoutSession({ scope: 'yagodicy', metadata: { brand: 'lily', scope: 'yagodicy', locale: 'ru', utm_source: 'meta_ads', fbc: mark, ua: UA } });
    const res = await webhookPurchase(s, { ...PH, ...META });
    expect(res.status).toBe(200);
    const order = await env.DB.prepare('SELECT id FROM orders WHERE email = ?').bind(s.customer_email).first<{ id: string }>();
    expect(net.sent).toHaveLength(1);
    const c = net.sent[0];
    expect(c.url).toBe(`https://graph.facebook.com/v27.0/${PIXEL}/events`);
    expect(c.auth).toBe('Bearer capi-test-token');
    expect(c.body.data).toHaveLength(1);
    const e = c.body.data[0];
    expect(e.event_name).toBe('Purchase');
    expect(e.event_id).toBe(`purchase_${order!.id}`);
    expect(e.action_source).toBe('website');
    expect(e.event_source_url).toBe('https://cabinet.lily-smart-fitness.pages.dev/programs/yagodicy/');
    expect(e.user_data).toEqual({ client_user_agent: UA, fbc: mark });
    expect(e.custom_data).toEqual({ currency: 'EUR', value: 39, content_ids: ['yagodicy'], content_type: 'product' });
    // Почта покупательницы в Meta не уходит
    expect(JSON.stringify(c.body)).not.toContain(s.customer_email);
    // Своя статистика получила покупку как раньше
    expect(net.posthog.some((p) => p.event === 'purchase')).toBe(true);
  });

  it('английская страница и подарок: адрес события свой', async () => {
    const net = network();
    const en = checkoutSession({ scope: 'yagodicy', metadata: { brand: 'lily', scope: 'yagodicy', locale: 'en', fbc: fbc(), ua: UA } });
    await webhookPurchase(en, META);
    const gift = checkoutSession({ scope: 'yagodicy', metadata: { brand: 'lily', scope: 'yagodicy', locale: 'ru', kind: 'gift', fbc: fbc(), ua: UA } });
    await webhookPurchase(gift, META);
    expect(net.sent.map((c) => c.body.data[0].event_source_url)).toEqual([
      'https://cabinet.lily-smart-fitness.pages.dev/en/programs/yagodicy/',
      'https://cabinet.lily-smart-fitness.pages.dev/gift/',
    ]);
    expect(net.sent.map((c) => c.body.data[0].event_name)).toEqual(['Purchase', 'Purchase']);
  });

  it('оплата без метки или без браузера: в Meta ничего не уходит', async () => {
    const net = network();
    await webhookPurchase(checkoutSession({ scope: 'yagodicy', metadata: { brand: 'lily', scope: 'yagodicy', utm_source: 'instagram' } }), META);
    await webhookPurchase(checkoutSession({ scope: 'yagodicy', metadata: { brand: 'lily', scope: 'yagodicy', fbc: fbc() } }), META);
    await webhookPurchase(checkoutSession({ scope: 'yagodicy', metadata: { brand: 'lily', scope: 'yagodicy', fbc: 'fb.1.abc', ua: UA } }), META);
    expect(net.sent).toEqual([]);
  });

  it('покупка админа в Meta не уходит', async () => {
    const net = network();
    const s = checkoutSession({ email: 'boss@example.com', scope: 'zaryadka', metadata: { brand: 'lily', scope: 'zaryadka', fbc: fbc(), ua: UA } });
    await webhookPurchase(s, META);
    expect(net.sent).toEqual([]);
  });

  it('не настроено или предпросмотр: в Meta ничего не уходит', async () => {
    const net = network();
    const meta = { brand: 'lily', scope: 'yagodicy', fbc: fbc(), ua: UA };
    await webhookPurchase(checkoutSession({ scope: 'yagodicy', metadata: meta }));
    await webhookPurchase(checkoutSession({ scope: 'yagodicy', metadata: meta }), { ...META, APP_ENV: 'preview' });
    expect(net.sent).toEqual([]);
  });

  it('Meta отвечает ошибкой: заказ и доступ созданы, вебхук отвечает 200', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const net = network({ status: 500, body: { error: { message: 'boom' } } });
    const s = checkoutSession({ scope: 'yagodicy', metadata: { brand: 'lily', scope: 'yagodicy', fbc: fbc(), ua: UA } });
    const res = await webhookPurchase(s, META);
    expect(res.status).toBe(200);
    expect(net.sent).toHaveLength(1);
    const order = await env.DB.prepare('SELECT status FROM orders WHERE email = ?').bind(s.customer_email).first<{ status: string }>();
    expect(order?.status).toBe('paid');
  });
});
