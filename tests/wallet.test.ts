// Кошельки (Apple Pay, Google Pay) в окне покупки: сервер. Сессия оплаты с ui_mode elements, публичный ключ Stripe
// в /api/catalog, чья почта у заказа. Браузерную часть (src/js/buy.js) проверяет tests/ui/buy.test.ts.
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it } from 'vitest';
import { onRequestGet as getCatalog } from '../functions/api/catalog';
import { onRequestPost as checkout } from '../functions/api/checkout/index';
import { onRequestGet as complete } from '../functions/api/checkout/complete';
import { onRequestPost as webhook } from '../functions/api/stripe/webhook';
import { CABINET_CLIENT_VERSION, catalog, setCatalogForTests, type Catalog } from '../server/catalog';
import type { Env } from '../server/env';
import { WALLET_API_VERSION, walletConfig } from '../server/stripe';
import { call, freshEmail, freshIp, grant, loginAs, sessionCookie } from './helpers';
import { checkoutSession, mockStripe, stripeEvent, stripeSignature } from './stripe-mock';

const fixture: Catalog = structuredClone(catalog);

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
  setCatalogForTests(fixture);
});

/** Ключи песочницы: ограниченный секретный и публичный. Значения выдуманные. */
function keys(): Partial<Env> {
  return { STRIPE_SECRET_KEY: `rk_test_${Math.random().toString(36).slice(2)}`, STRIPE_PUBLISHABLE_KEY: 'pk_test_51Wallet0000' };
}

function stripeWithPrice() {
  const m = mockStripe([
    (c) => (c.method === 'GET' && c.path === '/v1/prices' ? { body: { data: [{ id: 'price_existing', active: true }] } } : undefined),
    (c) => {
      if (c.method !== 'POST' || c.path !== '/v1/checkout/sessions') return undefined;
      // Как Stripe: у сессии для кнопок кошелька нет адреса страницы, зато есть client_secret
      return c.body.get('ui_mode') === 'elements'
        ? { body: { id: 'cs_test_wallet', url: null, client_secret: 'cs_test_wallet_secret_abc' } }
        : { body: { id: 'cs_test_page', url: 'https://checkout.stripe.com/c/pay/cs_test_page', client_secret: null } };
    },
  ]);
  restore = m.restore;
  return m;
}

const sessionsOf = (m: ReturnType<typeof mockStripe>) => m.calls.filter((c) => c.path === '/v1/checkout/sessions');

async function ordersFor(email: string) {
  const { results } = await env.DB.prepare('SELECT user_id, email, status FROM orders WHERE email = ?').bind(email).all<{ user_id: string; email: string; status: string }>();
  return results;
}

describe('POST /api/checkout, ui: wallet', () => {
  it('гостья: сессия для кнопок кошелька без почты, с возвратом на complete и закреплённой версией API', async () => {
    const m = stripeWithPrice();
    const res = await call(checkout, {
      // Почту из тела в этом режиме не читаем: её передаст кошелёк
      body: { scope: 'yagodicy', ui: 'wallet', email: 'typed@example.com', utm: { utm_source: 'instagram' } },
      env: keys(),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ clientSecret: 'cs_test_wallet_secret_abc' });

    const [created] = sessionsOf(m);
    const s = created.body;
    expect(created.version).toBe(WALLET_API_VERSION);
    expect(s.get('mode')).toBe('payment');
    expect(s.get('ui_mode')).toBe('elements');
    expect(s.get('return_url')).toBe('https://cabinet.lily-smart-fitness.pages.dev/api/checkout/complete?session_id={CHECKOUT_SESSION_ID}');
    // Только карта: с ней идут Apple Pay и Google Pay, без остальных быстрых кнопок Stripe
    expect(s.get('allowed_payment_method_types[0]')).toBe('card');
    expect(s.get('customer_email')).toBeNull();
    expect(s.get('client_reference_id')).toBeNull();
    // То же, что у страницы оплаты: цена из каталога, пометки, только евро, без промокодов
    expect(s.get('line_items[0][price]')).toBe('price_existing');
    expect(s.get('line_items[0][quantity]')).toBe('1');
    expect(s.get('metadata[brand]')).toBe('lily');
    expect(s.get('metadata[scope]')).toBe('yagodicy');
    expect(s.get('metadata[locale]')).toBe('ru');
    expect(s.get('metadata[utm_source]')).toBe('instagram');
    expect(s.get('metadata[ui]')).toBe('wallet');
    expect(s.get('payment_intent_data[metadata][brand]')).toBe('lily');
    expect(s.get('payment_intent_data[statement_descriptor_suffix]')).toBe('LILY COACH');
    expect(s.get('adaptive_pricing[enabled]')).toBe('false');
    expect(s.get('allow_promotion_codes')).toBeNull();
    expect(s.get('locale')).toBe('ru');
    // Этих параметров у сессии с ui_mode elements Stripe не принимает
    expect(s.get('success_url')).toBeNull();
    expect(s.get('cancel_url')).toBeNull();
    expect([...s.keys()].some((k) => k.startsWith('branding_settings'))).toBe(false);
  });

  it('вошедшая: её почта и id, язык EN', async () => {
    const m = stripeWithPrice();
    const { cookie, userId, email } = await loginAs();
    const res = await call(checkout, { cookie, body: { scope: 'zaryadka', ui: 'wallet', locale: 'en' }, env: keys() });
    expect(res.status).toBe(200);
    const s = sessionsOf(m)[0].body;
    expect(s.get('customer_email')).toBe(email);
    expect(s.get('client_reference_id')).toBe(userId);
    expect(s.get('locale')).toBe('en');
    expect(s.get('metadata[locale]')).toBe('en');
  });

  it('обычная оплата рядом не меняется: страница Stripe, версия API аккаунта, почта обязательна', async () => {
    const m = stripeWithPrice();
    const e = keys();
    const email = freshEmail('guest');
    const res = await call(checkout, { body: { scope: 'yagodicy', email }, env: e });
    expect(await res.json()).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_page' });
    const [created] = sessionsOf(m);
    expect(created.version).toBeNull();
    expect(created.body.get('ui_mode')).toBeNull();
    expect(created.body.get('allowed_payment_method_types[0]')).toBeNull();
    expect(created.body.get('metadata[ui]')).toBeNull();
    expect(created.body.get('customer_email')).toBe(email);
    expect(created.body.get('success_url')).toContain('/api/checkout/complete?session_id=');
    expect((await call(checkout, { body: { scope: 'yagodicy' }, env: e })).status).toBe(400);
  });

  it('нет публичного ключа или он из другого режима: 503 wallets_unavailable, сессия не создаётся', async () => {
    const m = stripeWithPrice();
    const secret = `rk_test_${Math.random().toString(36).slice(2)}`;
    for (const key of ['', 'pk_live_51Wallet0000', 'rk_test_notpublishable', 'что-то']) {
      const res = await call(checkout, { body: { scope: 'yagodicy', ui: 'wallet' }, env: { STRIPE_SECRET_KEY: secret, STRIPE_PUBLISHABLE_KEY: key } });
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: 'wallets_unavailable' });
    }
    expect(sessionsOf(m)).toEqual([]);
    // Оплата не настроена совсем: ответ как у обычной оплаты
    const off = await call(checkout, { body: { scope: 'yagodicy', ui: 'wallet' }, env: { STRIPE_SECRET_KEY: '', STRIPE_PUBLISHABLE_KEY: 'pk_test_51Wallet0000' } });
    expect(await off.json()).toEqual({ error: 'payments_unavailable' });
  });

  it('уже куплено 409, неизвестная и бесплатная программа 400, «скоро» 409: как у обычной оплаты', async () => {
    const m = stripeWithPrice();
    const e = keys();
    const { cookie, userId } = await loginAs();
    await grant(userId, 'yagodicy');
    const owned = await call(checkout, { cookie, body: { scope: 'yagodicy', ui: 'wallet' }, env: e });
    expect(owned.status).toBe(409);
    expect(await owned.json()).toEqual({ error: 'already_owned' });
    expect((await call(checkout, { body: { scope: 'nope', ui: 'wallet' }, env: e })).status).toBe(400);
    expect((await call(checkout, { body: { scope: 'free', ui: 'wallet' }, env: e })).status).toBe(400);

    const paused = structuredClone(fixture);
    paused.categories.find((c) => c.slug === 'zaryadka')!.salesPaused = true;
    setCatalogForTests(paused);
    const soon = await call(checkout, { body: { scope: 'zaryadka', ui: 'wallet' }, env: e });
    expect(soon.status).toBe(409);
    expect(await soon.json()).toEqual({ error: 'coming_soon' });
    expect(sessionsOf(m)).toEqual([]);
  });

  it('Stripe отказал: 502 stripe_error', async () => {
    const m = mockStripe([
      (c) => (c.method === 'GET' && c.path === '/v1/prices' ? { body: { data: [{ id: 'price_existing', active: true }] } } : undefined),
      (c) => (c.path === '/v1/checkout/sessions' ? { status: 400, body: { error: { code: 'parameter_unknown', message: 'Received unknown parameter' } } } : undefined),
    ]);
    restore = m.restore;
    const res = await call(checkout, { body: { scope: 'yagodicy', ui: 'wallet' }, env: keys() });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'stripe_error' });
  });

  it('свой счётчик запросов: 60 в час с адреса, попытки обычной оплаты он не съедает', async () => {
    stripeWithPrice();
    const e = keys();
    const ip = freshIp();
    let last = 0;
    for (let i = 0; i < 60; i++) last = (await call(checkout, { ip, body: { scope: 'yagodicy', ui: 'wallet' }, env: e })).status;
    expect(last).toBe(200);
    const over = await call(checkout, { ip, body: { scope: 'yagodicy', ui: 'wallet' }, env: e });
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ error: 'rate_limited' });
    expect((await call(checkout, { ip, body: { scope: 'yagodicy', email: freshEmail() }, env: e })).status).toBe(200);
  });
});

describe('GET /api/catalog: wallet', () => {
  const read = async (e: Partial<Env>) => (await call(getCatalog, { env: e })).json<{ client: number; wallet: { key: string } | null; categories: unknown[] }>();

  it('без публичного ключа кошельки выключены, остальной каталог на месте', async () => {
    const body = await read({ STRIPE_SECRET_KEY: 'rk_test_abc', STRIPE_PUBLISHABLE_KEY: '' });
    expect(body.wallet).toBeNull();
    expect(body.client).toBe(CABINET_CLIENT_VERSION);
    expect(body.categories.length).toBeGreaterThan(0);
  });

  it('с ключами одного режима отдаёт публичный ключ, секретный в ответ не попадает', async () => {
    const secret = 'rk_live_secretvalue123';
    const res = await call(getCatalog, { env: { STRIPE_SECRET_KEY: secret, STRIPE_PUBLISHABLE_KEY: ' pk_live_51Wallet0000 ' } });
    const text = await res.text();
    expect(JSON.parse(text).wallet).toEqual({ key: 'pk_live_51Wallet0000' });
    expect(text).not.toContain(secret);
  });

  it('ключи из разных режимов, чужой вид ключа, нет секретного: кошельки выключены', () => {
    const e = (pk: string, sk: string) => ({ STRIPE_PUBLISHABLE_KEY: pk, STRIPE_SECRET_KEY: sk }) as Env;
    expect(walletConfig(e('pk_test_abc', 'rk_live_abc'))).toBeNull();
    expect(walletConfig(e('pk_live_abc', 'sk_test_abc'))).toBeNull();
    expect(walletConfig(e('sk_test_abc', 'sk_test_abc'))).toBeNull();
    expect(walletConfig(e('pk_test_abc', ''))).toBeNull();
    expect(walletConfig(e('pk_test_abc', 'sk_test_abc'))).toEqual({ key: 'pk_test_abc' });
    expect(walletConfig(e('pk_live_abc', 'rk_live_abc'))).toEqual({ key: 'pk_live_abc' });
  });
});

describe('оплата кошельком: чья почта у заказа', () => {
  async function deliver(event: unknown) {
    const raw = JSON.stringify(event);
    return call(webhook, { rawBody: raw, headers: { 'stripe-signature': await stripeSignature(raw) } });
  }

  it('гостья: почту передал кошелёк (customer_email пуст), заказ и право на эту почту', async () => {
    restore = mockStripe([]).restore;
    const email = freshEmail('applepay');
    const s = checkoutSession({ scope: 'zaryadka', customer_email: null, customer_details: { email: email.toUpperCase() } });
    expect((await deliver(stripeEvent('checkout.session.completed', s))).status).toBe(200);
    expect(await ordersFor(email)).toHaveLength(1);
  });

  it('гостья, новая почта: ссылка возврата пускает в кабинет без кода (в записи только эта покупка)', async () => {
    const email = freshEmail('applepay');
    const s = checkoutSession({ scope: 'zaryadka', customer_email: null, customer_details: { email } });
    restore = mockStripe([(c) => (c.method === 'GET' && c.path === `/v1/checkout/sessions/${s.id}` ? { body: s } : undefined)]).restore;
    const res = await call(complete, { path: `/api/checkout/complete?session_id=${s.id}` });
    expect(res.headers.get('location')).toBe('/account/?paid=zaryadka#/c/zaryadka');
    expect(sessionCookie(res)).toMatch(/^lily_session=/);
  });

  it('гостья, почта кошелька уже с кабинетом: без кода не пускает, код уходит на эту почту', async () => {
    const owner = await loginAs(freshEmail('owner'));
    await env.DB.prepare('UPDATE users SET verified_at = created_at WHERE email = ?').bind(owner.email).run();
    const s = checkoutSession({ scope: 'zaryadka', customer_email: null, customer_details: { email: owner.email } });
    restore = mockStripe([(c) => (c.method === 'GET' && c.path === `/v1/checkout/sessions/${s.id}` ? { body: s } : undefined)]).restore;
    const res = await call(complete, { path: `/api/checkout/complete?session_id=${s.id}` });
    expect(res.headers.get('location')).toBe(`/login/?next=${encodeURIComponent('/account/?paid=zaryadka#/c/zaryadka')}&paid=1`);
    expect(res.headers.get('set-cookie') ?? '').not.toContain('lily_session=');
    expect(await env.DB.prepare('SELECT 1 FROM login_codes WHERE email = ?').bind(owner.email).first()).not.toBeNull();
  });

  it('вошедшая: покупка остаётся в её кабинете, даже если в кошельке другая почта', async () => {
    const buyer = await loginAs(freshEmail('buyer'));
    const walletEmail = freshEmail('wallet');
    const s = checkoutSession({ scope: 'zaryadka', customer_email: buyer.email, customer_details: { email: walletEmail } });
    restore = mockStripe([(c) => (c.method === 'GET' && c.path === `/v1/checkout/sessions/${s.id}` ? { body: s } : undefined)]).restore;
    const res = await call(complete, { cookie: buyer.cookie, path: `/api/checkout/complete?session_id=${s.id}` });
    // Вход у неё уже есть: сразу в кабинет на программу
    expect(res.headers.get('location')).toBe('/account/?paid=zaryadka#/c/zaryadka');
    expect((await ordersFor(buyer.email)).map((o) => o.user_id)).toEqual([buyer.userId]);
    expect(await ordersFor(walletEmail)).toEqual([]);
    expect(await env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(walletEmail).first()).toBeNull();
  });

  it('нет почты ни в сессии, ни от кошелька: заказ не создаётся (вебхук оповещает о сбое)', async () => {
    restore = mockStripe([]).restore;
    const s = checkoutSession({ scope: 'zaryadka', customer_email: null, customer_details: { email: null } });
    expect((await deliver(stripeEvent('checkout.session.completed', s))).status).toBe(200);
    const row = await env.DB.prepare('SELECT 1 FROM orders WHERE stripe_session_id = ?').bind(s.id).first();
    expect(row).toBeNull();
  });
});
