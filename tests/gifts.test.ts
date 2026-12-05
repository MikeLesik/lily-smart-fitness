import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestPost as webhook } from '../functions/api/stripe/webhook';
import { onRequestPost as checkout } from '../functions/api/checkout/index';
import { onRequestGet as complete } from '../functions/api/checkout/complete';
import { onRequestGet as me } from '../functions/api/me';
import { onRequestPost as redeem } from '../functions/api/gift/redeem';
import { onRequest as giftPageRu } from '../functions/gift/index';
import { onRequest as giftPageEn } from '../functions/en/gift/index';
import { onRequest as certificateRu } from '../functions/gift/certificate/index';
import { onRequestGet as usersGet } from '../functions/api/admin/users';
import { giftValidUntil, normalizeGiftCode, newGiftCode } from '../server/gifts';
import { accessExpiresAt, catalog, setCatalogForTests, type Catalog } from '../server/catalog';
import { call, freshEmail, grant, loginAs } from './helpers';
import { checkoutSession, mockStripe, stripeEvent, stripeSignature } from './stripe-mock';

const fixture: Catalog = structuredClone(catalog);

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
  setCatalogForTests(fixture);
});

function offlineStripe() {
  const m = mockStripe([]);
  restore = m.restore;
  return m;
}

async function deliver(event: unknown, extraEnv: Record<string, string> = {}) {
  const raw = JSON.stringify(event);
  return call(webhook, { rawBody: raw, headers: { 'stripe-signature': await stripeSignature(raw) }, env: extraEnv });
}

/** Оплаченный подарок через вебхук: заказ, код и ключ сертификата. */
async function paidGift(scope = 'postpartum', over: Record<string, unknown> = {}) {
  offlineStripe();
  const s = checkoutSession({ scope, amount_total: 5900, metadata: { brand: 'lily', scope, kind: 'gift', locale: 'ru' }, ...over });
  expect((await deliver(stripeEvent('checkout.session.completed', s))).status).toBe(200);
  restore?.();
  restore = null;
  const gift = await env.DB.prepare(
    'SELECT g.* FROM gifts g JOIN orders o ON o.id = g.order_id WHERE o.email = ?',
  )
    .bind(s.customer_email)
    .first<{ id: string; code: string; token: string; scope: string; status: string; order_id: string; valid_until: number; created_at: number }>();
  expect(gift).not.toBeNull();
  return { session: s, gift: gift! };
}

async function entitlementsOf(userId: string) {
  const { results } = await env.DB.prepare('SELECT scope, source, status, order_id, expires_at FROM entitlements WHERE user_id = ?')
    .bind(userId)
    .all<{ scope: string; source: string; status: string; order_id: string | null; expires_at: number | null }>();
  return results;
}

describe('код подарка', () => {
  it('новый код: LILY-XXXX-XXXX без похожих знаков', () => {
    for (let i = 0; i < 200; i++) {
      const code = newGiftCode();
      expect(code).toMatch(/^LILY-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    }
  });

  it('ввод в любом виде приводится к одному коду', () => {
    expect(normalizeGiftCode('lily-7kq4-m2xp')).toBe('LILY-7KQ4-M2XP');
    expect(normalizeGiftCode(' 7KQ4 M2XP ')).toBe('LILY-7KQ4-M2XP');
    expect(normalizeGiftCode('LILY 7KQ4–M2XP')).toBe('LILY-7KQ4-M2XP');
    expect(normalizeGiftCode('7KQ4M2X0')).toBeNull(); // 0 в коде не бывает
    expect(normalizeGiftCode('7KQ4')).toBeNull();
    expect(normalizeGiftCode(123)).toBeNull();
  });
});

describe('POST /api/checkout: подарок', () => {
  function stripeWithPrice() {
    const m = mockStripe([
      (c) => (c.method === 'GET' && c.path === '/v1/prices' ? { body: { data: [{ id: 'price_gift', active: true }] } } : undefined),
      (c) => (c.method === 'POST' && c.path === '/v1/checkout/sessions' ? { body: { id: 'cs_test_gift', url: 'https://checkout.stripe.com/c/pay/cs_test_gift' } } : undefined),
    ]);
    restore = m.restore;
    return m;
  }

  it('отдельный товар «Подарок», пометка kind=gift, текст у кнопки оплаты и отмена на /gift/', async () => {
    const m = stripeWithPrice();
    const email = freshEmail('giver');
    const res = await call(checkout, { body: { scope: 'postpartum', email, gift: true }, env: { STRIPE_SECRET_KEY: `rk_test_${Math.random()}` } });
    expect(res.status).toBe(200);
    expect(m.calls.find((c) => c.path === '/v1/prices')!.query.get('lookup_keys[0]')).toBe('lily_postpartum_gift_5900_eur');
    const s = m.calls.find((c) => c.path === '/v1/checkout/sessions')!.body;
    expect(s.get('metadata[kind]')).toBe('gift');
    expect(s.get('payment_intent_data[metadata][kind]')).toBe('gift');
    expect(s.get('customer_email')).toBe(email);
    expect(s.get('cancel_url')).toBe('https://cabinet.lily-smart-fitness.pages.dev/gift/?program=postpartum');
    expect(s.get('custom_text[submit][message]')).toBe(
      'Это подарок. После оплаты на почту придёт сертификат с кодом. Доступ на 30 дней начнётся, когда код активируют.',
    );
    // Без ui: wallet это страница Stripe, не сессия для кнопок кошелька
    expect(s.get('ui_mode')).toBeNull();
  });

  it('у вошедшей программа уже есть: подарок всё равно можно купить', async () => {
    stripeWithPrice();
    const buyer = await loginAs(freshEmail('owner-gives'));
    await grant(buyer.userId, 'postpartum');
    const res = await call(checkout, { body: { scope: 'postpartum', gift: true }, cookie: buyer.cookie, env: { STRIPE_SECRET_KEY: `rk_test_${Math.random()}` } });
    expect(res.status).toBe(200);
  });

  // С 05.12.2026 подарок платят и Apple Pay или Google Pay прямо на странице подарка (js/gift.js)
  function stripeWithWallet() {
    const m = mockStripe([
      (c) => (c.method === 'GET' && c.path === '/v1/prices' ? { body: { data: [{ id: 'price_gift', active: true }] } } : undefined),
      (c) =>
        c.method === 'POST' && c.path === '/v1/checkout/sessions'
          ? { body: { id: 'cs_test_gift_wallet', url: null, client_secret: 'cs_test_gift_wallet_secret' } }
          : undefined,
    ]);
    restore = m.restore;
    return m;
  }
  const walletEnv = () => ({ STRIPE_SECRET_KEY: `rk_test_${Math.random()}`, STRIPE_PUBLISHABLE_KEY: 'pk_test_51Wallet0000' });

  it('подарок кошельком, гостья: сессия для кнопок с товаром «Подарок», почту даст кошелёк, возврат на complete', async () => {
    const m = stripeWithWallet();
    const res = await call(checkout, {
      // Почту из тела в этом режиме не читаем: сессия готовится раньше, чем её ввели
      body: { scope: 'postpartum', email: 'typed@example.com', gift: true, ui: 'wallet', locale: 'en' },
      env: walletEnv(),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ clientSecret: 'cs_test_gift_wallet_secret' });
    // Английская страница: английское название товара «Gift: …»
    expect(m.calls.find((c) => c.path === '/v1/prices')!.query.get('lookup_keys[0]')).toBe('lily_postpartum_gift_en_5900_eur');
    const s = m.calls.find((c) => c.path === '/v1/checkout/sessions')!.body;
    expect(s.get('ui_mode')).toBe('elements');
    expect(s.get('metadata[kind]')).toBe('gift');
    expect(s.get('metadata[ui]')).toBe('wallet');
    expect(s.get('metadata[locale]')).toBe('en');
    expect(s.get('payment_intent_data[metadata][kind]')).toBe('gift');
    expect(s.get('customer_email')).toBeNull();
    expect(s.get('return_url')).toBe('https://cabinet.lily-smart-fitness.pages.dev/api/checkout/complete?session_id={CHECKOUT_SESSION_ID}');
    // У сессии для кнопок нет страницы Stripe: ни отмены, ни строки над кнопкой оплаты
    expect(s.get('cancel_url')).toBeNull();
    expect(s.get('custom_text[submit][message]')).toBeNull();
  });

  it('подарок кошельком, вошедшая: сертификат на почту кабинета; программа у неё уже есть, подарить всё равно можно', async () => {
    const m = stripeWithWallet();
    const buyer = await loginAs(freshEmail('wallet-giver'));
    await grant(buyer.userId, 'postpartum');
    const res = await call(checkout, { body: { scope: 'postpartum', gift: true, ui: 'wallet' }, cookie: buyer.cookie, env: walletEnv() });
    expect(res.status).toBe(200);
    const s = m.calls.find((c) => c.path === '/v1/checkout/sessions')!.body;
    expect(s.get('customer_email')).toBe(buyer.email);
    expect(s.get('client_reference_id')).toBe(buyer.userId);
  });

  it('подарок кошельком без публичного ключа: 503, страница оставляет оплату картой', async () => {
    stripeWithWallet();
    const res = await call(checkout, { body: { scope: 'postpartum', gift: true, ui: 'wallet' }, env: { STRIPE_SECRET_KEY: `rk_test_${Math.random()}` } });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'wallets_unavailable' });
  });
});

describe('оплата подарка', () => {
  it('вебхук: заказ и код, права у покупательницы нет; повтор не дублирует', async () => {
    const { session, gift } = await paidGift();
    expect(gift.code).toMatch(/^LILY-/);
    expect(gift.status).toBe('active');
    expect(gift.valid_until - gift.created_at).toBe(365 * 86400);
    const buyer = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(session.customer_email).first<{ id: string }>();
    expect(await entitlementsOf(buyer!.id)).toEqual([]);

    offlineStripe();
    await deliver(stripeEvent('checkout.session.completed', session));
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM gifts WHERE order_id = ?').bind(gift.order_id).first<{ n: number }>();
    expect(n!.n).toBe(1);
  });

  it('письмо покупательнице: код и ссылка на сертификат, а не «Доступ открыт»', async () => {
    const sent: Array<{ to: string[]; subject: string; text: string }> = [];
    const original = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input as RequestInfo, init);
      if (new URL(req.url).hostname === 'api.resend.com') {
        sent.push(await req.json());
        return new Response(JSON.stringify({ id: 'mail' }), { status: 200 });
      }
      if (new URL(req.url).hostname === 'api.stripe.com') return new Response('{}', { status: 404 });
      return original(input as RequestInfo, init);
    });
    try {
      const s = checkoutSession({ scope: 'postpartum', amount_total: 5900, metadata: { brand: 'lily', scope: 'postpartum', kind: 'gift', locale: 'ru' } });
      await deliver(stripeEvent('checkout.session.completed', s), { RESEND_API_KEY: 're_test' });
      const gift = await env.DB.prepare('SELECT g.code, g.token FROM gifts g JOIN orders o ON o.id = g.order_id WHERE o.email = ?')
        .bind(s.customer_email)
        .first<{ code: string; token: string }>();
      expect(sent).toHaveLength(1);
      expect(sent[0].to).toEqual([s.customer_email]);
      expect(sent[0].subject).toContain('Подарок готов');
      expect(sent[0].text).toContain(gift!.code);
      expect(sent[0].text).toContain(`/gift/certificate/?t=${gift!.token}`);
      expect(sent[0].text).toContain('30 дней');
    } finally {
      spy.mockRestore();
    }
  });

  it('возврат из Stripe ведёт на страницу сертификата, без входа в кабинет', async () => {
    const s = checkoutSession({ scope: 'postpartum', amount_total: 5900, metadata: { brand: 'lily', scope: 'postpartum', kind: 'gift', locale: 'en' } });
    const m = mockStripe([(c) => (c.method === 'GET' && c.path === `/v1/checkout/sessions/${s.id}` ? { body: s } : undefined)]);
    restore = m.restore;
    const res = await call(complete, { path: `/api/checkout/complete?session_id=${s.id}` });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toMatch(/^\/en\/gift\/certificate\/\?t=[A-Za-z0-9_-]+&paid=1$/);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('оплата кошельком у гостьи: код на почту из кошелька, возврат сразу на сертификат', async () => {
    const email = freshEmail('wallet-guest');
    const s = checkoutSession({
      scope: 'postpartum',
      amount_total: 5900,
      customer_email: null,
      customer_details: { email },
      metadata: { brand: 'lily', scope: 'postpartum', kind: 'gift', locale: 'ru', ui: 'wallet' },
    });
    const m = mockStripe([(c) => (c.method === 'GET' && c.path === `/v1/checkout/sessions/${s.id}` ? { body: s } : undefined)]);
    restore = m.restore;
    const res = await call(complete, { path: `/api/checkout/complete?session_id=${s.id}` });
    expect(res.headers.get('location')).toMatch(/^\/gift\/certificate\/\?t=[A-Za-z0-9_-]+&paid=1$/);
    const gift = await env.DB.prepare('SELECT g.status, o.email FROM gifts g JOIN orders o ON o.id = g.order_id WHERE o.email = ?')
      .bind(email)
      .first<{ status: string; email: string }>();
    expect(gift).toEqual({ status: 'active', email });
  });

  it('ссылка возврата после возврата денег ведёт на сертификат (он покажет «отменён»), а не в кабинет', async () => {
    const { session } = await paidGift();
    offlineStripe();
    await deliver(stripeEvent('charge.refunded', { id: 'ch_g5', object: 'charge', payment_intent: session.payment_intent, amount: 5900, amount_refunded: 5900, refunded: true }));
    restore?.();
    const m = mockStripe([(c) => (c.method === 'GET' && c.path === `/v1/checkout/sessions/${session.id}` ? { body: session } : undefined)]);
    restore = m.restore;
    const res = await call(complete, { path: `/api/checkout/complete?session_id=${session.id}` });
    expect(res.headers.get('location')).toMatch(/^\/gift\/certificate\/\?t=/);
    const page = await call(certificateRu, { path: res.headers.get('location')! });
    expect(await page.text()).toContain('Подарок отменён');
  });

  it('кабинет покупательницы: заказ помечен подарком и несёт ключ сертификата', async () => {
    const { session, gift } = await paidGift();
    const buyer = await loginAs(session.customer_email);
    const body = await (await call(me, { cookie: buyer.cookie })).json<{ entitlements: unknown[]; orders: Array<{ gift?: { status: string; token: string } }> }>();
    expect(body.entitlements).toEqual([]);
    expect(body.orders).toHaveLength(1);
    expect(body.orders[0].gift).toEqual({ status: 'active', token: gift.token });
  });
});

describe('POST /api/gift/redeem', () => {
  it('без входа: код верный → 401 login_required с названием программы и сроком', async () => {
    const { gift } = await paidGift();
    const res = await call(redeem, { body: { code: gift.code.toLowerCase() } });
    expect(res.status).toBe(401);
    const body = await res.json<{ error: string; gift: { scope: string; title: { ru: string }; term: unknown } }>();
    expect(body.error).toBe('login_required');
    expect(body.gift.scope).toBe('postpartum');
    expect(body.gift.title.ru).toBeTruthy();
    expect(body.gift.term).toEqual({ days: 30 });
    // Проверка без входа код не тратит
    const after = await env.DB.prepare('SELECT status FROM gifts WHERE id = ?').bind(gift.id).first<{ status: string }>();
    expect(after!.status).toBe('active');
  });

  it('не похоже на код → 400, неизвестный код → 404', async () => {
    expect((await call(redeem, { body: { code: 'привет' } })).status).toBe(400);
    const user = await loginAs();
    const res = await call(redeem, { body: { code: 'LILY-AAAA-BBBB' }, cookie: user.cookie });
    expect(res.status).toBe(404);
    expect((await res.json<{ error: string }>()).error).toBe('invalid_code');
  });

  it('вошла: доступ со дня активации, право с заказом подарка; повтор = again', async () => {
    const { gift } = await paidGift();
    const friend = await loginAs(freshEmail('friend'));
    const before = Math.floor(Date.now() / 1000);
    const res = await call(redeem, { body: { code: gift.code }, cookie: friend.cookie });
    expect(res.status).toBe(200);
    const body = await res.json<{ ok: boolean; scope: string; expiresAt: number; again?: boolean }>();
    expect(body.ok).toBe(true);
    expect(body.scope).toBe('postpartum');
    expect(body.expiresAt).toBeGreaterThanOrEqual(before + 30 * 86400);
    expect(body.again).toBeUndefined();
    expect(await entitlementsOf(friend.userId)).toEqual([
      { scope: 'postpartum', source: 'stripe', status: 'active', order_id: gift.order_id, expires_at: body.expiresAt },
    ]);

    const again = await call(redeem, { body: { code: gift.code }, cookie: friend.cookie });
    expect(again.status).toBe(200);
    expect((await again.json<{ again?: boolean }>()).again).toBe(true);
    expect(await entitlementsOf(friend.userId)).toHaveLength(1);
  });

  it('код уже активировала другая → 409 used', async () => {
    const { gift } = await paidGift();
    const first = await loginAs(freshEmail('first'));
    const second = await loginAs(freshEmail('second'));
    expect((await call(redeem, { body: { code: gift.code }, cookie: first.cookie })).status).toBe(200);
    const res = await call(redeem, { body: { code: gift.code }, cookie: second.cookie });
    expect(res.status).toBe(409);
    expect((await res.json<{ error: string }>()).error).toBe('used');
    expect(await entitlementsOf(second.userId)).toEqual([]);
  });

  it('программа у неё уже есть → 409 already_owned, код не тратится', async () => {
    const { gift } = await paidGift();
    const owner = await loginAs(freshEmail('has-it'));
    await grant(owner.userId, 'postpartum');
    const res = await call(redeem, { body: { code: gift.code }, cookie: owner.cookie });
    expect(res.status).toBe(409);
    expect((await res.json<{ error: string }>()).error).toBe('already_owned');
    const after = await env.DB.prepare('SELECT status FROM gifts WHERE id = ?').bind(gift.id).first<{ status: string }>();
    expect(after!.status).toBe('active');
  });

  it('срок активации вышел → 410 expired', async () => {
    const { gift } = await paidGift();
    await env.DB.prepare('UPDATE gifts SET valid_until = 1 WHERE id = ?').bind(gift.id).run();
    const user = await loginAs();
    const res = await call(redeem, { body: { code: gift.code }, cookie: user.cookie });
    expect(res.status).toBe(410);
    expect((await res.json<{ error: string }>()).error).toBe('expired');
  });

  it('полный возврат до активации отменяет код; после активации закрывает доступ получательницы', async () => {
    const a = await paidGift();
    offlineStripe();
    await deliver(stripeEvent('charge.refunded', { id: 'ch_g1', object: 'charge', payment_intent: a.session.payment_intent, amount: 5900, amount_refunded: 5900, refunded: true }));
    restore?.();
    restore = null;
    const user = await loginAs();
    const res = await call(redeem, { body: { code: a.gift.code }, cookie: user.cookie });
    expect(res.status).toBe(410);
    expect((await res.json<{ error: string }>()).error).toBe('cancelled');

    const b = await paidGift();
    const friend = await loginAs(freshEmail('refunded-friend'));
    expect((await call(redeem, { body: { code: b.gift.code }, cookie: friend.cookie })).status).toBe(200);
    offlineStripe();
    await deliver(stripeEvent('charge.refunded', { id: 'ch_g2', object: 'charge', payment_intent: b.session.payment_intent, amount: 5900, amount_refunded: 5900, refunded: true }));
    expect((await entitlementsOf(friend.userId))[0].status).toBe('revoked');
  });

  it('возврат после активации: повторный ввод кода отвечает «отменён», а не «уже в кабинете»', async () => {
    const { session, gift } = await paidGift();
    const friend = await loginAs(freshEmail('again-after-refund'));
    expect((await call(redeem, { body: { code: gift.code }, cookie: friend.cookie })).status).toBe(200);
    offlineStripe();
    await deliver(stripeEvent('charge.refunded', { id: 'ch_g3', object: 'charge', payment_intent: session.payment_intent, amount: 5900, amount_refunded: 5900, refunded: true }));
    const res = await call(redeem, { body: { code: gift.code }, cookie: friend.cookie });
    expect(res.status).toBe(410);
    expect((await res.json<{ error: string }>()).error).toBe('cancelled');
  });

  it('возврат отменяет код в той же транзакции, что и права: активация после него права не даёт', async () => {
    const { session, gift } = await paidGift();
    offlineStripe();
    await deliver(stripeEvent('charge.refunded', { id: 'ch_g4', object: 'charge', payment_intent: session.payment_intent, amount: 5900, amount_refunded: 5900, refunded: true }));
    const row = await env.DB.prepare('SELECT status FROM gifts WHERE id = ?').bind(gift.id).first<{ status: string }>();
    expect(row!.status).toBe('cancelled');
    // Активация, которая прочитала код до возврата и пишет после него: её запрос кода уже не находит активным
    const friend = await loginAs(freshEmail('late-redeem'));
    const [claim] = await env.DB.batch([
      env.DB.prepare("UPDATE gifts SET status = 'redeemed', redeemed_by = ?1, redeemed_at = 1 WHERE id = ?2 AND status = 'active'").bind(friend.userId, gift.id),
    ]);
    expect(claim.meta.changes).toBe(0);
    expect(await entitlementsOf(friend.userId)).toEqual([]);
  });

  it('программа с доступом до даты: код действует не дольше доступа, после даты не тратится', async () => {
    const next = structuredClone(fixture);
    const c = next.categories.find((x) => x.slug === 'postpartum')!;
    delete c.accessDays;
    c.accessUntil = '2099-01-31';
    setCatalogForTests(next);
    const paidAt = Math.floor(Date.UTC(2098, 11, 20) / 1000);
    expect(giftValidUntil('postpartum', paidAt)).toBe(accessExpiresAt('postpartum', paidAt));
    expect(giftValidUntil('yagodicy', paidAt)).toBe(paidAt + 365 * 86400);

    // Дата конца доступа уже прошла, а код по сроку ещё годится (куплен до правки срока): право не выдаём, код цел
    const { gift } = await paidGift();
    c.accessUntil = '2020-01-31';
    setCatalogForTests(next);
    const friend = await loginAs(freshEmail('after-until'));
    const res = await call(redeem, { body: { code: gift.code }, cookie: friend.cookie });
    expect(res.status).toBe(410);
    expect((await res.json<{ error: string }>()).error).toBe('expired');
    expect(await entitlementsOf(friend.userId)).toEqual([]);
    const row = await env.DB.prepare('SELECT status FROM gifts WHERE id = ?').bind(gift.id).first<{ status: string }>();
    expect(row!.status).toBe('active');
  });

  it('перебор кодов упирается в лимит с одного адреса', async () => {
    const ip = '198.51.100.77';
    let last = 0;
    for (let i = 0; i < 21; i++) last = (await call(redeem, { body: { code: 'LILY-AAAA-BBBB' }, ip })).status;
    expect(last).toBe(429);
  });
});

describe('страницы подарка', () => {
  it('/gift/: форма подарка с программами в продаже и форма кода', async () => {
    const res = await call(giftPageRu, { path: '/gift/' });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('data-gift-form');
    expect(html).toContain('data-gift-redeem');
    expect(html).toContain('value="postpartum"');
    expect(html).not.toContain('value="free"');
    expect(html).toContain('/js/gift.js?v=');
  });

  it('/gift без слеша → 301, EN-страница на английском', async () => {
    const res = await call(giftPageRu, { path: '/gift' });
    expect(res.status).toBe(301);
    const en = await (await call(giftPageEn, { path: '/en/gift/' })).text();
    expect(en).toContain('lang="en"');
  });

  it('сертификат: код, без кеша и индексации, адрес не уходит дальше', async () => {
    const { gift } = await paidGift();
    const res = await call(certificateRu, { path: `/gift/certificate/?t=${gift.token}&paid=1` });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    const html = await res.text();
    expect(html).toContain(gift.code);
    expect(html).toContain('data-gift-print');
    // «Переслать» и «Как получить» ведут на тот же сайт, где выдан код (на предпросмотре не на lily.coach)
    expect(html).toContain(`https://cabinet.lily-smart-fitness.pages.dev/gift/#${gift.code}`);
    expect(html).toContain('открой cabinet.lily-smart-fitness.pages.dev/gift,');
  });

  it('неизвестный ключ сертификата → 404', async () => {
    const res = await call(certificateRu, { path: '/gift/certificate/?t=nope-nope-nope-nope-nope' });
    expect(res.status).toBe(404);
  });
});

describe('админка: подарок у заказа и у права', () => {
  it('заказ покупательницы с кодом и тем, кто активировал; право получательницы с кодом', async () => {
    const { session, gift } = await paidGift();
    const friend = await loginAs(freshEmail('admin-friend'));
    await call(redeem, { body: { code: gift.code }, cookie: friend.cookie });
    const boss = await loginAs('boss@example.com');
    const adminEnv = { ADMIN_EMAILS: 'boss@example.com' };
    const buyerRes = await call(usersGet, { cookie: boss.cookie, env: adminEnv, path: `/api/admin/users?q=${encodeURIComponent(session.customer_email)}` });
    const buyer = (await buyerRes.json<{ users: Array<{ orders: Array<{ gift?: { code: string; status: string; redeemedBy: string } }> }> }>()).users[0];
    expect(buyer.orders[0].gift).toEqual(expect.objectContaining({ code: gift.code, status: 'redeemed', redeemedBy: friend.email }));

    const friendRes = await call(usersGet, { cookie: boss.cookie, env: adminEnv, path: `/api/admin/users?q=${encodeURIComponent(friend.email)}` });
    const f = (await friendRes.json<{ users: Array<{ entitlements: Array<{ scope: string; giftCode?: string }> }> }>()).users[0];
    expect(f.entitlements).toEqual([expect.objectContaining({ scope: 'postpartum', giftCode: gift.code })]);
  });
});
