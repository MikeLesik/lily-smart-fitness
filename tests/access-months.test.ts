import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestPost as adminGrant } from '../functions/api/admin/grant';
import { onRequestPost as checkout } from '../functions/api/checkout/index';
import { onRequestGet as getCatalog } from '../functions/api/catalog';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import { onRequest as giftPageRu } from '../functions/gift/index';
import { accessExpiresAt, addMonths, catalog, findSellable, setCatalogForTests, type Catalog } from '../server/catalog';
import { giftTerm } from '../server/gifts';
import { catalogFacts } from '../server/chat-facts';
import type { Env } from '../server/env';
import { call, freshEmail, loginAs } from './helpers';
import { mockStripe } from './stripe-mock';

// Срок в календарных месяцах (accessMonths): Лиля 08.12.2026 «доступ два месяца», купила 8-го, доступ до 8-го.
const fixture: Catalog = structuredClone(catalog);

/** Фикстура, где у postpartum срок 2 месяца (accessDays 30 остаётся: месяцы сильнее). */
function withMonths(): Catalog {
  const c = structuredClone(fixture);
  c.categories.find((x) => x.slug === 'postpartum')!.accessMonths = 2;
  return c;
}

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  setCatalogForTests(fixture);
});

const env404 = { ASSETS: { fetch: async () => new Response('<html><title>404</title></html>', { status: 404 }) } } as unknown as Partial<Env>;
const page = async (handler: typeof programRu, path: string, slug = 'postpartum') =>
  (await (await call(handler, { path, params: { slug }, env: env404 })).text()).replace(/\u00a0/g, ' ');

describe('addMonths', () => {
  it('тот же момент через n месяцев; нет такого числа = последний день месяца', () => {
    expect(addMonths(at('2026-12-08T11:07:23Z'), 2)).toBe(at('2027-02-08T11:07:23Z'));
    expect(addMonths(at('2026-12-31T10:00:00Z'), 2)).toBe(at('2027-02-28T10:00:00Z'));
    expect(addMonths(at('2027-12-31T10:00:00Z'), 2)).toBe(at('2028-02-29T10:00:00Z'));
    expect(addMonths(at('2027-01-31T10:00:00Z'), 1)).toBe(at('2027-02-28T10:00:00Z'));
    expect(addMonths(at('2027-11-15T23:30:00Z'), 2)).toBe(at('2028-01-15T23:30:00Z'));
  });
});

describe('срок в месяцах: выдача', () => {
  it('accessExpiresAt: месяцы сильнее дней, дата конца сильнее месяцев', () => {
    const c = withMonths();
    setCatalogForTests(c);
    expect(accessExpiresAt('postpartum', at('2026-12-08T11:07:23Z'))).toBe(at('2027-02-08T11:07:23Z'));
    c.categories.find((x) => x.slug === 'postpartum')!.accessUntil = '2027-01-31';
    setCatalogForTests(c);
    expect(accessExpiresAt('postpartum', at('2026-12-08T11:07:23Z'))).toBe(at('2027-01-31T22:59:59Z'));
  });

  it('админка: выдала 8 декабря, доступ до 8 февраля', async () => {
    setCatalogForTests(withMonths());
    const { cookie } = await loginAs('boss@example.com');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-08T11:07:23Z'));
    const email = freshEmail('months');
    const body = await (await call(adminGrant, { cookie, body: { email, scope: 'postpartum' } })).json<{ ok: boolean; expiresAt: number }>();
    expect(body).toEqual({ ok: true, expiresAt: at('2027-02-08T11:07:23Z') });
    const row = await env.DB.prepare(
      "SELECT e.expires_at FROM entitlements e JOIN users u ON u.id = e.user_id WHERE u.email = ? AND e.scope = 'postpartum'",
    )
      .bind(email)
      .first<{ expires_at: number }>();
    expect(row!.expires_at).toBe(at('2027-02-08T11:07:23Z'));
  });
});

describe('срок в месяцах: тексты', () => {
  it('/api/catalog и findSellable отдают accessMonths', async () => {
    setCatalogForTests(withMonths());
    const body = await (await call(getCatalog, { path: '/api/catalog' })).json<{ categories: Array<{ slug: string; accessMonths: number | null }> }>();
    expect(body.categories.find((c) => c.slug === 'postpartum')!.accessMonths).toBe(2);
    expect(body.categories.find((c) => c.slug === 'yagodicy')?.accessMonths ?? null).toBeNull();
    expect(findSellable('postpartum')).toMatchObject({ accessMonths: 2 });
  });

  it('страница программы: «доступ 2 месяца» в RU и EN, дней нет', async () => {
    setCatalogForTests(withMonths());
    const ru = await page(programRu, '/programs/postpartum/');
    expect(ru).toContain('доступ 2 месяца');
    expect(ru).toContain('Доступ открыт 2 месяца с момента оплаты');
    expect(ru).not.toContain('доступ 30 дней');
    const en = await page(programEn, '/en/programs/postpartum/');
    expect(en).toContain('2 months of access');
    expect(en).toContain('Access lasts 2 months from payment');
    // описание программы в тестовом каталоге само пишет «30 days of access», поэтому смотрим строку под заголовком
    expect(en).not.toMatch(/prg-meta">[^<]*30 days/);
  });

  it('подарок: срок на странице, в сертификате и на странице оплаты Stripe', async () => {
    setCatalogForTests(withMonths());
    expect(giftTerm('postpartum')).toEqual({ months: 2 });
    const gift = (await (await call(giftPageRu, { path: '/gift/?program=postpartum', env: env404 })).text()).replace(/\u00a0/g, ' ');
    expect(gift).toContain('доступ 2 месяца с активации');

    const m = mockStripe([
      (c) => (c.method === 'GET' && c.path === '/v1/prices' ? { body: { data: [{ id: 'price_gift', active: true }] } } : undefined),
      (c) => (c.method === 'POST' && c.path === '/v1/checkout/sessions' ? { body: { id: 'cs_test_m', url: 'https://checkout.stripe.com/c/pay/cs_test_m' } } : undefined),
    ]);
    restore = m.restore;
    const res = await call(checkout, {
      body: { scope: 'postpartum', email: freshEmail('gift-months'), gift: true },
      env: { STRIPE_SECRET_KEY: `rk_test_${Math.random()}` },
    });
    expect(res.status).toBe(200);
    expect(m.calls.find((c) => c.path === '/v1/checkout/sessions')!.body.get('custom_text[submit][message]')).toBe(
      'Это подарок. После оплаты на почту придёт сертификат с кодом. Доступ на 2 месяца начнётся, когда код активируют.',
    );
  });

  it('помощник знает срок в месяцах', () => {
    setCatalogForTests(withMonths());
    expect(catalogFacts()).toContain('2 месяца с момента оплаты');
  });
});
