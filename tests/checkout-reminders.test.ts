// Письма о брошенной оплате (25.12.2026, Михаил: «Нажала «Купить», ввела почту, не оплатила: письмо через час и через сутки»).
// Начало оплаты запоминает POST /api/checkout (server/checkout-starts.ts, таблица checkout_starts, миграция 0014),
// письма checkout-1 и checkout-2 отправляет цепочка (server/email-chains.ts).
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestPost as checkout } from '../functions/api/checkout/index';
import { LETTERS, letterKind, runEmailChains, sampleVars } from '../server/email-chains';
import { setCatalogForTests, type Catalog } from '../server/catalog';
import type { Env } from '../server/env';
import fixture from './fixtures/catalog.json';
import { call, freshEmail, loginAs } from './helpers';
import { mockStripe } from './stripe-mock';

const HOUR = 3600;
const DAY = 86400;
/** Опорное время: 10 января 2027, 09:00 UTC. */
const T0 = Date.UTC(2027, 0, 10, 9) / 1000;
const ORIGIN = 'https://lily.coach';
const ON = { APP_ENV: 'production', EMAIL_CHAINS: 'on', RESEND_API_KEY: 're_test' } as Partial<Env>;
const STRIPE = () => ({ STRIPE_SECRET_KEY: `rk_test_${Math.random()}` });

interface Sent {
  to: string[];
  subject: string;
  text: string;
  html: string;
}

let sent: Sent[] = [];
let restores: Array<() => void> = [];

beforeEach(async () => {
  for (const table of ['checkout_starts', 'email_log', 'known_videos', 'rate_limits', 'progress', 'entitlements', 'gifts', 'orders', 'sessions', 'users']) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
  sent = [];
});

afterEach(() => {
  for (const s of sent) expect(`${s.subject}\n${s.text}\n${s.html}`).not.toMatch(/\{\w+\}/);
  restores.forEach((r) => r());
  restores = [];
  setCatalogForTests(fixture as unknown as Catalog);
});

/** Stripe отвечает готовой ценой и сессией оплаты (страница и кошелёк). */
function stripeOk() {
  const m = mockStripe([
    (c) => (c.method === 'GET' && c.path === '/v1/prices' ? { body: { data: [{ id: 'price_existing', active: true }] } } : undefined),
    (c) =>
      c.method === 'POST' && c.path === '/v1/checkout/sessions'
        ? { body: { id: 'cs_test_new', url: 'https://checkout.stripe.com/c/pay/cs_test_new', client_secret: 'cs_secret' } }
        : undefined,
  ]);
  restores.push(m.restore);
  return m;
}

function resend() {
  const original = globalThis.fetch;
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init);
    if (new URL(req.url).hostname !== 'api.resend.com') return original(input as RequestInfo, init);
    sent.push(await req.json());
    return new Response(JSON.stringify({ id: 'mail' }), { status: 200 });
  });
  restores.push(() => spy.mockRestore());
}

const run = (now: number) => runEmailChains({ ...(env as unknown as Env), ...ON } as Env, ORIGIN, now);

async function starts(): Promise<Array<{ email: string; scope: string; created_at: number; locale: string }>> {
  const { results } = await env.DB.prepare(
    'SELECT u.email, u.locale, s.scope, s.created_at FROM checkout_starts s JOIN users u ON u.id = s.user_id ORDER BY s.created_at',
  ).all<{ email: string; scope: string; created_at: number; locale: string }>();
  return results;
}

let counter = 0;

/** Учётка, которая начала оплату программы в момент at (так её записал бы /api/checkout). */
async function started(scope: string, at: number, opts: { locale?: 'ru' | 'en'; unsubscribedAt?: number | null } = {}) {
  counter += 1;
  const id = crypto.randomUUID();
  const email = `cart-${counter}@example.com`;
  await env.DB.prepare('INSERT INTO users (id, email, locale, unsubscribed_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, email, opts.locale ?? 'ru', opts.unsubscribedAt ?? null, at)
    .run();
  await env.DB.prepare('INSERT INTO checkout_starts (user_id, scope, created_at) VALUES (?, ?, ?)').bind(id, scope, at).run();
  return { id, email };
}

async function right(userId: string, scope: string, source: 'stripe' | 'manual' | 'free', at: number, expiresAt: number | null = null) {
  await env.DB.prepare('INSERT INTO entitlements (id, user_id, scope, source, status, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), userId, scope, source, 'active', expiresAt, at)
    .run();
}

async function logged(userId: string): Promise<Record<string, number>> {
  const { results } = await env.DB.prepare('SELECT letter, sent_at FROM email_log WHERE user_id = ? ORDER BY sent_at').bind(userId).all<{ letter: string; sent_at: number }>();
  return Object.fromEntries(results.map((r) => [r.letter, r.sent_at]));
}

describe('POST /api/checkout запоминает начало оплаты', () => {
  it('гостья ввела почту и ушла на страницу оплаты: запись с её почтой, программой и языком', async () => {
    stripeOk();
    const email = freshEmail('cart');
    const res = await call(checkout, { body: { scope: 'yagodicy', email: email.toUpperCase(), locale: 'en' }, env: STRIPE() });
    expect(res.status).toBe(200);
    const rows = await starts();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email, scope: 'yagodicy', locale: 'en' });
    expect(Math.abs(rows[0].created_at - Date.now() / 1000)).toBeLessThan(60);
  });

  it('вошедшая нажала «Оплатить картой»: запись на её учётку', async () => {
    stripeOk();
    const { cookie, email } = await loginAs();
    await call(checkout, { cookie, body: { scope: 'zaryadka' }, env: STRIPE() });
    expect(await starts()).toMatchObject([{ email, scope: 'zaryadka' }]);
  });

  it('повторное начало оплаты той же программы обновляет время, запись одна', async () => {
    stripeOk();
    const email = freshEmail('cart');
    await call(checkout, { body: { scope: 'yagodicy', email }, env: STRIPE() });
    await env.DB.prepare('UPDATE checkout_starts SET created_at = 1000').run();
    await call(checkout, { body: { scope: 'yagodicy', email }, env: STRIPE() });
    const rows = await starts();
    expect(rows).toHaveLength(1);
    expect(rows[0].created_at).toBeGreaterThan(1000);
  });

  it('сессия кошелька готовится без нажатия «Купить»: не запоминается ни у гостьи, ни у вошедшей', async () => {
    stripeOk();
    const wallet = { ...STRIPE(), STRIPE_PUBLISHABLE_KEY: 'pk_test_x' };
    expect((await call(checkout, { body: { scope: 'yagodicy', ui: 'wallet' }, env: wallet })).status).toBe(200);
    const { cookie } = await loginAs();
    expect((await call(checkout, { cookie, body: { scope: 'yagodicy', ui: 'wallet' }, env: wallet })).status).toBe(200);
    expect(await starts()).toEqual([]);
  });

  it('подарок не запоминается: это не покупка себе', async () => {
    stripeOk();
    const res = await call(checkout, { body: { scope: 'yagodicy', email: freshEmail('gift'), gift: true }, env: STRIPE() });
    expect(res.status).toBe(200);
    expect(await starts()).toEqual([]);
  });

  it('Stripe не открыл оплату: записи нет', async () => {
    const m = mockStripe([]);
    restores.push(m.restore);
    const res = await call(checkout, { body: { scope: 'yagodicy', email: freshEmail('cart') }, env: STRIPE() });
    expect(res.status).toBe(502);
    expect(await starts()).toEqual([]);
  });
});

describe('письма о брошенной оплате: checkout-1 через час, checkout-2 через сутки', () => {
  beforeEach(() => resend());

  it('оба письма есть в списке писем и служебные: галочка «Письма от Лили» для них не нужна', () => {
    expect(LETTERS).toContain('checkout-1');
    expect(LETTERS).toContain('checkout-2');
    expect(letterKind('checkout-1')).toBe('service');
    expect(letterKind('checkout-2')).toBe('service');
    for (const l of ['ru', 'en'] as const) {
      expect(Object.keys(sampleVars('checkout-1', l)).sort()).toEqual(['access', 'count', 'length', 'price', 'program', 'slug', 'telegram']);
      expect(Object.keys(sampleVars('checkout-2', l)).sort()).toEqual(['access', 'count', 'length', 'price', 'program', 'slug', 'telegram']);
    }
  });

  it('первое письмо через час после начала оплаты, не раньше; второе через сутки; каждое один раз', async () => {
    const u = await started('yagodicy', T0);
    await run(T0 + 59 * 60);
    expect(sent).toHaveLength(0);
    await run(T0 + HOUR + 60);
    await run(T0 + 2 * HOUR);
    await run(T0 + 23 * HOUR);
    expect(Object.keys(await logged(u.id))).toEqual(['checkout-1:yagodicy']);
    await run(T0 + DAY + 60);
    await run(T0 + 2 * DAY);
    await run(T0 + 3 * DAY);
    expect(await logged(u.id)).toEqual({ 'checkout-1:yagodicy': T0 + HOUR + 60, 'checkout-2:yagodicy': T0 + DAY + 60 });
    expect(sent).toHaveLength(2);

    expect(sent[0].to).toEqual([u.email]);
    // Первое письмо личное, от Лили (Михаил 25.12.2026: пример письма магазина «hey, it's Milly», «внедрим у себя»)
    expect(sent[0].subject).toBe('привет, это Лиля');
    expect(sent[0].text).toContain('Это Лиля.');
    expect(sent[0].text).toContain('«Сильные ягодицы»');
    expect(sent[0].text).toContain('https://t.me/LilyLesik');
    expect(sent[0].text).toMatch(/\n\nЛиля\n/);
    // Простой текст: ни знака, ни карточки, ни золотой кнопки, ни своих цветов текста; ссылка и «Отписаться» на месте
    expect(sent[0].html).not.toMatch(/<img|<table|#C4A265|#F5F0EB|Cormorant/);
    expect(sent[0].html).toContain('>Хорошо, возвращаюсь &gt;</a>');
    expect(sent[0].html).toContain('<a href="https://t.me/LilyLesik">t.me/LilyLesik</a>');
    expect(sent[0].html).toContain('>Отписаться</a>');
    // Второе письмо в общем виде: о главном и с ценой
    expect(sent[1].subject).toContain('«Сильные ягодицы»');
    expect(sent[1].text).toContain('€39');
    expect(sent[1].html).toContain('#C4A265');
    // Кнопка ведёт к блоку покупки на странице программы; метки письма стоят до решётки
    expect(sent[0].text).toContain(`${ORIGIN}/programs/yagodicy/?pay=yagodicy&utm_source=email&utm_medium=chain&utm_campaign=checkout-1#buy`);
    expect(sent[1].text).toContain(`${ORIGIN}/programs/yagodicy/?pay=yagodicy&utm_source=email&utm_medium=chain&utm_campaign=checkout-2#buy`);
    expect(sent[1].subject).not.toBe(sent[0].subject);
  });

  it('оплатила (или доступ выдан вручную, или есть право на всё): письма не уходят', async () => {
    const paid = await started('yagodicy', T0);
    await right(paid.id, 'yagodicy', 'stripe', T0 + 600);
    const manual = await started('yagodicy', T0);
    await right(manual.id, 'yagodicy', 'manual', T0 + 600);
    const all = await started('yagodicy', T0);
    await right(all.id, 'all', 'stripe', T0 + 600);
    await run(T0 + 2 * HOUR);
    await run(T0 + DAY + HOUR);
    expect(sent).toHaveLength(0);
  });

  it('оплатила после первого письма: второе не уходит', async () => {
    const u = await started('yagodicy', T0);
    await run(T0 + 2 * HOUR);
    await right(u.id, 'yagodicy', 'stripe', T0 + 3 * HOUR);
    await run(T0 + DAY + HOUR);
    expect(Object.keys(await logged(u.id))).toEqual(['checkout-1:yagodicy']);
  });

  it('право на бесплатный урок и истёкший доступ оплатой не считаются', async () => {
    const lead = await started('yagodicy', T0);
    await right(lead.id, 'free', 'free', T0 - DAY);
    const expired = await started('yagodicy', T0);
    await right(expired.id, 'yagodicy', 'stripe', T0 - 40 * DAY, T0 - 10 * DAY);
    await run(T0 + 2 * HOUR);
    expect(sent.map((s) => s.to[0]).sort()).toEqual([expired.email, lead.email].sort());
  });

  it('отписавшейся письма не уходят', async () => {
    await started('yagodicy', T0, { unsubscribedAt: T0 - DAY });
    await run(T0 + 2 * HOUR);
    await run(T0 + DAY + HOUR);
    expect(sent).toHaveLength(0);
  });

  it('программу сняли с продажи: писем нет', async () => {
    await started('postpartum', T0);
    const c = structuredClone(fixture) as unknown as Catalog;
    c.categories.find((x) => x.slug === 'postpartum')!.salesPaused = true;
    setCatalogForTests(c);
    await run(T0 + 2 * HOUR);
    await run(T0 + DAY + HOUR);
    expect(sent).toHaveLength(0);
  });

  it('оплату начали давно (цепочку включили позже): ничего не уходит', async () => {
    const u = await started('yagodicy', T0 - 5 * DAY);
    await run(T0);
    expect(await logged(u.id)).toEqual({});
  });

  it('первое письмо не ждёт 20 часов после другого письма цепочки, второе ждёт', async () => {
    const u = await started('yagodicy', T0);
    await env.DB.prepare('INSERT INTO email_log (user_id, letter, sent_at) VALUES (?, ?, ?)').bind(u.id, 'lead-1', T0 - HOUR).run();
    await run(T0 + HOUR + 60);
    expect(Object.keys(await logged(u.id)).sort()).toEqual(['checkout-1:yagodicy', 'lead-1']);

    // Второе: за 20 часов до него было другое письмо, значит оно уходит позже, но в своё окно
    await env.DB.prepare('INSERT INTO email_log (user_id, letter, sent_at) VALUES (?, ?, ?)').bind(u.id, 'lead-2', T0 + 20 * HOUR).run();
    await run(T0 + DAY + 60);
    expect(Object.keys(await logged(u.id))).not.toContain('checkout-2:yagodicy');
    await run(T0 + 41 * HOUR);
    expect(Object.keys(await logged(u.id))).toContain('checkout-2:yagodicy');
  });

  it('оплату той же программы начали снова через неделю: писем второй раз нет', async () => {
    const u = await started('yagodicy', T0);
    await run(T0 + 2 * HOUR);
    await run(T0 + DAY + HOUR);
    await env.DB.prepare('UPDATE checkout_starts SET created_at = ? WHERE user_id = ?').bind(T0 + 7 * DAY, u.id).run();
    await run(T0 + 7 * DAY + 2 * HOUR);
    await run(T0 + 8 * DAY + HOUR);
    expect(sent).toHaveLength(2);
  });

  it('английской покупательнице письма по-английски, ссылка на английскую страницу', async () => {
    await started('yagodicy', T0, { locale: 'en' });
    await run(T0 + 2 * HOUR);
    expect(sent[0].subject).toBe("hey, it's Lily");
    expect(sent[0].text).toContain('“Strong glutes”');
    expect(sent[0].text).toMatch(/\n\nLily\n/);
    expect(sent[0].text).toContain(`${ORIGIN}/en/programs/yagodicy/?pay=yagodicy&utm_source=email&utm_medium=chain&utm_campaign=checkout-1#buy`);
    expect(sent[0].text).not.toMatch(/[а-яё]/i);
  });
});
